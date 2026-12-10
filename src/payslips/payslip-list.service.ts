import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PayslipReviewReasonValue,
  PayslipStatus,
  Prisma,
} from '@prisma/client';
import {
  AdminScopeService,
  consentOpensStore,
  hidesPersonalData,
} from '../admin-scope/admin-scope.service';
import {
  HQ_SHARING_CONSENTED,
  HQ_SHARING_SELECT,
  hqSharingConsentedOf,
} from '../admin-scope/hq-sharing';
import { adminNames } from '../common/admin-names';
import { containsText } from '../common/contains-text';
import { PERSONAL_DATA_KEY } from '../common/personal-data-key.provider';
import { PrismaService } from '../prisma/prisma.service';
import { addDays } from '../staff-members/kst-date';
import {
  NO_PAYROLL_ACCOUNT,
  readPayrollAccount,
} from '../staff-members/payroll-account';
import {
  PayslipListQueryDto,
  PayslipSummaryQueryDto,
} from './dto/payslip-list.query.dto';
import {
  PayslipDetailResponseDto,
  PayslipListItemDto,
  PayslipListResponseDto,
  PayslipStatusCountsDto,
  PayslipSummaryResponseDto,
} from './dto/payslip.response.dto';
import {
  BONUS_ITEM_CODE,
  dateOnly,
  EMPLOYMENT_INJURY_ITEM_CODES,
  HEALTH_PENSION_ITEM_CODES,
  isAmountMissing,
  ITEM_ORDER,
  monthRange,
  pickedStores,
  REPLACED_BY_WITHHOLDING,
  storeFieldsOf,
  storeInfoOf,
  WORK_BREAKDOWN_SELECT,
  workBreakdownOf,
} from './payslip-shared';
import {
  insuredWhere,
  payslipInsurance,
  payslipInsuranceMany,
} from './payslip-insurance';
import {
  adminHasMenuAction,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { CONTRACTS_MENU } from '../contracts/contracts-menu';
import { targetStores } from '../admin-scope/target-stores';
import { PAYSLIP_BP_NOT_CHOSEN } from './payslip-target-bp';
import {
  confirmableFrom,
  periodContractIds,
} from './payslip-attendance-reasons';

const STATUSES = Object.values(PayslipStatus);

/**
 * 검토 대기 사유 다섯 — 이 순서로 보인다(WHALEERP-234). 금액 미입력(DEDUCTION_MISSING — 표시 이름 「금액 미입력」)은 사유 행으로
 * 남기지 않고 공제 칸 · 종류 있는 상여 줄로 판정한다(운영 정책 PAY-06, WHALEERP-796) — 확정은 지금처럼 막는다.
 */
export const REVIEW_PENDING_REASONS = [
  'MISSING_ATTENDANCE',
  'AFTER_CONTRACT_END',
  'CONTRACT_CHANGED',
  'DEDUCTION_MISSING',
  'ATTENDANCE_NEEDS_REVIEW',
] as const satisfies readonly PayslipReviewReasonValue[];

/** 사유 행으로 남는 검토 대기 사유 — 금액 미입력 말고 넷 */
const STORED_REVIEW_REASONS = REVIEW_PENDING_REASONS.filter(
  (r) => r !== 'DEDUCTION_MISSING',
);

/**
 * 금액 미입력 — 보이는 공제(기본 공제 · 붙인 추가 공제, 3.3% 를 켜면 소득세 · 지방소득세 대신 원천징수, 4대보험은 근로계약에서
 * 가입한 것만 — WHALEERP-756. 미가입이어도 0 아닌 금액 줄은 보이지만 미입력 줄은 금액이 없어 숨는다) 또는 종류 있는 상여 줄(옛
 * 「상여」 줄은 세지 않는다 — WHALEERP-796, PAY-06 · PAY-21 2026-12-10 재영) 중 넣지 않은 줄이 있다. 확정이 막는 조건(PayslipEditService.confirm, `isAmountMissing`)과 같다. 가입 여부는
 * 명세서 행의 급여 기간으로 셀 수 없어 그 달의 급여 기간(1일 ~ 말일 — 명세서는 늘 그렇다, payslip-draft payPeriod)으로 센다.
 */
function deductionMissing(month: string): Prisma.PayslipWhereInput {
  const { gte, lt } = monthRange(month);
  const end = addDays(lt, -1);
  const unentered = (
    line: Prisma.PayslipItemWhereInput,
  ): Prisma.PayslipWhereInput => ({
    payslipItems: { some: { isEntered: false, ...line } },
  });
  const basic = (codes: Set<string>): Prisma.PayslipItemWhereInput => ({
    itemCategory: 'BASIC',
    payslipItemMaster: { itemCode: { in: [...codes] } },
  });
  return {
    OR: [
      unentered({ itemCategory: 'ADDITIONAL' }),
      {
        isWithholdingApplied: true,
        ...unentered({ itemCategory: 'WITHHOLDING' }),
      },
      {
        isWithholdingApplied: false,
        ...unentered(basic(REPLACED_BY_WITHHOLDING)),
      },
      {
        AND: [
          insuredWhere('isHealthPensionInsured', gte, end),
          unentered(basic(HEALTH_PENSION_ITEM_CODES)),
        ],
      },
      {
        AND: [
          insuredWhere('isEmploymentInjuryInsured', gte, end),
          unentered(basic(EMPLOYMENT_INJURY_ITEM_CODES)),
        ],
      },
      // 그 밖의 기본 공제(지금은 없다 — 기본 공제는 여섯)는 늘 보인다(`isItemCodeShown`). 미가입 4대보험 줄은 0 아닌 금액이면 보이지만
      // 여기서 보는 줄은 미입력뿐이라(미입력 + 미가입 = 숨김) 가입한 경우만 센다 — `isShown` 과 같은 판정
      unentered({
        itemCategory: 'BASIC',
        payslipItemMaster: {
          itemCode: {
            notIn: [
              ...REPLACED_BY_WITHHOLDING,
              ...HEALTH_PENSION_ITEM_CODES,
              ...EMPLOYMENT_INJURY_ITEM_CODES,
            ],
          },
        },
      }),
      // 종류 있는 상여 줄만 — 종류 없는 옛 「상여」 줄은 세지 않는다(WHALEERP-796, PAY-06 · PAY-21 2026-12-10 재영). 카테고리는
      // 보지 않는다(`isAmountMissing` 과 같은 식)
      unentered({
        bonusTypeCode: { not: null },
        payslipItemMaster: { itemCode: BONUS_ITEM_CODE },
      }),
    ],
  };
}

/**
 * 검토 대기 — 확인하지 않은 검토 사유가 남았거나 금액 미입력(공제 칸 · 종류 있는 상여 줄)인 작성 중 · 검토 중 명세서(검토 대기는 상태가 아니라 분류다,
 * 2026-10-26). 확정이 사유를 모두 확인하고 금액 미입력을 막으므로 확정 · 발송된 명세서는 검토 대기가 아니지만, 그 규칙에 기대지
 * 않고 상태로도 거른다
 */
const reviewPending = (month: string): Prisma.PayslipWhereInput => ({
  status: { in: ['DRAFTING', 'REVIEWING'] },
  OR: [
    {
      payslipReviewReasons: {
        some: {
          acknowledgedAt: null,
          reviewReason: { in: STORED_REVIEW_REASONS },
        },
      },
    },
    deductionMissing(month),
  ],
});

/** 출퇴근 누락 사유가 없거나 모두 확인됐으면 출퇴근 확인. */
const attendanceConfirmed = (
  reasons: { reviewReason: PayslipReviewReasonValue }[],
) => !reasons.some((r) => r.reviewReason === 'MISSING_ATTENDANCE');

/** 확인하지 않은 검토 사유와 금액 미입력을 정해진 순서로, 한 번씩 */
const pendingReasonsOf = (
  reasons: { reviewReason: PayslipReviewReasonValue }[],
  deductionMissing: boolean,
) =>
  REVIEW_PENDING_REASONS.filter((code) =>
    code === 'DEDUCTION_MISSING'
      ? deductionMissing
      : reasons.some((r) => r.reviewReason === code),
  );

const LIST_SELECT = {
  payslipId: true,
  staffMemberId: true,
  storeId: true,
  periodStartDate: true,
  periodEndDate: true,
  employmentType: true,
  status: true,
  staffMember: { select: { name: true, ...HQ_SHARING_SELECT } },
  // 확인하지 않은 사유만 — 출퇴근 확인 여부와 검토 대기 사유를 함께 낸다
  payslipReviewReasons: {
    where: { acknowledgedAt: null },
    select: { reviewReason: true },
  },
  // 넣지 않은 공제 · 종류 있는 상여 줄 — 공제가 보이는 줄인지는 3.3% 적용 여부 · 4대보험 가입 여부로 가린다(금액 미입력 검토 대기, WHALEERP-796)
  isWithholdingApplied: true,
  payslipItems: {
    where: {
      isEntered: false,
      OR: [
        { itemCategory: { not: 'EARNING' } },
        {
          bonusTypeCode: { not: null },
          payslipItemMaster: { itemCode: BONUS_ITEM_CODE },
        },
      ],
    },
    select: {
      itemCategory: true,
      bonusTypeCode: true,
      // 미입력 줄만 읽으니 금액은 늘 비었다 — 판정(isAmountMissing)이 금액을 보는 모양이라 같이 읽는다
      isEntered: true,
      adjustedAmount: true,
      calculatedAmount: true,
      payslipItemMaster: { select: { itemCode: true } },
    },
  },
  payslipDispatches: {
    where: { status: 'SUCCEEDED' },
    orderBy: [{ sentAt: 'desc' }, { payslipDispatchId: 'desc' }],
    take: 1,
    select: { sentAt: true },
  },
} satisfies Prisma.PayslipSelect;

const DETAIL_SELECT = {
  payslipId: true,
  staffMemberId: true,
  storeId: true,
  contractId: true,
  periodStartDate: true,
  periodEndDate: true,
  employmentType: true,
  attendanceStartDate: true,
  attendanceEndDate: true,
  status: true,
  isPremiumApplied: true,
  isWithholdingApplied: true,
  grossPayAmount: true,
  totalDeductionAmount: true,
  netPayAmount: true,
  confirmedAt: true,
  createdAt: true,
  updatedAt: true,
  staffMember: { select: { name: true, retiredDate: true } },
  contract: { select: { contractId: true, status: true, wageAmount: true } },
  payslipItems: {
    orderBy: ITEM_ORDER,
    select: {
      payslipItemId: true,
      itemCategory: true,
      payslipItemMasterId: true,
      itemName: true,
      isTaxFree: true,
      calculatedAmount: true,
      adjustedAmount: true,
      isEntered: true,
      workMinutes: true,
      calculationText: true,
      bonusTypeCode: true,
      payslipItemMaster: { select: { itemCode: true } },
    },
  },
  payslipReviewReasons: {
    orderBy: { payslipReviewReasonId: 'asc' },
    select: {
      payslipReviewReasonId: true,
      reviewReason: true,
      detail: true,
      acknowledgedAt: true,
    },
  },
  payslipLogs: {
    orderBy: [{ changedAt: 'desc' }, { payslipLogId: 'desc' }],
    select: {
      payslipLogId: true,
      logType: true,
      fromStatus: true,
      toStatus: true,
      summary: true,
      changedBy: true,
      changedAt: true,
    },
  },
  payslipDispatches: {
    orderBy: [{ sentAt: 'asc' }, { payslipDispatchId: 'asc' }],
    select: {
      payslipDispatchId: true,
      channel: true,
      status: true,
      sentAt: true,
    },
  },
  // 일자별 근무 내역(WHALEERP-794)
  ...WORK_BREAKDOWN_SELECT,
} satisfies Prisma.PayslipSelect;

const zeroCounts = (): PayslipStatusCountsDto => ({
  DRAFTING: 0,
  REVIEWING: 0,
  CONFIRMED: 0,
  SENT: 0,
});

/**
 * 급여명세서 관리 목록 · 상세(WHALEERP-330). 근무지 범위는 관리자의 관리 범위(AdminScopeService)이고, 본사 역할의
 * 가림(hidesPersonalData)은 직원 목록 · 상세와 같은 기준이다 — 가맹 점포에서 본사 제공 동의를 하지 않은 직원의
 * 명세서는 목록에서 근무지 · 급여 기간만 남기고, 상세는 404 다.
 */
@Injectable()
export class PayslipListService {
  private readonly logger = new Logger(PayslipListService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
    @Inject(PERSONAL_DATA_KEY) private readonly key: Buffer | null,
  ) {}

  /** 목록. 관리자 계정이 없거나 사용 중이 아니면 null(컨트롤러가 403). */
  async list(
    adminAccountId: number,
    query: PayslipListQueryDto,
    bp?: TargetBpContext,
  ): Promise<PayslipListResponseDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const { roleTypeCode } = manageable;
    // 점포 · 점포 유형을 고르면 관리 범위 안에서 좁힌다. 범위 밖 ID 는 조용히 빠진다(직원 목록과 같다).
    const stores = await pickedStores(
      this.prisma,
      manageable.stores,
      query.storeIds,
      query.storeTypes,
    );
    if (stores.length === 0)
      return {
        items: [],
        total: 0,
        statusCounts: zeroCounts(),
        reviewPendingCount: 0,
      };

    const ids = (list: typeof stores) => list.map((s) => s.storeId);
    const allStores = { storeId: { in: ids(stores) } };
    const period = { periodStartDate: monthRange(query.month) };
    // 가린 줄의 상태 · 이름으로 거르면 그 줄의 상태가 드러나거나 이름이 맞는지 드러난다. 상태나 직원명으로 거를 때
    // 본사 역할에게는, 동의하지 않은 직원이 가려지는 점포에서 동의한 직원 명세서만 남긴다 — 직원 목록의 개인 칸
    // 필터와 같다. 네 상태를 모두 고른 것은 거르지 않은 것과 같다. 상태 건수는 상태 필터와 상관없이 가린 줄도 센다
    // (ATT-30 — 건수는 개인 단위가 아니다). 다만 직원명으로 거르면 건수도 그 이름 · 가림 조건을 따른다 — 건수로 가린
    // 직원에게 그 이름의 명세서가 있는지 드러나지 않게.
    const status = query.status && [...new Set(query.status)];
    const filtersStatus = !!status && status.length < STATUSES.length;
    const name: Prisma.PayslipWhereInput | null = query.staffName
      ? { staffMember: { name: containsText(query.staffName) } }
      : null;
    const open = stores.filter(
      (s) => !hidesPersonalData(roleTypeCode, s, false),
    );
    // 동의한 직원만 보이는 점포 — 폐점한 가맹 점포는 동의해도 가려 어느 갈래에도 들지 않는다
    const masking = stores.filter((s) => consentOpensStore(roleTypeCode, s));
    const consentedOnly: Prisma.PayslipWhereInput =
      open.length < stores.length
        ? {
            OR: [
              { storeId: { in: ids(open) } },
              {
                storeId: { in: ids(masking) },
                staffMember: HQ_SHARING_CONSENTED,
              },
            ],
          }
        : allStores;
    // 검토 대기로 거르는 것도 개인 칸 필터다 — 가린 줄이 검토 대기인지 드러나지 않게 상태 필터처럼 동의한 직원만 남긴다
    const pendingOnly = query.reviewPending === true;
    const where: Prisma.PayslipWhereInput = {
      AND: [
        filtersStatus || name || pendingOnly ? consentedOnly : allStores,
        period,
        ...(name ? [name] : []),
        ...(filtersStatus ? [{ status: { in: status } }] : []),
        ...(pendingOnly ? [reviewPending(query.month)] : []),
      ],
    };
    const countWhere: Prisma.PayslipWhereInput = name
      ? { AND: [consentedOnly, period, name] }
      : { ...allStores, ...period };

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const [rows, total, grouped, reviewPendingCount] =
      await this.prisma.$transaction([
        this.prisma.payslip.findMany({
          where,
          // 화면은 직원 이름순이다. 가린 줄도 이름 자리에 선다 — 이름 첫 글자 언저리가 드러나는 것은 받아들인다.
          orderBy: [{ staffMember: { name: 'asc' } }, { payslipId: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: LIST_SELECT,
        }),
        this.prisma.payslip.count({ where }),
        this.prisma.payslip.groupBy({
          by: ['status'],
          where: countWhere,
          _count: { _all: true },
          // 트랜잭션 배열 안의 groupBy 는 orderBy 가 없으면 타입이 맞지 않는다(Prisma).
          orderBy: { status: 'asc' },
        }),
        // 검토 대기 건수는 가린 줄을 빼고 센다 — 가린 줄을 세면 「검토 대기만」 목록과의 차이로 가린 직원의 검토 대기(근태 이상 ·
        // 금액 미입력) 여부가 드러난다(ATT-30, 운영 정책 v218, PR #169 리뷰)
        this.prisma.payslip.count({
          where: {
            AND: [
              consentedOnly,
              period,
              ...(name ? [name] : []),
              reviewPending(query.month),
            ],
          },
        }),
      ]);
    const statusCounts = zeroCounts();
    // 트랜잭션 배열 안에서는 groupBy 결과 타입이 _count 를 좁히지 못해 모양을 붙인다.
    for (const g of grouped as {
      status: PayslipStatus;
      _count: { _all: number };
    }[])
      statusCounts[g.status] = g._count._all;
    if (rows.length === 0)
      return { items: [], total, statusCounts, reviewPendingCount };

    const infoOf = await storeInfoOf(
      this.prisma,
      rows.map((r) => r.storeId),
    );
    const storeById = new Map(stores.map((s) => [s.storeId, s]));
    const masked = (r: (typeof rows)[number]) =>
      hidesPersonalData(
        roleTypeCode,
        storeById.get(r.storeId),
        hqSharingConsentedOf(r.staffMember),
      );
    const editable = (r: (typeof rows)[number]) =>
      r.status === 'DRAFTING' || r.status === 'REVIEWING';
    // 금액 미입력을 가를 가입 여부 — 가린 줄 · 검토 대기가 될 수 없는 줄은 읽지 않는다. 쪽 전체를 한 번에(줄마다 읽지 않게)
    const insuranceOf = await payslipInsuranceMany(
      this.prisma,
      rows.filter((r) => !masked(r) && editable(r)),
    );
    const items = rows.map((r): PayslipListItemDto => {
      const shown = {
        storeId: r.storeId,
        ...storeFieldsOf(infoOf(r.storeId)),
        periodStartDate: dateOnly(r.periodStartDate),
        periodEndDate: dateOnly(r.periodEndDate),
      };
      if (masked(r))
        return {
          ...shown,
          payslipId: null,
          isMasked: true,
          staffName: null,
          employmentType: null,
          isAttendanceConfirmed: null,
          status: null,
          lastSentAt: null,
          pendingReviewReasons: null,
        };
      return {
        ...shown,
        payslipId: r.payslipId,
        isMasked: false,
        staffName: r.staffMember.name,
        employmentType: r.employmentType,
        isAttendanceConfirmed: attendanceConfirmed(r.payslipReviewReasons),
        status: r.status,
        lastSentAt: r.payslipDispatches[0]?.sentAt ?? null,
        // 필터 · 건수(reviewPending)와 같은 기준 — 작성 중 · 검토 중만 검토 대기다
        pendingReviewReasons: editable(r)
          ? pendingReasonsOf(
              r.payslipReviewReasons,
              r.payslipItems.some((l) =>
                isAmountMissing(l, r.isWithholdingApplied, insuranceOf(r)),
              ),
            )
          : [],
      };
    });
    return { items, total, statusCounts, reviewPendingCount };
  }

  /**
   * 점포 하나 · 급여 월 하나의 요약 — 고용형태별 건수 · 지급 합계(WHALEERP-621). 네 상태를 모두 센다. 관리 범위 밖 점포는
   * 목록처럼 0건이다. 본사 역할에게 가려지는 점포면 본사 제공 동의를 한 직원 명세서만 센다 — 목록의 상태 건수와 달리
   * 금액이 붙어, 가린 직원의 급여가 합계로 드러나지 않게(2026-10-27 재영). 폐점한 가맹 점포는 동의한 직원도 가리므로
   * 0건이다(ATT-30 v227). 관리자 계정이 없거나 사용 중이 아니면 null.
   */
  async summary(
    adminAccountId: number,
    query: PayslipSummaryQueryDto,
    bp?: TargetBpContext,
  ): Promise<PayslipSummaryResponseDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const store = manageable.stores.find((s) => s.storeId === query.storeId);
    const result: PayslipSummaryResponseDto = {
      month: query.month,
      total: { count: 0, grossPayAmount: 0 },
      fullTime: { count: 0, grossPayAmount: 0 },
      partTime: { count: 0, grossPayAmount: 0 },
    };
    // 동의해도 가려지는 점포(폐점한 가맹 점포, ATT-30 v227)면 본사 역할에게는 셀 명세서가 없다
    if (!store || hidesPersonalData(manageable.roleTypeCode, store, true))
      return result;

    const grouped = await this.prisma.payslip.groupBy({
      by: ['employmentType'],
      where: {
        storeId: store.storeId,
        periodStartDate: monthRange(query.month),
        ...(consentOpensStore(manageable.roleTypeCode, store) && {
          staffMember: HQ_SHARING_CONSENTED,
        }),
      },
      _count: { _all: true },
      _sum: { grossPayAmount: true },
    });
    for (const g of grouped) {
      const group = {
        count: g._count._all,
        grossPayAmount: g._sum.grossPayAmount ?? 0,
      };
      result[g.employmentType === 'FULL_TIME' ? 'fullTime' : 'partTime'] =
        group;
      result.total.count += group.count;
      result.total.grossPayAmount += group.grossPayAmount;
    }
    return result;
  }

  /**
   * 상세. 없거나 관리 범위 밖이거나 가려지는 명세서면 null — 셋을 가르지 않는다(컨트롤러가 모두 같은 404). 가림은
   * 나머지를 읽기 전에 정한다 — 읽은 뒤에 거르면 가려지는 명세서의 404 만 늦어 응답 시간으로 드러난다(직원 상세와 같다).
   */
  async findOne(
    adminAccountId: number,
    payslipId: number,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const found = await this.prisma.payslip.findFirst({
      where: {
        payslipId,
        storeId: { in: manageable.stores.map((s) => s.storeId) },
      },
      select: {
        storeId: true,
        staffMember: { select: HQ_SHARING_SELECT },
      },
    });
    if (
      !found ||
      hidesPersonalData(
        manageable.roleTypeCode,
        manageable.stores.find((s) => s.storeId === found.storeId),
        hqSharingConsentedOf(found.staffMember),
      )
    )
      return null;

    const [p, infoOf] = await Promise.all([
      this.prisma.payslip.findUniqueOrThrow({
        where: { payslipId },
        select: DETAIL_SELECT,
      }),
      storeInfoOf(this.prisma, [found.storeId]),
    ]);
    // 급여 계좌(2026-11-30) — 지금까지 계좌번호를 볼 수 있던 사람 범위를 넓히지 않는다(사용자 결정): 직원 상세 근로계약 칸처럼 근로계약
    // 관리 조회 권한이 있어야 하고, 범위 판정도 같다(canManageStaffAccount — 본사 역할의 가맹 직원은 false). 볼 수 없으면 신고 정보를 읽지도
    // 풀지도 않는다(재영 2026-10-29). 메뉴 권한이 없으면 범위는 묻지 않는다
    const canViewPayrollAccount =
      (await adminHasMenuAction(this.prisma, adminAccountId, CONTRACTS_MENU, [
        'read',
      ])) &&
      (await this.scope.canManageStaffAccount(
        adminAccountId,
        p.staffMemberId,
        bp,
      ));
    const [changedByName, confirmable, insurance, account] = await Promise.all([
      adminNames(
        this.prisma,
        p.payslipLogs.map((l) => l.changedBy),
      ),
      // 확정할 수 있는 첫날 — 확정(confirm)과 같은 판정. 화면이 그 전에는 [확정]을 막는다(WHALEERP-690). 확정할 수 없는 상태면 null
      p.status === 'DRAFTING' || p.status === 'REVIEWING'
        ? periodContractIds(
            this.prisma,
            p.staffMemberId,
            p.periodStartDate,
            p.periodEndDate,
          ).then((contractIds) =>
            confirmableFrom(this.prisma, {
              staffMemberId: p.staffMemberId,
              contractIds,
              periodEndDate: p.periodEndDate,
            }),
          )
        : null,
      // 4대보험 가입 여부 — 화면이 공제 줄을 보이고 감춘다(WHALEERP-756). 가림을 정한 뒤라 가린 명세서에는 읽지 않는다
      payslipInsurance(this.prisma, p),
      canViewPayrollAccount
        ? readPayrollAccount(
            this.prisma,
            this.key,
            p.staffMemberId,
            this.logger,
          )
        : NO_PAYROLL_ACCOUNT,
    ]);
    const items = p.payslipItems.map(({ payslipItemMaster, ...item }) => ({
      ...item,
      itemCode: payslipItemMaster.itemCode,
    }));
    return {
      payslipId: p.payslipId,
      staffMemberId: p.staffMemberId,
      staffName: p.staffMember.name,
      retiredDate:
        p.staffMember.retiredDate && dateOnly(p.staffMember.retiredDate),
      storeId: p.storeId,
      ...storeFieldsOf(infoOf(p.storeId)),
      contractId: p.contractId,
      periodStartDate: dateOnly(p.periodStartDate),
      periodEndDate: dateOnly(p.periodEndDate),
      employmentType: p.employmentType,
      status: p.status,
      isPremiumApplied: p.isPremiumApplied,
      isWithholdingApplied: p.isWithholdingApplied,
      ...insurance,
      grossPayAmount: p.grossPayAmount,
      totalDeductionAmount: p.totalDeductionAmount,
      netPayAmount: p.netPayAmount,
      attendanceStartDate: dateOnly(p.attendanceStartDate),
      attendanceEndDate: dateOnly(p.attendanceEndDate),
      // 목록과 같은 판정 — 확인하지 않은 사유만 본다(확정하면 모두 확인돼 true)
      isAttendanceConfirmed: attendanceConfirmed(
        p.payslipReviewReasons.filter((r) => r.acknowledgedAt === null),
      ),
      confirmedAt: p.confirmedAt,
      confirmableFrom: confirmable,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      contract: p.contract,
      items,
      reviewReasons: p.payslipReviewReasons,
      logs: p.payslipLogs.map((l) => ({
        ...l,
        changedByName: changedByName.get(l.changedBy) ?? null,
      })),
      dispatches: p.payslipDispatches,
      canViewPayrollAccount,
      ...account,
      workBreakdown: workBreakdownOf(p, items, { hidden: false }),
    };
  }
}
