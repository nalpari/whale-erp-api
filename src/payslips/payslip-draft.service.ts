import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EmploymentType, Prisma } from '@prisma/client';
import {
  AdminScopeService,
  consentOpensStore,
  hidesPersonalData,
  ManageableStores,
} from '../admin-scope/admin-scope.service';
import { HQ_SHARING_CONSENTED } from '../admin-scope/hq-sharing';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, kstDayStart } from '../staff-members/kst-date';
import {
  PayslipBulkCreateResponseDto,
  PayslipCandidatesResponseDto,
  PayslipCreatedDto,
} from './dto/payslip-draft.response.dto';
import {
  amountsOf,
  basisOf,
  CALCULATED_ITEM_CODES,
  calculatePayslip,
  CalculatedItemCode,
  CONTRACT_ALLOWANCE_SELECT,
  contractAllowanceOf,
  ContractAllowances,
} from './payslip-calculation';
import {
  attendanceReviewReasons,
  contractsEmploymentMixed,
  reviewReasonsOf,
  validContractWhere,
} from './payslip-attendance-reasons';
import {
  BONUS_ITEM_CODE,
  dateOnly,
  monthRange,
  storeFieldsOf,
  storeInfoOf,
  workBreakdownRows,
} from './payslip-shared';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { targetStores } from '../admin-scope/target-stores';
import { PAYSLIP_BP_NOT_CHOSEN } from './payslip-target-bp';
import { MAX_INT } from './payslip-edit.service';

/** 급여 기간 — 그 달 1일 ~ 말일. 근로계약의 임금지급 월 · 일은 언제 주는지일 뿐 셈하는 기간을 바꾸지 않는다. */
function payPeriod(month: string) {
  const { gte, lt } = monthRange(month);
  return { start: gte, end: addDays(lt, -1), next: lt };
}
/** 이 달 명세서 — 목록(GET /payslips)과 같이 급여 기간 시작일이 그 달인 것. */
const monthPayslipWhere = (month: string) =>
  ({ periodStartDate: monthRange(month) }) satisfies Prisma.PayslipWhereInput;

/**
 * 새 명세서에 처음부터 서는 항목 구분. 추가 공제(ADDITIONAL)는 검토 화면에서 붙인다. 상여(항목 코드 BONUS, 상여 종류마다 한 줄 —
 * WHALEERP-796)는 EARNING 이지만 `loadMasters` 가 항목 코드로 빼고, 역시 검토 화면에서 붙인다.
 */
const DRAFT_CATEGORIES = ['EARNING', 'BASIC', 'WITHHOLDING'] as const;

interface Candidate {
  staffMemberId: number;
  staffName: string;
  storeId: number;
  employmentType: EmploymentType;
  /** 급여 기간에 걸친 유효 계약, 가장 늦게 시작한 것부터 */
  contractIds: number[];
  /** 참조 계약(contractIds[0])의 식대 · 자가운전보조금 · 육아수당, 계약이 없으면 null(PAY-24) */
  allowances: ContractAllowances | null;
  payslipId: number | null;
  hasAttendance: boolean;
  /** 직원 레코드의 퇴직일(YYYY-MM-DD), 없으면 null */
  retiredDate: string | null;
}

type Master = {
  payslipItemMasterId: number;
  itemCode: string;
  name: string;
  category: (typeof DRAFT_CATEGORIES)[number] | 'ADDITIONAL';
  isTaxFree: boolean;
};

/**
 * 이 직원의 이 달 명세서가 이미 있음 — payslips (staff_member_id, period_start_date, period_end_date) 키 위반만. pg 어댑터가 담는
 * 제약 이름을 보고, 없으면 칸으로 본다(contract-templates 의 isNameKeyViolation 과 같다). 다른 P2002(payslip_work_days 키 등)는 아니다.
 */
const isUniqueViolation = (e: unknown) => {
  if (!(
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  ))
    return false;
  const constraint = (
    e.meta?.driverAdapterError as
      | { cause?: { constraint?: { index?: string; fields?: string[] } } }
      | undefined
  )?.cause?.constraint;
  return (
    constraint?.index ===
      'payslips_staff_member_id_period_start_date_period_end_date_key' ||
    (constraint?.index === undefined &&
      !!constraint?.fields?.includes('staff_member_id') &&
      constraint.fields.includes('period_start_date'))
  );
};

const exists = (payslipId?: number) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'PAYSLIP_EXISTS',
    message: '이 직원의 이 달 급여명세서가 이미 있습니다.',
    ...(payslipId && { payslipId }),
  });

/**
 * 급여명세서 초안 작성 (WHALEERP-226). 근로계약과 출퇴근 기록을 참고해 작성 중 상태의 초안을 만든다 — 기본급 · 주휴수당 ·
 * 연장근로수당은 시스템이 계산해 넣고(WHALEERP-227, 계산할 수 없으면 미입력), 식대 · 자가운전보조금 · 육아수당은 참조 계약의
 * 금액을 넣고(PAY-24, WHALEERP-815 — 계약 칸이 비면 미입력), 나머지 항목은 금액 없이 미입력으로 선다.
 *
 * 범위는 목록과 같은 관리 범위이고, 본사 역할(BM · BA)에게 본사 제공 동의 없는 가맹 점포 직원은 작성 대상에서 빠진다
 * (ATT-30 — 명세서는 직원 개인 정보다. 그 직원 명세서는 가맹 쪽 관리자가 만든다). 하나만 만들 때 그 직원은 404 다.
 */
@Injectable()
export class PayslipDraftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
  ) {}

  /** 작성 대상. 관리자 계정이 없거나 사용 중이 아니면 null(컨트롤러가 403). */
  async candidates(
    adminAccountId: number,
    month: string,
    bp?: TargetBpContext,
  ): Promise<PayslipCandidatesResponseDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const period = payPeriod(month);
    const list = await this.loadCandidates(manageable, month);
    const infoOf = await storeInfoOf(
      this.prisma,
      list.map((c) => c.storeId),
    );
    return {
      periodStartDate: dateOnly(period.start),
      periodEndDate: dateOnly(period.end),
      items: list.map((c) => ({
        staffMemberId: c.staffMemberId,
        staffName: c.staffName,
        storeId: c.storeId,
        employmentType: c.employmentType,
        payslipId: c.payslipId,
        hasAttendance: c.hasAttendance,
        retiredDate: c.retiredDate,
        ...storeFieldsOf(infoOf(c.storeId)),
        contractId: c.contractIds[0] ?? null,
      })),
    };
  }

  /**
   * 직원 한 명의 초안. 관리자 계정이 사용 중이 아니면 null(403). 범위 밖 · 가려지는 · 없는 직원 404,
   * 이 달 명세서가 있으면 409 PAYSLIP_EXISTS, 유효한 계약이 없으면 422 NO_VALID_CONTRACT.
   */
  async create(
    adminAccountId: number,
    staffMemberId: number,
    month: string,
    bp?: TargetBpContext,
  ): Promise<PayslipCreatedDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const [candidate] = await this.loadCandidates(
      manageable,
      month,
      staffMemberId,
    );
    if (!candidate) throw new NotFoundException('직원을 찾을 수 없습니다.');
    if (candidate.payslipId !== null) throw exists(candidate.payslipId);
    if (candidate.contractIds.length === 0)
      throw new UnprocessableEntityException({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        code: 'NO_VALID_CONTRACT',
        message: '급여 기간에 유효한 근로계약이 없어 초안을 만들 수 없습니다.',
      });
    const masters = await this.loadMasters();
    try {
      const payslipId = await this.createDraft(
        adminAccountId,
        candidate,
        month,
        masters,
      );
      return { payslipId };
    } catch (e) {
      if (isUniqueViolation(e)) throw exists();
      throw e;
    }
  }

  /**
   * 관리 범위의 작성 대상 모두. 이미 있음 · 계약 없음은 건너뛴다. 직원마다 따로 트랜잭션이라 중간에 실패해도 앞서
   * 만든 초안은 남는다 — 다시 돌리면 이미 있음으로 건너뛰므로 이어서 만든다.
   */
  async bulkCreate(
    adminAccountId: number,
    month: string,
    bp?: TargetBpContext,
  ): Promise<PayslipBulkCreateResponseDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const list = await this.loadCandidates(manageable, month);
    const result: PayslipBulkCreateResponseDto = { created: [], skipped: [] };
    const skip = (c: Candidate, reason: 'EXISTS' | 'NO_CONTRACT') =>
      result.skipped.push({
        staffMemberId: c.staffMemberId,
        staffName: c.staffName,
        reason,
      });
    const creatable = list.filter((c) => {
      if (c.payslipId !== null) skip(c, 'EXISTS');
      else if (c.contractIds.length === 0) skip(c, 'NO_CONTRACT');
      else return true;
      return false;
    });
    if (creatable.length === 0) return result;

    const masters = await this.loadMasters();
    for (const c of creatable) {
      try {
        const payslipId = await this.createDraft(
          adminAccountId,
          c,
          month,
          masters,
        );
        result.created.push({
          payslipId,
          staffMemberId: c.staffMemberId,
          staffName: c.staffName,
          hasMissingAttendance: !c.hasAttendance,
        });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        skip(c, 'EXISTS');
      }
    }
    return result;
  }

  /**
   * 관리 범위의 직원과 그 달의 유효 계약 · 명세서 · 출퇴근 기록 유무. 직원을 정하지 않으면 재직 중이거나 그 달 유효
   * 계약 · 명세서가 있는 직원만이다(오래전 퇴직자는 빠진다). 본사 역할에게 가려지는 직원은 쿼리에서 뺀다.
   */
  private async loadCandidates(
    { stores, roleTypeCode }: ManageableStores,
    month: string,
    staffMemberId?: number,
  ): Promise<Candidate[]> {
    if (stores.length === 0) return [];
    const period = payPeriod(month);
    const open = stores.filter(
      (s) => !hidesPersonalData(roleTypeCode, s, false),
    );
    // 가려지는 점포 가운데 동의한 직원은 보이는 점포 — 폐점한 가맹 점포는 동의해도 빠진다
    const masked = stores.filter((s) => consentOpensStore(roleTypeCode, s));
    const ids = (list: typeof stores) => list.map((s) => s.storeId);
    const scopeWhere: Prisma.StaffMemberWhereInput = {
      OR: [
        ...(open.length > 0 ? [{ storeId: { in: ids(open) } }] : []),
        ...(masked.length > 0
          ? [{ storeId: { in: ids(masked) }, ...HQ_SHARING_CONSENTED }]
          : []),
      ],
    };
    const contracts = validContractWhere(period.start, period.end);
    const payslips = monthPayslipWhere(month);
    const rows = await this.prisma.staffMember.findMany({
      where: {
        AND: [
          scopeWhere,
          staffMemberId !== undefined
            ? { staffMemberId }
            : {
                OR: [
                  { employmentStatus: 'EMPLOYED' },
                  { contracts: { some: contracts } },
                  { payslips: { some: payslips } },
                ],
              },
        ],
      },
      orderBy: [{ name: 'asc' }, { staffMemberId: 'asc' }],
      select: {
        staffMemberId: true,
        storeId: true,
        name: true,
        employmentType: true,
        retiredDate: true,
        contracts: {
          where: contracts,
          orderBy: [{ startDate: 'desc' }, { contractId: 'desc' }],
          select: {
            contractId: true,
            employmentType: true,
            ...CONTRACT_ALLOWANCE_SELECT,
          },
        },
        payslips: { where: payslips, select: { payslipId: true } },
      },
    });
    if (rows.length === 0) return [];

    const attended = await this.prisma.attendanceRecord.findMany({
      where: {
        staffMemberId: { in: rows.map((r) => r.staffMemberId) },
        recordedAt: {
          gte: kstDayStart(period.start),
          lt: kstDayStart(period.next),
        },
      },
      distinct: ['staffMemberId'],
      select: { staffMemberId: true },
    });
    const hasAttendance = new Set(attended.map((a) => a.staffMemberId));
    return rows.map((r) => ({
      staffMemberId: r.staffMemberId,
      staffName: r.name,
      storeId: r.storeId,
      employmentType: r.contracts[0]?.employmentType ?? r.employmentType,
      contractIds: r.contracts.map((c) => c.contractId),
      allowances: r.contracts[0] ?? null,
      payslipId: r.payslips[0]?.payslipId ?? null,
      hasAttendance: hasAttendance.has(r.staffMemberId),
      retiredDate: r.retiredDate && dateOnly(r.retiredDate),
    }));
  }

  private loadMasters(): Promise<Master[]> {
    return this.prisma.payslipItemMaster.findMany({
      where: {
        isActive: true,
        category: { in: [...DRAFT_CATEGORIES] },
        itemCode: { not: BONUS_ITEM_CODE },
      },
      orderBy: [{ sortOrder: 'asc' }, { payslipItemMasterId: 'asc' }],
      select: {
        payslipItemMasterId: true,
        itemCode: true,
        name: true,
        category: true,
        isTaxFree: true,
      },
    });
  }

  /**
   * 초안 한 장을 한 트랜잭션에서 만든다 — 명세서 · 항목 · 검토 사유 · 처리 이력. 가산 · 3.3% 는 같은 직원의 지난 명세서
   * 값으로 시작하고, 없으면 가산 적용(PAY-05), 파트타이머 3.3% 적용(PAY-03)이다. 3.3% 는 지난 명세서도 파트타이머일
   * 때만 가져온다. 정직원은 원천징수 항목 없이 3.3% 꺼짐이다. 기본급 · 주휴 · 연장은 그 가산 값으로 계산해 넣고, 공제는
   * 비어 있어 지급 총액 = 실지급액이다(실지급액 CHECK). 식대 · 자가운전보조금 · 육아수당은 참조 계약 금액을 고친 값 칸에 넣은
   * 것으로 두고 지급 총액에 더한다 — 일할하지 않고, 기간 중 계약 변경이어도 참조 계약 금액 하나, 고용 형태로 가르지 않는다(PAY-24).
   * 계약 칸이 비면 미입력, 0 이면 0 이다. 나머지 항목은 금액 없이 미입력이다.
   */
  private createDraft(
    adminAccountId: number,
    c: Candidate,
    month: string,
    masters: Master[],
  ): Promise<number> {
    const period = payPeriod(month);
    const partTime = c.employmentType === 'PART_TIME';
    const allowanceOf = (m: Master) =>
      contractAllowanceOf(m.itemCode, c.allowances);
    const allowanceTotal = masters.reduce(
      (sum, m) => sum + (allowanceOf(m) ?? 0),
      0,
    );
    return this.prisma.$transaction(async (tx) => {
      // 검토 대기 사유(WHALEERP-229) — 출퇴근 누락(빠진 날) · 기간 중 계약 변경 · 계약 만료 후 기록 · 확인 필요 기록 포함(ATT-11).
      // 명세서는 가장 늦게 시작한 계약을 참조 계약으로 두고, 금액은 날마다 그날 계약으로 계산한다(2026-10-26)
      const attendance = await attendanceReviewReasons(tx, {
        staffMemberId: c.staffMemberId,
        contractIds: c.contractIds,
        periodStartDate: period.start,
        periodEndDate: period.end,
      });
      const reasons = reviewReasonsOf(
        attendance,
        c.contractIds,
        await contractsEmploymentMixed(tx, c.contractIds),
      );
      const previous = await tx.payslip.findFirst({
        where: {
          staffMemberId: c.staffMemberId,
          periodStartDate: { lt: period.start },
        },
        orderBy: [{ periodStartDate: 'desc' }, { payslipId: 'desc' }],
        select: {
          isPremiumApplied: true,
          isWithholdingApplied: true,
          employmentType: true,
        },
      });
      const isPremiumApplied = previous?.isPremiumApplied ?? true;
      const pay = await calculatePayslip(tx, {
        staffMemberId: c.staffMemberId,
        contractIds: c.contractIds,
        employmentType: c.employmentType,
        periodStartDate: period.start,
        periodEndDate: period.end,
        isPremiumApplied,
      });
      const calculated = amountsOf(pay);
      const calculatedOf = (m: Master) =>
        (CALCULATED_ITEM_CODES as readonly string[]).includes(m.itemCode)
          ? calculated[m.itemCode as CalculatedItemCode]
          : null;
      // 계산 항목의 시간 · 계산식(WHALEERP-755) — 나머지 줄은 비운다(야간 · 휴일근로수당 시간은 관리자가 넣는다)
      const basisOfMaster = (m: Master) =>
        (CALCULATED_ITEM_CODES as readonly string[]).includes(m.itemCode)
          ? basisOf(pay)[m.itemCode as CalculatedItemCode]
          : null;
      const gross = masters.reduce((sum, m) => sum + (calculatedOf(m) ?? 0), 0);
      // 다시 계산(payslip-edit)과 같은 기준 — 넘으면 DB Int 범위 오류(500) 대신 400
      if (gross + allowanceTotal > MAX_INT)
        throw new BadRequestException('금액 합계가 너무 큽니다.');
      // 일자별 근무 내역(WHALEERP-794, S-DOVWAR) — 파트타이머 계산값이 있을 때만 항목과 함께 쓴다
      const workRows = pay.breakdown && workBreakdownRows(pay.breakdown);
      const { payslipId } = await tx.payslip.create({
        data: {
          staffMemberId: c.staffMemberId,
          storeId: c.storeId,
          contractId: c.contractIds[0],
          periodStartDate: period.start,
          periodEndDate: period.end,
          employmentType: c.employmentType,
          attendanceStartDate: period.start,
          attendanceEndDate: period.end,
          status: 'DRAFTING',
          isPremiumApplied,
          isWithholdingApplied:
            partTime &&
            (previous?.employmentType === 'PART_TIME'
              ? previous.isWithholdingApplied
              : true),
          grossPayAmount: gross + allowanceTotal,
          totalDeductionAmount: 0,
          netPayAmount: gross + allowanceTotal,
          payslipItems: {
            createMany: {
              data: masters
                .filter((m) => partTime || m.category !== 'WITHHOLDING')
                .map((m) => ({
                  payslipItemMasterId: m.payslipItemMasterId,
                  itemCategory: m.category,
                  itemName: m.name,
                  isTaxFree: m.isTaxFree,
                  calculatedAmount: calculatedOf(m),
                  adjustedAmount: allowanceOf(m),
                  isEntered:
                    calculatedOf(m) !== null || allowanceOf(m) !== null,
                  workMinutes: basisOfMaster(m)?.minutes ?? null,
                  calculationText: basisOfMaster(m)?.text ?? null,
                })),
            },
          },
          payslipReviewReasons: { createMany: { data: reasons } },
          ...(workRows && {
            payslipWorkDays: { createMany: { data: workRows.days } },
            payslipWorkWeeks: { createMany: { data: workRows.weeks } },
          }),
          payslipLogs: {
            create: {
              logType: 'DRAFT',
              fromStatus: null,
              toStatus: 'DRAFTING',
              summary: '초안 생성',
              changedBy: adminAccountId,
            },
          },
        },
        select: { payslipId: true },
      });
      return payslipId;
    });
  }
}
