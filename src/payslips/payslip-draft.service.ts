import {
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
  CONTRACT_ALLOWANCE_SELECT,
  ContractAllowances,
} from './payslip-calculation';
import { validContractWhere } from './payslip-attendance-reasons';
import {
  createDraftSheet,
  type DraftMaster,
  loadDraftMasters,
} from './payslip-draft-sheet';
import {
  dateOnly,
  monthRange,
  storeFieldsOf,
  storeInfoOf,
} from './payslip-shared';
import {
  isSplitPeriod,
  type PayslipSegment,
  SEGMENT_CONTRACT_SELECT,
  segmentContractOf,
  splitSegments,
} from './payslip-split';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { targetStores } from '../admin-scope/target-stores';
import { PAYSLIP_BP_NOT_CHOSEN } from './payslip-target-bp';

/** 급여 기간 — 그 달 1일 ~ 말일. 근로계약의 임금지급 월 · 일은 언제 주는지일 뿐 셈하는 기간을 바꾸지 않는다. */
function payPeriod(month: string) {
  const { gte, lt } = monthRange(month);
  return { start: gte, end: addDays(lt, -1), next: lt };
}
/** 이 달 명세서 — 목록(GET /payslips)과 같이 급여 기간 시작일이 그 달인 것. */
const monthPayslipWhere = (month: string) =>
  ({ periodStartDate: monthRange(month) }) satisfies Prisma.PayslipWhereInput;

interface Candidate {
  staffMemberId: number;
  staffName: string;
  storeId: number;
  employmentType: EmploymentType;
  /** 급여 기간에 걸친 유효 계약, 가장 늦게 시작한 것부터 */
  contractIds: number[];
  /**
   * 만들 장(구간 나누기, PAY-25) — 기간 순. 장마다 참조 계약의 식대 · 자가운전보조금 · 육아수당(PAY-24). 계약이 없으면 빈 배열
   */
  segments: (PayslipSegment & { allowances: ContractAllowances | null })[];
  /** 그 달 장이 한 장이라도 있으면 그중 기간이 가장 앞선 장 ID */
  payslipId: number | null;
  hasAttendance: boolean;
  /** 직원 레코드의 퇴직일(YYYY-MM-DD), 없으면 null */
  retiredDate: string | null;
}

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

/** 트랜잭션 안의 「그 달 장 있음」 재확인이 던진 409(`exists`) */
const isExists = (e: unknown) =>
  e instanceof ConflictException &&
  (e.getResponse() as { code?: string }).code === 'PAYSLIP_EXISTS';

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
        segments: c.segments.map((g) => ({
          periodStartDate: g.start,
          periodEndDate: g.end,
          employmentType: g.employmentType,
          contractId: g.contractId,
        })),
      })),
    };
  }

  /**
   * 직원 한 명의 초안 — 고용 형태가 바뀐 달이면 구간마다 한 장씩 한 트랜잭션에서(PAY-25). 관리자 계정이 사용 중이 아니면 null(403).
   * 범위 밖 · 가려지는 · 없는 직원 404, 이 달 장이 한 장이라도 있으면 409 PAYSLIP_EXISTS(본문 payslipId = 기간이 가장 앞선 장),
   * 유효한 계약이 없으면 422 NO_VALID_CONTRACT.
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
    const masters = await loadDraftMasters(this.prisma);
    try {
      const sheets = await this.createSheets(
        adminAccountId,
        candidate,
        month,
        masters,
      );
      const payslipIds = sheets.map((s) => s.payslipId);
      return { payslipId: payslipIds[0], payslipIds };
    } catch (e) {
      // 동시 생성으로 고유 키에 걸렸으면 먼저 만든 그 달 장(기간이 가장 앞선 장)을 다시 읽어 싣는다
      if (isUniqueViolation(e)) {
        const first = await this.prisma.payslip.findFirst({
          where: { staffMemberId, ...monthPayslipWhere(month) },
          orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
          select: { payslipId: true },
        });
        throw exists(first?.payslipId);
      }
      throw e;
    }
  }

  /**
   * 관리 범위의 작성 대상 모두. 이미 있음 · 계약 없음은 건너뛴다(skipped 는 직원마다 한 줄). created 는 장마다 한 줄이다 — 고용 형태가
   * 바뀐 직원은 두 줄 이상(PAY-25). 한 직원의 장들은 한 트랜잭션이라 일부 장만 생기지 않고, 직원마다 따로 트랜잭션이라 중간에 실패해도
   * 앞서 만든 초안은 남는다 — 다시 돌리면 이미 있음으로 건너뛰므로 이어서 만든다.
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

    const masters = await loadDraftMasters(this.prisma);
    for (const c of creatable) {
      try {
        const sheets = await this.createSheets(
          adminAccountId,
          c,
          month,
          masters,
        );
        for (const s of sheets)
          result.created.push({
            payslipId: s.payslipId,
            staffMemberId: c.staffMemberId,
            staffName: c.staffName,
            hasMissingAttendance: s.hasMissingAttendance,
            periodStartDate: s.segment.start,
            periodEndDate: s.segment.end,
            employmentType: s.segment.employmentType,
            isSplit: isSplitPeriod(s.segment.start, s.segment.end),
          });
      } catch (e) {
        if (!isUniqueViolation(e) && !isExists(e)) throw e;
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
            ...SEGMENT_CONTRACT_SELECT,
            ...CONTRACT_ALLOWANCE_SELECT,
          },
        },
        payslips: {
          where: payslips,
          orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
          select: { payslipId: true },
        },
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
    const start = dateOnly(period.start);
    const end = dateOnly(period.end);
    return rows.map((r) => {
      const employmentType = r.contracts[0]?.employmentType ?? r.employmentType;
      const allowancesOf = (contractId: number) =>
        r.contracts.find((c) => c.contractId === contractId) ?? null;
      let segments: PayslipSegment[];
      try {
        segments = splitSegments(
          r.contracts.map((c) => segmentContractOf(c, start)),
          start,
          end,
          employmentType,
        );
      } catch (e) {
        // 직원 하나를 고르면 422 그대로. 목록 · 일괄은 그 직원만 계약 없음으로 두고(원인은 splitSegments 가 로그로) 다른 직원은 이어서
        if (staffMemberId !== undefined) throw e;
        segments = [];
      }
      // 하루도 효력이 없는 계약(시작 전에 종료)은 구간 나누기가 뺀다 — 작성 대상의 계약도 구간에 든 계약만
      const live = new Set(segments.flatMap((g) => g.contractIds));
      return {
        staffMemberId: r.staffMemberId,
        staffName: r.name,
        storeId: r.storeId,
        employmentType:
          r.contracts.find((c) => live.has(c.contractId))?.employmentType ??
          r.employmentType,
        contractIds: r.contracts
          .map((c) => c.contractId)
          .filter((id) => live.has(id)),
        segments: segments.map((g) => ({
          ...g,
          allowances: allowancesOf(g.contractId),
        })),
        payslipId: r.payslips[0]?.payslipId ?? null,
        hasAttendance: hasAttendance.has(r.staffMemberId),
        retiredDate: r.retiredDate && dateOnly(r.retiredDate),
      };
    });
  }

  /**
   * 한 직원의 그 달 장들을 한 트랜잭션에서 만든다(구간마다 한 장, PAY-25 — `createDraftSheet`). 트랜잭션 안에서 직원 행을 잠그고
   * (SELECT … FOR UPDATE) 그 달 장이 있는지 다시 본다 — 동시 요청을 막고, 배포 중 옛 인스턴스(잠그지 않는다)와 겹칠 틈을 줄인다
   * (고유 키는 기간까지라 기간이 다른 장은 막지 못한다). 있으면 409 PAYSLIP_EXISTS(기간이 가장 앞선 장).
   */
  private createSheets(
    adminAccountId: number,
    c: Candidate,
    month: string,
    masters: DraftMaster[],
  ): Promise<
    {
      payslipId: number;
      hasMissingAttendance: boolean;
      segment: PayslipSegment;
    }[]
  > {
    const monthStart = payPeriod(month).start;
    const split =
      c.segments.length > 1
        ? c.segments.map((g) => ({
            start: g.start,
            end: g.end,
            employmentType: g.employmentType,
          }))
        : null;
    // 같은 고용 형태 장 수 — 둘 이상인 형태의 장은 세 수당을 재직 역일로 일할한다(PAY-24, 결정 기록 17. 예: 파트 → 정직원 → 파트면 파트 장 둘)
    const sameType = (g: PayslipSegment) =>
      c.segments.filter((x) => x.employmentType === g.employmentType).length;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM staff_members WHERE staff_member_id = ${c.staffMemberId} FOR UPDATE`;
      const [existing] = await tx.payslip.findMany({
        where: { staffMemberId: c.staffMemberId, ...monthPayslipWhere(month) },
        orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
        take: 1,
        select: { payslipId: true },
      });
      if (existing) throw exists(existing.payslipId);
      const out: {
        payslipId: number;
        hasMissingAttendance: boolean;
        segment: PayslipSegment;
      }[] = [];
      for (const segment of c.segments) {
        const created = await createDraftSheet(tx, adminAccountId, masters, {
          staffMemberId: c.staffMemberId,
          storeId: c.storeId,
          segment,
          allowances: segment.allowances,
          prorateAllowances: sameType(segment) > 1,
          monthStart,
          split,
          summary: '초안 생성',
        });
        out.push({ ...created, segment });
      }
      return out;
    });
  }
}
