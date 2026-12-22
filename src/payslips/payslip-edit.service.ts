import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  EmploymentType,
  PayslipItemCategory,
  PayslipStatus,
  Prisma,
} from '@prisma/client';
import {
  AdminScopeService,
  hidesPersonalData,
} from '../admin-scope/admin-scope.service';
import {
  HQ_SHARING_SELECT,
  hqSharingConsentedOf,
} from '../admin-scope/hq-sharing';
import { CodesService } from '../codes/codes.service';
import { sameMillisecond } from '../common/updated-at';
import { PrismaService } from '../prisma/prisma.service';
import { kstToday } from '../staff-members/kst-date';
import {
  PayslipStatusChangeDto,
  SavePayslipDto,
  SplitPayslipDeductionsDto,
} from './dto/payslip-edit.dto';
import {
  PayslipAdditionalItemsResponseDto,
  PayslipBonusTypeDto,
  PayslipBonusTypesResponseDto,
  PayslipPreviousResponseDto,
  SplitPayslipDeductionsResponseDto,
} from './dto/payslip-edit.response.dto';
import { PayslipDetailResponseDto } from './dto/payslip.response.dto';
import { PayslipListService } from './payslip-list.service';
import {
  checkTaxFreeLimits,
  needsTaxFreeLimitCheck,
  readTaxFreeLimits,
  taxFreeFieldOf,
  type TaxFreeAmounts,
  type TaxFreeLimits,
} from '../contracts/tax-free-limit';
import {
  ATTENDANCE_REVIEW_REASONS,
  attendanceReviewReasons,
  MIXED_EMPLOYMENT_DETAIL,
  OLD_MIXED_EMPLOYMENT_DETAIL,
  periodContractIds,
  contractsEmploymentMixed,
  reviewReasonsOf,
  type SplitRange,
} from './payslip-attendance-reasons';
import {
  createDraftSheet,
  loadDraftMasters,
  previousSheetOf,
  withholdingStartOf,
} from './payslip-draft-sheet';
import {
  allocateSplit,
  employmentBoundaries,
  groupConfirmableFrom,
  isSplitPeriod,
  loadSegments,
  loadSplitGroup,
  monthGroupWhere,
  participantsOf,
  type PayslipSegment,
  rangeText,
  refreshSplitDetails,
  sheetNeedsSplit,
  splitItemsOf,
  splitLabel,
  splitLineOf,
} from './payslip-split';
import {
  allowanceAmountOf,
  allowanceProrationOf,
  amountsOf,
  basisOf,
  CALCULATED_ITEM_CODES,
  calculatePayslip,
  CalculatedItemCode,
  CONTRACT_ALLOWANCE_SELECT,
  ENTERED_HOURS_ITEM_CODES,
  enteredBasis,
  payInputOf,
} from './payslip-calculation';
import {
  addDay,
  contractOn,
  hoursText,
  PayBasis,
  PayResult,
  repriceOvertime,
  withHours,
} from './pay-calculation';
import { isInsured, payslipInsurance } from './payslip-insurance';
import { PAYSLIP_NOT_FOUND_MESSAGE } from './payslip-menu';
import {
  amountOf,
  BONUS_ITEM_CODE,
  dateOnly,
  EMPLOYMENT_LABEL,
  isAmountMissing,
  isShown,
  ITEM_ORDER,
  monthRange,
  notSendingSince,
  type PayslipInsurance,
  REFUNDABLE_ITEM_CODES,
  replaceWorkBreakdown,
  SENDING_STALE_MS,
} from './payslip-shared';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { targetStores } from '../admin-scope/target-stores';
import { PAYSLIP_BP_NOT_CHOSEN } from './payslip-target-bp';

type Tx = Prisma.TransactionClient;

export const MAX_INT = 2_147_483_647;
const EDITABLE: readonly PayslipStatus[] = ['DRAFTING', 'REVIEWING'];
const CONFIRMED: readonly PayslipStatus[] = ['CONFIRMED', 'SENT'];

const NOW_STATUS: Record<PayslipStatus, string> = {
  DRAFTING: '작성 중인 급여명세서입니다',
  REVIEWING: '검토 중인 급여명세서입니다',
  CONFIRMED: '이미 확정한 급여명세서입니다',
  SENT: '이미 발송한 급여명세서입니다',
};

/** 409 PAYSLIP_STATUS_CONFLICT — 지금 상태로는 그 일을 할 수 없다. 본문에 지금 상태를 싣는다(근로계약 상태 전환과 같은 모양). */
export const statusConflict = (now: PayslipStatus) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'PAYSLIP_STATUS_CONFLICT',
    message: `${NOW_STATUS[now]}. 화면을 새로 고쳐 지금 상태를 확인해 주세요.`,
    status: now,
  });

/** 409 PAYSLIP_STALE — 읽은 뒤 그사이 누가 고쳤다(updatedAt 이 다르다). */
/** 발송이 진행 중이라(메일을 보내는 중) 확정 취소를 받지 않는다 — 취소된 금액이 메일 첨부 PDF 로 나가지 않게(WHALEERP-766) */
export const sendingConflict = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'PAYSLIP_SENDING',
    message:
      '이 급여명세서를 보내는 중입니다. 잠시 뒤 화면을 새로 고쳐 다시 해 주세요.',
  });

export const stale = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'PAYSLIP_STALE',
    message:
      '그사이 다른 관리자가 이 급여명세서를 고쳤습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  });

/** 4대보험 가입 계약에 3.3% — 임시저장 400 · 확정 422 의 같은 글자(PAY-03, WHALEERP-821) */
const WITHHOLDING_NOT_ALLOWED_MESSAGE =
  '4대보험에 가입한 근로계약이라 3.3% 원천징수를 적용할 수 없습니다. 소득세 · 지방소득세로 공제해 주세요.';

const unprocessable = (code: string, message: string, extra: object = {}) =>
  new UnprocessableEntityException({
    statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    error: 'Unprocessable Entity',
    code,
    message,
    ...extra,
  });
const badRequest = (code: string, message: string, extra: object = {}) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    error: 'Bad Request',
    code,
    message,
    ...extra,
  });
const NEGATIVE_DEDUCTION_TOTAL_MESSAGE = '공제액계는 0원보다 작을 수 없습니다.';
const conflict = (code: string, message: string, extra: object = {}) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code,
    message,
    ...extra,
  });

const utcDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
/** 다시 계산이 같은 달 장을 읽는 칸 — 장 하나를 다시 계산하는 입력(`recalculateSheet`)과 맞닿은 장 찾기(결정 기록 16) */
const RECALCULATE_SHEET_SELECT = {
  payslipId: true,
  staffMemberId: true,
  contractId: true,
  status: true,
  updatedAt: true,
  employmentType: true,
  periodStartDate: true,
  periodEndDate: true,
  isPremiumApplied: true,
  isWithholdingApplied: true,
} satisfies Prisma.PayslipSelect;
type RecalculateSheet = Omit<
  Prisma.PayslipGetPayload<{ select: typeof RECALCULATE_SHEET_SELECT }>,
  'status' | 'updatedAt'
>;
/**
 * 422 SPLIT_NEIGHBOR_NOT_EDITABLE — 다시 계산의 새 구간과 맞닿은 같은 형태 장이 확정 · 발송이라 늘릴 수 없다(WHALEERP-821 결정 기록 16)
 */
const neighborNotEditable = (s: {
  employmentType: EmploymentType;
  periodStartDate: Date;
  periodEndDate: Date;
}) =>
  unprocessable(
    'SPLIT_NEIGHBOR_NOT_EDITABLE',
    `같은 달 ${EMPLOYMENT_LABEL[s.employmentType]} 명세서(${rangeText(s.periodStartDate, s.periodEndDate)})가 확정 · 발송되어 있어 기간을 맞출 수 없습니다. 그 명세서를 확정 취소한 뒤 다시 계산해 주세요.`,
  );

const LINE_SELECT = {
  payslipItemId: true,
  itemCategory: true,
  payslipItemMasterId: true,
  itemName: true,
  calculatedAmount: true,
  adjustedAmount: true,
  isEntered: true,
  workMinutes: true,
  calculationText: true,
  bonusTypeCode: true,
  payslipItemMaster: {
    select: {
      payslipItemMasterId: true,
      itemCode: true,
      isSystemCalculated: true,
    },
  },
} satisfies Prisma.PayslipItemSelect;

interface Line {
  payslipItemId: number;
  payslipItemMasterId: number;
  itemCategory: PayslipItemCategory;
  itemName: string;
  calculatedAmount: number | null;
  adjustedAmount: number | null;
  isEntered: boolean;
  workMinutes: number | null;
  calculationText: string | null;
  bonusTypeCode: string | null;
  payslipItemMaster: { itemCode: string; isSystemCalculated: boolean };
}

/** BP 공통코드 그룹 — 상여 종류(WHALEERP-795) */
const BONUS_TYPE_GROUP = 'BONUS_TYPE';

/** 상여 줄인가(종류 있는 줄 · 종류 없는 옛 줄 모두) */
const isBonus = (l: Line) => l.payslipItemMaster.itemCode === BONUS_ITEM_CODE;

/** 임시저장의 줄 키 — (급여 항목, 상여 종류 코드). 상여가 아닌 줄 · 옛 상여 줄은 종류 코드가 없다(WHALEERP-796) */
const lineKey = (payslipItemMasterId: number, bonusTypeCode: string | null) =>
  `${payslipItemMasterId}:${bonusTypeCode ?? ''}`;

/**
 * 지급 총액 · 공제 총액 · 실지급액. 숨은 줄(3.3% 로 빠진 세금 · 가입하지 않은 4대보험)은 세지 않고 미입력은 0 으로 센다(확정은
 * 금액 미입력(공제 · 종류 있는 상여 줄)을 따로 막는다). 공제 총액이 0원보다 작으면(정산 환급이 공제를 넘음) 400 NEGATIVE_DEDUCTION_TOTAL —
 * 임시저장 · 다시 계산 · 합계로 나눠 넣기가 함께 쓴다(WHALEERP-826). `negativeError` 를 주면 그 400 을 낸다 — 다시 계산은 어느 장
 * 때문인지 알린다(S-LXEEFW 예외, 2026-12-22 재영).
 */
function totalsOf(
  lines: Line[],
  withholding: boolean,
  insurance: PayslipInsurance,
  negativeError: () => BadRequestException = () =>
    badRequest('NEGATIVE_DEDUCTION_TOTAL', NEGATIVE_DEDUCTION_TOTAL_MESSAGE),
) {
  let gross = 0;
  let deduction = 0;
  for (const l of lines) {
    if (!isShown(l, withholding, insurance)) continue;
    const amount = amountOf(l) ?? 0;
    if (l.itemCategory === 'EARNING') gross += amount;
    else deduction += amount;
  }
  if (gross > MAX_INT || deduction > MAX_INT || gross - deduction < -MAX_INT)
    throw new BadRequestException('금액 합계가 너무 큽니다.');
  // 정산 환급(음수)이 공제를 넘으면 받지 않는다 — 실지급액 음수는 전과 같이 막지 않는다(WHALEERP-826, 2026-12-21 사용자 결정)
  if (deduction < 0) throw negativeError();
  return {
    grossPayAmount: gross,
    totalDeductionAmount: deduction,
    netPayAmount: gross - deduction,
  };
}

/** 「출퇴근으로 다시 계산」이 지금 데이터로 모두 새로 판정하는 검토 대기 사유. 금액 미입력은 저장하지 않고 확정이 막는다(목록의 검토 대기는 공제 칸 · 종류 있는 상여 줄로 판정한다) */
const RECALCULATED_REASONS = [
  ...ATTENDANCE_REVIEW_REASONS,
  'CONTRACT_CHANGED',
] as const;

/** 처리 이력에 쓰는 검토 대기 사유 이름(db enum 이름과 같다) */
const REASON_LABEL: Record<string, string> = {
  MISSING_ATTENDANCE: '출퇴근 누락',
  CONTRACT_CHANGED: '기간 중 계약 변경',
  AFTER_CONTRACT_END: '계약 만료 후 기록',
  ATTENDANCE_NEEDS_REVIEW: '확인 필요 기록 포함',
};

/** 시스템 계산 줄이면 그 항목 코드 */
const calculatedCodeOf = (l: Line): CalculatedItemCode | null =>
  (CALCULATED_ITEM_CODES as readonly string[]).includes(
    l.payslipItemMaster.itemCode,
  )
    ? (l.payslipItemMaster.itemCode as CalculatedItemCode)
    : null;

const won = (amount: number | null) =>
  amount === null ? '미입력' : `${amount.toLocaleString('ko-KR')}원`;

/**
 * 급여명세서 임시저장 · 확정 · 확정 취소 · 지난 명세서 불러오기 · 추가 공제 항목 (WHALEERP-228 · 230). 공제는 요율이 해마다
 * 바뀌어 시스템이 계산하지 않고 관리자가 넣는다 — 3.3% 원천징수도 관리자가 넣는다(비과세를 포함한 지급 총액에 매긴다는
 * 기준은 화면이 알린다). 관리 범위 · 가림은 상세와 같다(없음 · 범위 밖 · 가림은 모두 같은 404).
 *
 * 저장은 상태를 바꾸지 않는다 — 작성 중은 작성 중, 검토 중은 검토 중이다. 동시 저장은 상세의 `updatedAt` 을 조건으로 건
 * UPDATE 로 막는다(게시물 · 문의와 같은 방식) — 그 UPDATE 가 명세서 행을 잠가, 같은 트랜잭션의 나머지 쓰기는 줄을 선다.
 */
@Injectable()
export class PayslipEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
    private readonly detail: PayslipListService,
    private readonly codes: CodesService,
  ) {}

  /** 지금 식대 · 자가운전보조금 비과세 상한 — 작성 · 검토 화면이 입력 상한으로 쓴다(WHALEERP-817) */
  taxFreeLimits(): Promise<TaxFreeLimits> {
    return readTaxFreeLimits(this.prisma);
  }

  /** 「항목 추가」로 붙일 수 있는 추가 공제. */
  async additionalItems(): Promise<PayslipAdditionalItemsResponseDto> {
    const items = await this.prisma.payslipItemMaster.findMany({
      where: { isActive: true, category: 'ADDITIONAL' },
      orderBy: [{ sortOrder: 'asc' }, { payslipItemMasterId: 'asc' }],
      select: { payslipItemMasterId: true, itemCode: true, name: true },
    });
    return { items };
  }

  /**
   * 「상여 추가」로 붙일 수 있는 상여 종류(WHALEERP-796) — 명세서 점포 BP 의 사용 중인 BONUS_TYPE 상세 코드, 표시 순서. 탭 BP 가
   * 아니라 명세서의 BP 다 — 임시저장의 붙이기 검증과 같은 함수(`bonusTypesOf`)를 쓴다. 범위 · 가림 404 는 다른 수정 경로와 같고, 명세서
   * 상태와 관계없이 준다. 새 초안엔 상여 줄이 없어 붙일 때 쓸 상여 급여 항목 id 를 함께 준다. 상여 급여 항목(BONUS)이 사용 중지면
   * 추가 공제처럼 붙일 수 없으니 종류는 빈 목록이다(항목 id 는 그대로 싣는다)
   */
  async bonusTypes(
    adminAccountId: number,
    payslipId: number,
    bp?: TargetBpContext,
  ): Promise<PayslipBonusTypesResponseDto> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    const [bonus, items] = await Promise.all([
      this.bonusMaster(),
      this.bonusTypesOf(current.storeId),
    ]);
    return {
      payslipItemMasterId: bonus.payslipItemMasterId,
      items: bonus.isActive ? items : [],
    };
  }

  /**
   * 같은 직원(레코드)의 지난 명세서 — 같은 고용 형태이고 그 장의 달 1일보다 앞선 것 중 가장 늦은 것의 공제와 관리자가 넣는 지급 값.
   * 같은 달 다른 장 · 다른 형태 명세서의 공제를 끌어오지 않는다(PAY-25 · S-DOVWAR 기본안).
   */
  async previousValues(
    adminAccountId: number,
    payslipId: number,
    bp?: TargetBpContext,
  ): Promise<PayslipPreviousResponseDto> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    const previous = await this.prisma.payslip.findFirst({
      where: {
        staffMemberId: current.staffMemberId,
        employmentType: current.employmentType,
        periodStartDate: {
          lt: monthRange(dateOnly(current.periodStartDate).slice(0, 7)).gte,
        },
      },
      orderBy: [{ periodStartDate: 'desc' }, { payslipId: 'desc' }],
      select: {
        payslipId: true,
        periodStartDate: true,
        periodEndDate: true,
        payslipItems: { orderBy: ITEM_ORDER, select: LINE_SELECT },
      },
    });
    if (!previous) return { previous: null };
    return {
      previous: {
        payslipId: previous.payslipId,
        periodStartDate: dateOnly(previous.periodStartDate),
        periodEndDate: dateOnly(previous.periodEndDate),
        items: previous.payslipItems
          .filter(
            (l) =>
              l.isEntered &&
              !(
                l.itemCategory === 'EARNING' &&
                l.payslipItemMaster.isSystemCalculated
              ),
          )
          .map((l) => ({
            payslipItemMasterId: l.payslipItemMasterId,
            itemCode: l.payslipItemMaster.itemCode,
            itemName: l.itemName,
            itemCategory: l.itemCategory,
            amount: amountOf(l) ?? 0,
            bonusTypeCode: l.bonusTypeCode,
          })),
      },
    };
  }

  /**
   * 임시저장. 작성 중 · 검토 중만(아니면 409). 지급 · 기본 공제 · 원천징수 줄은 실은 것만 고치고, 추가 공제는 실은 것이 곧
   * 붙은 목록이다. 시스템 계산 항목(기본급 · 주휴 · 연장)은 고친 값을 adjustedAmount 에 두고, 계산값과 같거나 null 이면
   * 계산값으로 돌린다. 합계를 다시 셈하고, 바꾼 것이 있으면 처리 이력(수정)에 한 줄 남긴다.
   *
   * 가산 적용을 바꾸면 연장근로수당만 그 값으로 다시 계산한다(PAY-05, WHALEERP-227, 목업 payrolls-detail) — 끄면 가산 없이 1배로
   * 계산한다(2026-10-26 재영). 저장된 주 줄이 있는 명세서는 출퇴근을 읽지 않고 저장된 일자별 근무 내역의 연장 금액만 새 배율로 다시
   * 셈해 바뀐 칸만 고치고, 연장근로수당 계산값 · 시간 · 식을 그 표의 연장 합으로 둔다(repriceOvertime, WHALEERP-794 리뷰 ⑦) — 표 ·
   * 기본급 · 주휴수당은 그대로라 그사이 출퇴근이 바뀌어도 표 합 = 지급 항목이고, 출퇴근 반영은 「출퇴근으로 다시 계산」 하나다. 저장된
   * 주 줄이 없는 명세서는 새로 계산하고(표도 새로 쓴다), 그중 새 계산에 내역이 있는 옛 파트타이머 명세서는 기본급 · 주휴수당까지 세 줄
   * 모두 새 계산값으로 둔다(2026-12-10 사용자 결정). 화면이 보낸 값이 바꾸기 전 계산값과 같으면(고친 값이 없던 줄) 관리자가 고치지
   * 않은 것으로 보고 새 계산값을 따르고, 다르면 고친 값으로 남긴다. 앞서 고쳐 둔 값(adjustedAmount)은 그대로 돌려보내도 지키고
   * 계산값 칸만 새로 둔다(PR #159 리뷰).
   *
   * 시간 · 계산식(WHALEERP-755, 2026-11-20 김지영) — 계산 항목을 계산값과 다른 금액으로 고치면 시간은 계산 때 값 그대로 두고 식을
   * 「직접 입력」(연장근로수당은 「8.0시간 · 직접 입력」)으로 바꾼다. 계산값으로 되돌리면 식을 다시 만든다. 야간 · 휴일근로수당은 받은
   * 시간(분)과 식 「2.0시간」을 남기고, 금액이 0보다 큰데 시간이 없으면 400 이다. 작성 중 · 검토 중만 고치므로 발송한 식은 바뀌지 않는다.
   *
   * 상여(WHALEERP-796, PAY-21) — 줄은 (급여 항목, 상여 종류 코드)로 가르고, 상여 줄도 추가 공제처럼 실은 것이 곧 붙은 목록이다.
   * 이미 붙은 줄(종류 있는 줄 · 옛 「상여」 줄)은 금액만 고치고(종류가 그사이 사용 중지 · 이름 변경돼도 허용, 이름은 그대로), 안 보낸
   * 줄은 지운다. 없는 종류 코드는 명세서 BP 의 사용 중인 상여 종류일 때만 지금 코드명으로 붙인다. 종류 없는 줄은 새로 붙이지 못한다.
   */
  async save(
    adminAccountId: number,
    payslipId: number,
    dto: SavePayslipDto,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    if (!EDITABLE.includes(current.status))
      throw statusConflict(current.status);
    if (dto.isWithholdingApplied && current.employmentType !== 'PART_TIME')
      throw new BadRequestException(
        '3.3% 원천징수는 파트타이머 명세서에만 적용할 수 있습니다.',
      );
    // 4대보험 가입 계약은 3.3% 불가(PAY-03) — 지금 값이 이미 켜진 옛 명세서도 켠 채로는 저장하지 않는다(끄는 저장만 받는다)
    if (
      dto.isWithholdingApplied &&
      isInsured(await payslipInsurance(this.prisma, current))
    )
      throw badRequest(
        'WITHHOLDING_NOT_ALLOWED',
        WITHHOLDING_NOT_ALLOWED_MESSAGE,
      );
    // 키는 (급여 항목, 상여 종류 코드) — lineKey
    const wanted = new Map<
      string,
      {
        payslipItemMasterId: number;
        bonusTypeCode: string | null;
        amount: number | null;
      }
    >();
    // undefined 는 키가 없는 요청(근무시간 칸이 없는 옛 관리자 화면) — JSON 에 undefined 가 없어 null(비움)과 갈린다
    const wantedMinutes = new Map<string, number | null | undefined>();
    for (const item of dto.items) {
      const bonusTypeCode = item.bonusTypeCode ?? null;
      const key = lineKey(item.payslipItemMasterId, bonusTypeCode);
      if (wanted.has(key))
        throw new BadRequestException('같은 항목을 두 번 보냈습니다.');
      wanted.set(key, {
        payslipItemMasterId: item.payslipItemMasterId,
        bonusTypeCode,
        // JSON -0 은 음수 검사를 지나므로 0 으로 — 처리 이력이 「-0원」이 되지 않게(WHALEERP-826)
        amount: item.amount === 0 ? 0 : item.amount,
      });
      wantedMinutes.set(key, item.workMinutes);
    }
    // 음수는 정산 추가 공제 7개만(WHALEERP-826) — DTO 는 항목을 모르니 급여 항목으로 가린다. 없는 항목은 아래에서 따로 400 이다
    const negativeIds = dto.items
      .filter((i) => i.amount !== null && i.amount < 0)
      .map((i) => i.payslipItemMasterId);
    if (negativeIds.length > 0) {
      const masters = await this.prisma.payslipItemMaster.findMany({
        where: { payslipItemMasterId: { in: negativeIds } },
        select: { itemCode: true },
      });
      if (masters.some((m) => !REFUNDABLE_ITEM_CODES.has(m.itemCode)))
        throw badRequest(
          'NEGATIVE_AMOUNT_NOT_ALLOWED',
          '정산 항목만 마이너스 금액을 넣을 수 있습니다.',
        );
    }

    await this.prisma.$transaction(async (tx) => {
      await this.claim(tx, payslipId, current.status, dto.updatedAt, {
        isPremiumApplied: dto.isPremiumApplied,
        isWithholdingApplied: dto.isWithholdingApplied,
      });
      const lines = await this.lines(tx, payslipId);
      const changes: string[] = [];
      const payslipBasis = async () => ({
        ...current,
        contractIds: await this.contractIdsOf(tx, current),
        isPremiumApplied: dto.isPremiumApplied,
      });
      const calculate = async () => calculatePayslip(tx, await payslipBasis());
      // 새 계산 — 옛 명세서의 가산 변경과 아래 되돌리기(식만 다시 만든다)에서만 셈한다
      let pay: PayResult | null = null;
      // 가산을 바꾼 저장이 다시 셈한 계산값 · 시간 · 식 — 줄 루프에서 다시 셈한 줄(recalculated)만 읽는다
      let freshAmounts: Partial<
        Record<CalculatedItemCode, number | null>
      > | null = null;
      let freshBasis: Partial<Record<CalculatedItemCode, PayBasis>> | null =
        null;
      // 저장된 주 줄이 없는 옛 명세서(이 기능 전에 만든 작성 중 · 검토 중)인가. 새 계산에 내역이 없으면(정직원 · 섞임 · 시급 없음)
      // 옛 명세서로 보지 않는다(WHALEERP-794 리뷰 ③ A, 2026-12-10 사용자 결정)
      let legacy = false;
      if (dto.isPremiumApplied !== current.isPremiumApplied) {
        // 표를 먼저 읽는다(지우기 전에)
        const workDays = await tx.payslipWorkDay.findMany({
          where: { payslipId },
          select: {
            payslipWorkDayId: true,
            workDate: true,
            overtimeMinutes: true,
            hourlyWage: true,
            baseAmount: true,
            overtimeAmount: true,
            amount: true,
          },
        });
        const workWeeks = await tx.payslipWorkWeek.findMany({
          where: { payslipId },
          select: {
            payslipWorkWeekId: true,
            priorMonthOvertimeMinutes: true,
            priorMonthOvertimeHourlyWage: true,
            priorMonthOvertimeAmount: true,
          },
        });
        if (workWeeks.length > 0) {
          // 주 줄 있는 명세서 — 출퇴근을 읽지 않고 저장된 표의 연장 금액만 새 배율로 다시 셈해 바뀐 칸만 고친다(계산 규칙 9, 리뷰 ⑦).
          // 표 · 기본급 · 주휴수당은 그대로라 그사이 출퇴근이 바뀌었어도 표 합 = 지급 항목이다(출퇴근 반영은 「다시 계산」 하나)
          const overtimeMinutes =
            workDays.reduce((s, d) => s + d.overtimeMinutes, 0) +
            workWeeks.reduce((s, w) => s + w.priorMonthOvertimeMinutes, 0);
          // 식의 0 분 구간 시급(기간 끝 계약 시급, calculatePay 와 같다) — 연장 분이 모두 0 일 때만 쓰여 그때만 계약을 읽는다.
          // 초안 뒤 계약이 지워졌거나 시급이 비었으면 null — 식 없이 시간만 남기고 저장은 그대로 한다(PR #357 리뷰)
          let fallbackWage: number | null = null;
          if (overtimeMinutes === 0) {
            const input = await payInputOf(tx, await payslipBasis());
            fallbackWage =
              contractOn(input.contracts, input.periodEnd)?.hourlyWage ?? null;
          }
          const repriced = repriceOvertime(
            {
              days: workDays.map((d) => ({
                id: d.payslipWorkDayId,
                workDate: dateOnly(d.workDate),
                overtimeMinutes: d.overtimeMinutes,
                hourlyWage: d.hourlyWage,
                baseAmount: d.baseAmount,
              })),
              weeks: workWeeks.map((w) => ({
                id: w.payslipWorkWeekId,
                priorMonthOvertimeMinutes: w.priorMonthOvertimeMinutes,
                priorMonthOvertimeHourlyWage: w.priorMonthOvertimeHourlyWage,
              })),
            },
            { isPremiumApplied: dto.isPremiumApplied, fallbackWage },
          );
          for (const d of repriced.days) {
            const before = workDays.find((x) => x.payslipWorkDayId === d.id)!;
            if (
              before.overtimeAmount !== d.overtimeAmount ||
              before.amount !== d.amount
            )
              await tx.payslipWorkDay.update({
                where: { payslipWorkDayId: d.id },
                data: { overtimeAmount: d.overtimeAmount, amount: d.amount },
              });
          }
          for (const w of repriced.weeks) {
            const before = workWeeks.find((x) => x.payslipWorkWeekId === w.id)!;
            if (before.priorMonthOvertimeAmount !== w.priorMonthOvertimeAmount)
              await tx.payslipWorkWeek.update({
                where: { payslipWorkWeekId: w.id },
                data: { priorMonthOvertimeAmount: w.priorMonthOvertimeAmount },
              });
          }
          freshAmounts = { OVERTIME_PAY: repriced.overtimePay };
          freshBasis = { OVERTIME_PAY: repriced.basis };
        } else {
          // 주 줄 없는 명세서 — 새 계산으로 계산값을 채우고 일자별 근무 내역을 새로 쓴다(WHALEERP-794, S-DOVWAR · 리뷰 ③ A)
          pay = await calculate();
          freshAmounts = amountsOf(pay);
          freshBasis = basisOf(pay);
          legacy = pay.breakdown !== null;
          await replaceWorkBreakdown(tx, payslipId, pay.breakdown);
        }
      }
      if (dto.isPremiumApplied !== current.isPremiumApplied)
        changes.push(`가산 적용 ${dto.isPremiumApplied ? '켬' : '해제'}`);
      if (legacy) changes.push('옛 명세서라 기본급 · 주휴수당도 새로 계산');
      if (dto.isWithholdingApplied !== current.isWithholdingApplied)
        changes.push(
          `3.3% 원천징수 ${dto.isWithholdingApplied ? '적용' : '해제'}`,
        );

      const kept: Line[] = [];
      const removed: Line[] = [];
      // 고친 식대 · 자가운전보조금 — 비과세 상한(WHALEERP-817)과 견준다
      const taxFree: TaxFreeAmounts = {};
      for (const l of lines) {
        const key = lineKey(l.payslipItemMasterId, l.bonusTypeCode);
        const code = calculatedCodeOf(l);
        // 가산이 바꾸는 것은 주 줄 있는 명세서는 연장근로수당만(저장된 표의 연장 합), 없는 옛 명세서는 세 줄 모두(PAY-05, 2026-12-10
        // 사용자 결정) — 옛 기본급(앞 달 날 연장 1배를 뺀 값)에 새 방식 연장(가산분만)을 섞으면 그만큼 덜 준다. 주 줄 있는 명세서의
        // 기본급 · 주휴수당은 그대로 둔다(고친 값도, 그사이 바뀐 출퇴근도 「다시 계산」의 일)
        const recalculated =
          freshAmounts !== null &&
          (code === 'OVERTIME_PAY' || (legacy && code !== null));
        if (!wanted.has(key) && !recalculated) {
          // 추가 공제 · 상여 줄은 실은 것이 곧 붙은 목록이다
          (l.itemCategory === 'ADDITIONAL' || isBonus(l) ? removed : kept).push(
            l,
          );
          continue;
        }
        let amount = wanted.has(key)
          ? wanted.get(key)!.amount
          : l.adjustedAmount;
        // 고친 값만 본다 — 근로계약에서 옮겨 온 기존 초과 값을 그대로 돌려보내면 다른 칸 저장을 막지 않는다(2026-12-09 김민식)
        const taxFreeField = taxFreeFieldOf(l.payslipItemMaster.itemCode);
        if (
          taxFreeField &&
          wanted.has(key) &&
          amount !== null &&
          amount !== amountOf(l)
        )
          taxFree[taxFreeField] = amount;
        wanted.delete(key);
        let base = l;
        if (recalculated) {
          // 바꾸기 전과 같은 계산값은 고치지 않은 것 — 새 계산값을 따른다. 관리자가 고친 값(adjustedAmount)은 가산을 바꿔도 지키고 새
          // 계산값은 계산값 칸에만 둔다 — 덮으면 넣은 연장근로수당이 알림 없이 바뀌거나(새 계산값이 null 이면) 미입력이 된다(PR #159 리뷰)
          if (amount === amountOf(l) && l.adjustedAmount === null)
            amount = null;
          base = { ...l, calculatedAmount: freshAmounts![code] ?? null };
        }
        const value = this.nextValue(base, amount);
        // 시간 · 계산식(WHALEERP-755). undefined 면 그대로 둔다
        let basis: PayBasis | undefined;
        if (code !== null && base.calculatedAmount !== null) {
          // 고친 금액이 그대로면(앞서 고쳐 둔 값을 돌려보냄) 식도 그대로 둔다
          if (value.adjustedAmount !== null) {
            if (recalculated || value.adjustedAmount !== l.adjustedAmount)
              basis = enteredBasis(
                code,
                recalculated ? freshBasis![code]!.minutes : l.workMinutes,
              );
          } else if (recalculated) basis = freshBasis![code];
          else if (l.adjustedAmount !== null) {
            // 고친 값을 계산값으로 되돌렸다 — 고칠 때 식을 「직접 입력」으로 덮어 남은 식이 없어 지금 데이터로 다시 만든다. 그사이 출퇴근이
            // 바뀌어 다시 셈한 금액이 계산값과 다르면 맞는 식이 없어 비우고 시간만 「8.0시간」으로 남긴다 — 식을 비울 때의 계산과 같은
            // 규칙(withHours), 시간 수는 법정 기재사항이라(PR #317 재검사)
            pay ??= await calculate();
            basis =
              amountsOf(pay)[code] === base.calculatedAmount
                ? basisOf(pay)[code]
                : withHours(l.workMinutes, null);
          }
        } else if (recalculated) basis = freshBasis![code];
        else if (
          (ENTERED_HOURS_ITEM_CODES as readonly string[]).includes(
            l.payslipItemMaster.itemCode,
          ) &&
          // 키가 없으면(옛 관리자 화면 — api 를 먼저 배포한다) 저장된 시간을 그대로 두고 아래 검사도 건너뛴다. 아니면 공제만 고쳐도
          // 야간 · 휴일 금액이 있는 명세서가 400 이 된다(최종 게이트). 시간이 빈 채로 남으면 확정이 막는다
          wantedMinutes.get(key) !== undefined
        ) {
          // 야간 · 휴일근로수당 — 관리자가 넣은 시간, 식은 시간만(시급 · 배율은 관리자가 금액에 넣는다)
          const minutes = wantedMinutes.get(key)!;
          // 0 시간도 없는 것으로 본다 — 금액이 있는데 「0.0시간」은 시간 수를 적지 않은 것과 같다(재영 리뷰)
          if (amount !== null && amount > 0 && !minutes)
            throw new BadRequestException(
              '야간 · 휴일근로수당은 근무시간을 함께 입력해 주세요.',
            );
          // 30분 단위는 이 두 줄만 — DTO 에 두면 다른 줄에 실린 시간까지 막는다(PR #317 리뷰)
          if (minutes !== null && minutes % 30 !== 0)
            throw new BadRequestException(
              '야간 · 휴일근로수당 근무시간은 30분 단위로 입력해 주세요.',
            );
          basis = {
            minutes,
            text: minutes === null ? null : hoursText(minutes),
          };
        }
        const next = {
          ...(recalculated && { calculatedAmount: base.calculatedAmount }),
          ...value,
          ...(basis && {
            workMinutes: basis.minutes,
            calculationText: basis.text,
          }),
        };
        if (
          base.calculatedAmount !== l.calculatedAmount ||
          next.adjustedAmount !== l.adjustedAmount ||
          next.isEntered !== l.isEntered ||
          (basis &&
            (basis.minutes !== l.workMinutes ||
              basis.text !== l.calculationText))
        ) {
          await tx.payslipItem.update({
            where: { payslipItemId: l.payslipItemId },
            data: next,
          });
          const after = { ...l, ...next };
          if (amountOf(l) !== amountOf(after))
            changes.push(
              `${l.itemName} ${won(amountOf(l))} → ${won(amountOf(after))}`,
            );
          kept.push(after);
        } else kept.push(l);
      }

      if (needsTaxFreeLimitCheck(taxFree))
        checkTaxFreeLimits(taxFree, await readTaxFreeLimits(tx));

      // 남은 것은 새로 붙일 상여 종류(종류 코드가 있는 것)와 추가 공제(없는 것)여야 한다
      const rest = [...wanted.values()];
      const bonusWanted = rest.filter((w) => w.bonusTypeCode !== null);
      const additionalWanted = rest.filter((w) => w.bonusTypeCode === null);
      if (bonusWanted.length > 0) {
        const bonus = await this.bonusMaster(tx);
        if (
          bonusWanted.some(
            (w) => w.payslipItemMasterId !== bonus.payslipItemMasterId,
          )
        )
          throw new BadRequestException(
            '상여가 아닌 항목에는 상여 종류를 넣을 수 없습니다.',
          );
        // 사용 중지된 상여 항목은 새로 붙이지 않는다 — 이미 붙은 줄의 금액 수정 · 빼기는 위에서 처리했다
        if (!bonus.isActive)
          throw new BadRequestException(
            '붙일 수 없는 상여 종류가 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
          );
        const names = new Map(
          (await this.bonusTypesOf(current.storeId, tx)).map((t) => [
            t.bonusTypeCode,
            t.name,
          ]),
        );
        if (bonusWanted.some((w) => !names.has(w.bonusTypeCode!)))
          throw new BadRequestException(
            '붙일 수 없는 상여 종류가 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
          );
        for (const w of bonusWanted) {
          const data = {
            payslipId,
            payslipItemMasterId: bonus.payslipItemMasterId,
            itemCategory: 'EARNING' as const,
            itemName: names.get(w.bonusTypeCode!)!,
            isTaxFree: bonus.isTaxFree,
            calculatedAmount: null,
            adjustedAmount: w.amount,
            isEntered: w.amount !== null,
            bonusTypeCode: w.bonusTypeCode,
          };
          await tx.payslipItem.create({ data });
          changes.push(`상여 추가 ${data.itemName}`);
          kept.push({
            ...data,
            workMinutes: null,
            calculationText: null,
            payslipItemId: 0,
            payslipItemMaster: {
              itemCode: BONUS_ITEM_CODE,
              isSystemCalculated: false,
            },
          });
        }
      }
      if (additionalWanted.length > 0) {
        const masters = await tx.payslipItemMaster.findMany({
          where: {
            payslipItemMasterId: {
              in: additionalWanted.map((w) => w.payslipItemMasterId),
            },
            isActive: true,
            category: 'ADDITIONAL',
          },
          select: {
            payslipItemMasterId: true,
            itemCode: true,
            isSystemCalculated: true,
            name: true,
            category: true,
            isTaxFree: true,
          },
        });
        if (masters.length !== additionalWanted.length)
          throw new BadRequestException(
            '붙일 수 없는 급여 항목이 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
          );
        for (const m of masters) {
          const amount = wanted.get(
            lineKey(m.payslipItemMasterId, null),
          )!.amount;
          const data = {
            payslipId,
            payslipItemMasterId: m.payslipItemMasterId,
            itemCategory: m.category,
            itemName: m.name,
            isTaxFree: m.isTaxFree,
            calculatedAmount: null,
            adjustedAmount: amount,
            isEntered: amount !== null,
          };
          await tx.payslipItem.create({ data });
          changes.push(`항목 추가 ${m.name}`);
          kept.push({
            ...data,
            workMinutes: null,
            calculationText: null,
            bonusTypeCode: null,
            payslipItemId: 0,
            payslipItemMaster: m,
          });
        }
      }
      if (removed.length > 0) {
        await tx.payslipItem.deleteMany({
          where: { payslipItemId: { in: removed.map((l) => l.payslipItemId) } },
        });
        for (const l of removed)
          changes.push(`${isBonus(l) ? '상여' : '항목'} 삭제 ${l.itemName}`);
      }

      await tx.payslip.update({
        where: { payslipId },
        data: totalsOf(
          kept,
          dto.isWithholdingApplied,
          await payslipInsurance(tx, current),
        ),
      });
      if (changes.length > 0)
        await tx.payslipLog.create({
          data: {
            payslipId,
            logType: 'EDIT',
            fromStatus: null,
            toStatus: null,
            summary: changes.join(' · '),
            changedBy: adminAccountId,
          },
        });
    });
    return this.detail.findOne(adminAccountId, payslipId, bp);
  }

  /**
   * 출퇴근으로 다시 계산(WHALEERP-227, 데모 「출퇴근으로 다시 계산」). 작성 중 · 검토 중만(아니면 409). 기본급 · 주휴수당 ·
   * 연장근로수당을 지금 출퇴근 기록과 명세서의 가산 값으로 다시 계산하고(시간 · 계산식도, WHALEERP-755), 관리자가 고친 값은 버린다(계산값으로 돌린다). 합계를 다시
   * 셈하고 바뀐 것을 처리 이력(수정)에 남긴다 — 바뀐 것이 없어도 「출퇴근으로 다시 계산」 한 줄은 남는다.
   * 검토 대기 사유(출퇴근 누락 · 기간 중 계약 변경 · 계약 만료 후 기록 · 확인 필요 기록 포함, WHALEERP-229)도 지금 데이터로 모두
   * 새로 판정한다 — 앞서 「확인」한 표시는 지우고 다시 붙인다(2026-10-26 재영). 보정한 뒤 다시
   * 계산하면 경고가 풀린다.
   * 식대 · 자가운전보조금 · 육아수당은 미입력인 칸만 참조 계약 금액으로 채운다(PAY-24) — 참조 계약은 명세서에 저장된 계약이고,
   * 넣은 칸(계약에서 왔든 관리자가 넣었든, 0 포함)은 덮지 않는다. 다시 계산 뒤 그 달에 같은 고용 형태 장이 둘 이상이면(상태 무관 —
   * 확정 · 발송 장도 센다) 그 형태 장(이 장 · 늘린 이웃 장 · 새 초안)의 미입력 칸은 roundDiv(월 금액 × 장 기간 안 재직 역일, 그 달
   * 역일)로 일할해 채운다(PAY-24, 결정 기록 17). 다른 장에 이미 들어 있는 금액은 덮지 않으므로 그로 남는 중복은 관리자가 고친다.
   *
   * 고용 형태가 섞인 장이면 나눈다(PAY-25, WHALEERP-821) — 그 장 기간 안에서 구간 나누기를 돌려 구간이 둘 이상이면, 이 장은 참조 계약이
   * 든 구간으로 기간 · 출퇴근 참조 기간을 줄여 관리자가 넣은 값을 지닌 채 다시 계산하고(참조 계약 · 고용 형태는 그 구간과 다를 때만
   * 맞춤, 결정 기록 8 · 10), 나머지 구간은 새 초안(작성 중, 초안 생성과 같은 규칙)으로 같은 트랜잭션에서 만든다. 이력은 이 장 「명세서
   * 나눔 · 12/1 ~ 12/31 → 12/7 ~ 12/31 · 출퇴근으로 다시 계산 · …」, 새 장 「초안 생성 · 명세서 나눔(12월 · 정직원(12/7 ~ 12/31)에서)」.
   * 다른 장의 기간은 건드리지 않는다 — 예외는 나머지 구간이 같은 달 · 같은 형태 장과 맞닿을 때다(결정 기록 16): 새 초안 대신 그 장(양쪽에
   * 있으면 앞 장)을 구간까지 늘려 같은 규칙으로 함께 다시 계산하고(관리자 입력 유지, 이력 그 장 「명세서 합침 · 12/15 ~ 12/31 → 12/10 ~
   * 12/31(12월 · 파트타이머(12/1 ~ 12/9)에서) · …」, 이 장 「명세서 나눔 · 12/1 ~ 12/14 → 12/1 ~ 12/9(12/10 ~ 12/14 → 12월 ·
   * 정직원(12/10 ~ 12/31)에 합침) · …」), 그 장이 확정 · 발송이면 422 SPLIT_NEIGHBOR_NOT_EDITABLE 로 아무것도 바꾸지 않는다. 새 초안을
   * 만들면 같은 달 같은 형태 장이 둘이 되어 장마다 넣는 계약 월 수당(PAY-24)이 두 번 들어간다.
   * 3.3% 값은 다시 계산이 바꾸지 않는다(가입 계약이면 확정이 막아 알린다, PAY-03).
   */
  async recalculate(
    adminAccountId: number,
    payslipId: number,
    dto: PayslipStatusChangeDto,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    if (!EDITABLE.includes(current.status))
      throw statusConflict(current.status);
    await this.prisma.$transaction(async (tx) => {
      // 같은 달 장을 payslipId 오름차순으로 먼저 잠근다 — 맞닿은 장을 늘릴 때(결정 기록 16) 합계로 나눠 넣기 · 발송과 같은 순서로 잡아
      // 두 요청이 거꾸로 잡다 교착되지 않게
      const month = monthRange(dateOnly(current.periodStartDate).slice(0, 7));
      await tx.$queryRaw`SELECT payslip_id FROM payslips WHERE staff_member_id = ${current.staffMemberId} AND period_start_date >= ${month.gte}::date AND period_start_date < ${month.lt}::date ORDER BY payslip_id FOR UPDATE`;
      await this.claim(tx, payslipId, current.status, dto.updatedAt, {
        updatedAt: new Date(),
      });
      // 나누기(PAY-25) — 이 장 기간 안에서 고용 형태가 바뀌면 이 장은 참조 계약이 든 구간으로 줄이고 나머지 구간은 아래에서 새 초안(같은
      // 달 · 같은 형태 장과 맞닿으면 그 장을 늘림, 결정 기록 16)
      const segments = await loadSegments(
        tx,
        current.staffMemberId,
        current.periodStartDate,
        current.periodEndDate,
        current.employmentType,
      );
      // 나눌 때 이 장 구간 — 참조 계약이 든 구간, 없으면 계약 목록에 참조 계약이 든 구간. 둘 다 못 찾으면(참조 계약이 더는 기간에 효력이
      // 없음) 같은 형태의 마지막 구간 · 마지막 구간(결정 기록 8)
      const own =
        segments.length > 1
          ? (segments.find((g) => g.contractId === current.contractId) ??
            segments.find((g) => g.contractIds.includes(current.contractId)) ??
            segments
              .filter((g) => g.employmentType === current.employmentType)
              .at(-1) ??
            segments.at(-1)!)
          : null;
      // 이 장 구간(나눴으면 own, 아니면 유일 구간)의 참조 계약 · 형태가 저장값과 다르면 그 구간 것으로 바꿔 이력에 남긴다(결정 기록 8 ·
      // 10) — 예: 파트 초안 뒤 1일자 정직원 재계약이면 구간은 정직원 하나
      const target = own ?? segments[0] ?? null;
      const others = own ? segments.filter((g) => g !== own) : [];
      // 나머지 구간 — 같은 달 · 같은 형태 장과 맞닿으면(그 장 끝 다음 날 = 구간 시작, 또는 구간 끝 다음 날 = 그 장 시작) 새 초안 대신 그
      // 장을 구간까지 늘려 함께 다시 계산한다(결정 기록 16). 양쪽에 있으면 앞 장(나눌 때는 한쪽만 맞닿는다). 그 장이 확정 · 발송이면 422 로
      // 모두 되돌린다
      const group = await tx.payslip.findMany({
        where: monthGroupWhere(current.staffMemberId, current.periodStartDate),
        orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
        select: RECALCULATE_SHEET_SELECT,
      });
      const periods = new Map(
        group.map((g) => [
          g.payslipId,
          {
            start: dateOnly(g.periodStartDate),
            end: dateOnly(g.periodEndDate),
          },
        ]),
      );
      const drafts: PayslipSegment[] = [];
      // 이웃 장에 합친 구간 — 이 장 이력에 어느 명세서로 갔는지 남긴다
      const merges: {
        segment: PayslipSegment;
        neighbor: (typeof group)[number];
      }[] = [];
      for (const segment of others) {
        const sameType = group.filter(
          (g) =>
            g.payslipId !== payslipId &&
            g.employmentType === segment.employmentType,
        );
        const neighbor =
          sameType.find(
            (g) => addDay(periods.get(g.payslipId)!.end, 1) === segment.start,
          ) ??
          sameType.find(
            (g) => addDay(segment.end, 1) === periods.get(g.payslipId)!.start,
          );
        if (!neighbor) {
          drafts.push(segment);
          continue;
        }
        if (!EDITABLE.includes(neighbor.status))
          throw neighborNotEditable(neighbor);
        merges.push({ segment, neighbor });
        const p = periods.get(neighbor.payslipId)!;
        periods.set(neighbor.payslipId, {
          start: segment.start < p.start ? segment.start : p.start,
          end: segment.end > p.end ? segment.end : p.end,
        });
      }
      const extended = group.filter((g) => {
        const p = periods.get(g.payslipId)!;
        return (
          p.start !== dateOnly(g.periodStartDate) ||
          p.end !== dateOnly(g.periodEndDate)
        );
      });
      // 같은 달 장들의 기간 · 형태(이 장을 줄이고 이웃 장을 늘리고 새 초안을 더한 뒤) — 나눈 장 사유 문구. 장이 하나면 null
      const ranges: SplitRange[] = [
        {
          start: own?.start ?? dateOnly(current.periodStartDate),
          end: own?.end ?? dateOnly(current.periodEndDate),
          employmentType: target?.employmentType ?? current.employmentType,
        },
        ...group
          .filter((g) => g.payslipId !== payslipId)
          .map((g) => ({
            ...periods.get(g.payslipId)!,
            employmentType: g.employmentType,
          })),
        ...drafts.map((g) => ({
          start: g.start,
          end: g.end,
          employmentType: g.employmentType,
        })),
      ];
      // 같은 형태 장 수(다시 계산 뒤 그 달 장, 상태 무관) — 둘 이상인 형태의 장은 세 수당 미입력 칸을 재직 역일로 일할해 채운다(PAY-24,
      // 결정 기록 17). 이 장 · 늘린 이웃 장 · 새 초안 모두
      const prorates = (employmentType: EmploymentType) =>
        ranges.filter((r) => r.employmentType === employmentType).length > 1;
      const split =
        ranges.length > 1
          ? ranges.sort((a, b) => a.start.localeCompare(b.start))
          : null;
      // 이 장 이력 — 이웃 장에 합친 구간은 「(12/10 ~ 12/14 → 12월 · 정직원(12/10 ~ 12/31)에 합침)」
      const mergedText = merges
        .map(({ segment, neighbor }) => {
          const p = periods.get(neighbor.payslipId)!;
          return `${rangeText(segment.start, segment.end)} → ${splitLabel(p.start, p.end, neighbor.employmentType)}에 합침`;
        })
        .join(', ');
      await this.recalculateSheet(
        tx,
        adminAccountId,
        { ...current, payslipId },
        own,
        target,
        split,
        prorates(target?.employmentType ?? current.employmentType),
        own
          ? `명세서 나눔 · ${rangeText(current.periodStartDate, current.periodEndDate)} → ${rangeText(own.start, own.end)}${mergedText ? `(${mergedText})` : ''}`
          : null,
      );
      // 늘린 이웃 장 이력은 어느 장에서 왔는지 — 새 초안 이력 「(…에서)」와 같은 꼴(own 이 있어야 이웃 장이 늘어난다)
      const from = own
        ? splitLabel(own.start, own.end, own.employmentType)
        : '';
      for (const neighbor of extended) {
        // 작성 중 · 검토 중일 때만 늘리고 updatedAt 을 올린다 — 편집 중 화면은 다음 저장에서 409 PAYSLIP_STALE. 상태 · updatedAt 은 위
        // 잠금 안에서 읽은 값이라 사실상 0건이 되지 않는다. 그래도 0건이면 원인은 updatedAt 불일치(동시 편집은 updatedAt 을 올려 막는다)라 409
        const { count } = await tx.payslip.updateMany({
          where: {
            payslipId: neighbor.payslipId,
            status: { in: [...EDITABLE] },
            updatedAt: sameMillisecond(neighbor.updatedAt.toISOString()),
          },
          data: { updatedAt: new Date() },
        });
        if (count === 0) throw stale();
        const period = periods.get(neighbor.payslipId)!;
        const merged = await loadSegments(
          tx,
          current.staffMemberId,
          utcDate(period.start),
          utcDate(period.end),
          neighbor.employmentType,
        );
        await this.recalculateSheet(
          tx,
          adminAccountId,
          neighbor,
          period,
          merged.length === 1 ? merged[0] : null,
          split,
          prorates(neighbor.employmentType),
          `명세서 합침 · ${rangeText(neighbor.periodStartDate, neighbor.periodEndDate)} → ${rangeText(period.start, period.end)}(${from}에서)`,
          true,
        );
      }
      if (own && others.length) {
        const masters = await loadDraftMasters(tx);
        for (const segment of drafts)
          await createDraftSheet(tx, adminAccountId, masters, {
            staffMemberId: current.staffMemberId,
            storeId: current.storeId,
            segment,
            allowances: await tx.contract.findUnique({
              where: { contractId: segment.contractId },
              select: CONTRACT_ALLOWANCE_SELECT,
            }),
            prorateAllowances: prorates(segment.employmentType),
            monthStart: month.gte,
            split,
            summary: `초안 생성 · 명세서 나눔(${from}에서)`,
          });
        // 이미 나눈 묶음에 장이 늘거나 기간이 바뀌었으면 다른 장 사유의 기간 목록도 새 기간으로
        if (split)
          await refreshSplitDetails(
            tx,
            current.staffMemberId,
            current.periodStartDate,
            payslipId,
            split,
          );
      }
    });
    return this.detail.findOne(adminAccountId, payslipId, bp);
  }

  /**
   * 장 하나를 지금 출퇴근 · 계약으로 다시 계산한다(「출퇴근으로 다시 계산」의 본문) — 이 장과, 나머지 구간을 받아 늘린 이웃 장(결정 기록
   * 16)이 같이 쓴다. `period` 가 있으면 기간 · 출퇴근 참조 기간을 그 구간으로 바꾸고, `target.contractIds` 에 참조 계약이 없거나 형태가
   * 다르면 `target` 의 참조 계약 · 형태로 맞춘다(결정 기록 8 · 10). `target` 이 null 이면 맞춤 없이 기간 계약 전부로 계산한다(섞인 이웃 장을
   * 늘릴 때). 기본급 · 주휴 · 연장은 계산값으로 돌리고, 세 수당은 미입력 칸만 참조 계약 금액으로 채우고(PAY-24 —
   * `prorateAllowances` 면 이 장 기간(`period` 가 있으면 바꾼 기간)의 재직 역일로 일할, 결정 기록 17),
   * 합계 · 검토 사유를 새로 하고 처리 이력(수정)에 `headline` · 「출퇴근으로 다시 계산」 · 바뀐 것을 남긴다.
   * `resetWithholding`(늘린 이웃 장)이면 3.3% 적용 중인 장의 원천징수 줄을 미입력으로 되돌린다 — 지급액이 바뀌었는데 옛 세액이 남아
   * 그대로 확정 · 발송되지 않게(2026-12-17 재영 머지 블로커). 관리자가 고쳐 둔 세액도 지운다(PAY-25 「넣은 값은 그대로」의 예외).
   * 미입력이면 확정이 422 DEDUCTION_MISSING 으로 막히고, 화면이 그 장을 열 때 새 지급액으로 셈해 채운다. 버튼을 누른 장은 화면이
   * 다시 계산 바로 뒤에 세액을 셈해 저장하므로 되돌리지 않는다
   */
  private async recalculateSheet(
    tx: Tx,
    adminAccountId: number,
    current: RecalculateSheet,
    period: { start: string; end: string } | null,
    target: PayslipSegment | null,
    split: SplitRange[] | null,
    prorateAllowances: boolean,
    headline: string | null,
    resetWithholding = false,
  ): Promise<void> {
    const { payslipId } = current;
    const moved =
      target &&
      (!target.contractIds.includes(current.contractId) ||
        target.employmentType !== current.employmentType)
        ? target
        : null;
    const typeChanged =
      !!moved && moved.employmentType !== current.employmentType;
    const typed = {
      ...current,
      ...(period && {
        periodStartDate: utcDate(period.start),
        periodEndDate: utcDate(period.end),
      }),
      ...(moved && {
        contractId: moved.contractId,
        employmentType: moved.employmentType,
      }),
    };
    // 형태가 바뀌면 원천징수 구성도 초안 규칙으로(결정 기록 10) — 정직원은 꺼짐 · 줄 없음, 파트타이머는 줄을 미입력으로 붙이고 3.3%
    // 시작값(withholdingStartOf). 이 경우만 다시 계산이 3.3% 값을 바꾼다
    const sheet = {
      ...typed,
      isWithholdingApplied: typeChanged
        ? await withholdingStartOf(
            tx,
            typed,
            await previousSheetOf(
              tx,
              current.staffMemberId,
              monthRange(dateOnly(current.periodStartDate).slice(0, 7)).gte,
            ),
          )
        : current.isWithholdingApplied,
    };
    if (period || moved)
      await tx.payslip.update({
        where: { payslipId },
        data: {
          ...(period && {
            periodStartDate: sheet.periodStartDate,
            periodEndDate: sheet.periodEndDate,
            attendanceStartDate: sheet.periodStartDate,
            attendanceEndDate: sheet.periodEndDate,
          }),
          ...(moved && {
            contractId: sheet.contractId,
            employmentType: sheet.employmentType,
          }),
          ...(typeChanged && {
            isWithholdingApplied: sheet.isWithholdingApplied,
          }),
        },
      });
    // 형태가 바뀌기 전 줄 — 형태가 바뀌어 보이는 공제가 실제로 줄었는지 본다(공제액계 음수 400 의 이유 문장)
    const before = typeChanged ? await this.lines(tx, payslipId) : [];
    const withholdingChanges = typeChanged
      ? await this.matchWithholdingLines(tx, payslipId, sheet)
      : [];
    // 이 장 구간의 계약 목록 그대로(구간이 없으면 기간 계약)
    const contractIds = target
      ? target.contractIds
      : await this.contractIdsOf(tx, sheet);
    const pay = await calculatePayslip(tx, { ...sheet, contractIds });
    const fresh = amountsOf(pay);
    // 일자별 근무 내역도 새 계산으로(WHALEERP-794) — 내역이 없으면(정직원 · 섞임 · 시급 없음) 지우기만
    await replaceWorkBreakdown(tx, payslipId, pay.breakdown);
    const changes: string[] = [];
    const lines: Line[] = [];
    // 늘린 이웃 장의 3.3% 줄 가운데 0원이 아닌 줄을 미입력(0)으로 되돌렸는지 — 공제액계 음수 400 의 이유 문장에 쓴다
    let withholdingReset = false;
    const contract = await tx.contract.findUnique({
      where: { contractId: sheet.contractId },
      select: CONTRACT_ALLOWANCE_SELECT,
    });
    // 같은 달 같은 형태 장이 둘 이상이면 미입력 칸을 재직 역일로 일할(PAY-24, 결정 기록 17) — 이 장 기간으로(나누거나 늘렸으면 바뀐 기간)
    const proration = prorateAllowances
      ? await allowanceProrationOf(
          tx,
          current.staffMemberId,
          sheet.periodStartDate,
          sheet.periodEndDate,
        )
      : null;
    for (const l of await this.lines(tx, payslipId)) {
      if (
        resetWithholding &&
        sheet.isWithholdingApplied &&
        l.itemCategory === 'WITHHOLDING' &&
        l.isEntered
      ) {
        const next = { adjustedAmount: null, isEntered: false };
        await tx.payslipItem.update({
          where: { payslipItemId: l.payslipItemId },
          data: next,
        });
        changes.push(`${l.itemName} ${won(amountOf(l))} → ${won(null)}`);
        lines.push({ ...l, ...next });
        if ((amountOf(l) ?? 0) > 0) withholdingReset = true;
        continue;
      }
      const code = calculatedCodeOf(l);
      if (code === null) {
        const allowance = l.isEntered
          ? null
          : allowanceAmountOf(
              l.payslipItemMaster.itemCode,
              contract,
              proration,
            );
        if (allowance === null) {
          lines.push(l);
          continue;
        }
        const next = { adjustedAmount: allowance, isEntered: true };
        await tx.payslipItem.update({
          where: { payslipItemId: l.payslipItemId },
          data: next,
        });
        changes.push(`${l.itemName} ${won(null)} → ${won(allowance)}`);
        lines.push({ ...l, ...next });
        continue;
      }
      const next = {
        calculatedAmount: fresh[code],
        adjustedAmount: null,
        isEntered: fresh[code] !== null,
        workMinutes: basisOf(pay)[code].minutes,
        calculationText: basisOf(pay)[code].text,
      };
      const after = { ...l, ...next };
      if (
        next.calculatedAmount !== l.calculatedAmount ||
        l.adjustedAmount !== null ||
        next.isEntered !== l.isEntered ||
        next.workMinutes !== l.workMinutes ||
        next.calculationText !== l.calculationText
      )
        await tx.payslipItem.update({
          where: { payslipItemId: l.payslipItemId },
          data: next,
        });
      if (amountOf(l) !== amountOf(after))
        changes.push(
          `${l.itemName} ${won(amountOf(l))} → ${won(amountOf(after))}`,
        );
      lines.push(after);
    }
    const insurance = await payslipInsurance(tx, sheet);
    // 형태가 바뀌어 보이는 공제가 실제로 줄었는지 — 바뀌기 전 보이던 공제 합(옛 3.3% 설정)과 바뀐 뒤 보이는 공제 합(새 설정)을 비교한다.
    // 다시 계산은 공제 금액을 바꾸지 않으므로(계산 줄은 지급뿐) 차이는 원천징수 구성 몫 — 삭제되는 3.3% 줄, 숨겨지거나 다시 보이는 소득세 ·
    // 지방소득세를 함께 셈한다. 4대보험 표시는 두 쪽 모두 새 값으로 봐서 원천징수 몫만 가린다
    const withholdingLost = () => {
      const deduction = (rows: Line[], withholding: boolean) =>
        rows
          .filter(
            (l) =>
              l.itemCategory !== 'EARNING' &&
              isShown(l, withholding, insurance),
          )
          .reduce((sum, l) => sum + (amountOf(l) ?? 0), 0);
      return (
        deduction(before, current.isWithholdingApplied) >
        deduction(lines, sheet.isWithholdingApplied)
      );
    };
    await tx.payslip.update({
      where: { payslipId },
      data: totalsOf(
        lines,
        sheet.isWithholdingApplied,
        insurance,
        // 이 장(누른 장 · 함께 다시 계산한 같은 달 장)의 공제액계가 0원 밑이면 어느 장인지와, 고용 형태가 바뀌어 원천징수 구성이 달라진
        // 탓이면 그 이유도 알린다(S-LXEEFW 예외, 2026-12-22 재영). 다시 계산 전체가 되돌아가므로 장 이름은 저장된 기간 · 형태(current) —
        // 화면에서 그 장을 찾을 수 있게. 이유는 형태가 바뀌어 보이는 원천징수 · 소득세 몫이 실제로 줄었거나(withholdingLost) 늘린 이웃 장에서
        // 미입력으로 되돌린 3.3% 줄에 금액이 있었을 때만 — 공제가 그대로이거나 늘었으면(3.3% 가 꺼진 채 바뀜 · 그 줄이 0원 · 다시 보이는 소득세가 더 큼) 붙이지 않는다. 처음 걸린 장에서 멈춘다
        () =>
          badRequest(
            'NEGATIVE_DEDUCTION_TOTAL',
            `${splitLabel(current.periodStartDate, current.periodEndDate, current.employmentType)} 명세서의 공제액계가 0원보다 작아져 다시 계산할 수 없습니다${
              typeChanged && withholdingLost()
                ? '(고용 형태가 바뀌어 3.3% 원천징수 구성이 달라지면서 공제가 줄었습니다)'
                : withholdingReset
                  ? '(고용 형태가 바뀐 구간을 합치면서 3.3% 원천징수를 미입력으로 되돌려 공제가 줄었습니다)'
                  : ''
            }. 그 명세서의 정산 환급을 확인해 주세요.`,
            { payslipIds: [payslipId] },
          ),
      ),
    });
    changes.push(
      ...(await this.refreshReviewReasons(
        tx,
        payslipId,
        sheet,
        contractIds,
        split,
      )),
    );
    await tx.payslipLog.create({
      data: {
        payslipId,
        logType: 'EDIT',
        fromStatus: null,
        toStatus: null,
        summary: [
          ...(headline ? [headline] : []),
          ...(moved
            ? [
                `참조 계약 변경 · 계약 ${current.contractId} → ${moved.contractId}(${EMPLOYMENT_LABEL[moved.employmentType]})`,
              ]
            : []),
          ...withholdingChanges,
          ...(sheet.isWithholdingApplied !== current.isWithholdingApplied
            ? [
                `3.3% 원천징수 ${current.isWithholdingApplied ? '켬' : '끔'} → ${sheet.isWithholdingApplied ? '켬' : '끔'}`,
              ]
            : []),
          '출퇴근으로 다시 계산',
          ...changes,
        ].join(' · '),
        changedBy: adminAccountId,
      },
    });
  }

  /**
   * 확정. 작성 중 · 검토 중만(아니면 409). 보이는 공제(기본 공제 · 붙인 추가 공제, 3.3% 를 켜면 소득세 · 지방소득세 대신
   * 원천징수, 4대보험은 근로계약에서 가입한 것만 — WHALEERP-756)나 종류 있는 상여 줄(옛 「상여」 줄 제외, WHALEERP-796)이 하나라도 미입력이면 422 DEDUCTION_MISSING
   * (금액 미입력)과 그 항목. 금액이
   * 있는 야간 · 휴일근로수당에 근무시간이 없으면 422 WORK_HOURS_MISSING 과 그 항목(WHALEERP-755). 검토 사유가 있어도 확정하는 것이 「확인」이다 —
   * 확인하지 않은 사유에 확정 시각을 확인 일시로 남긴다. 확정할 수 있는 날(`confirmableFrom` — 퇴직일 · 마지막 계약 종료일 · 급여
   * 기간 마지막 날 가운데 가장 빠른 날의 다음 날, 한국. 그 계약의 보낸 갱신(임시저장 제외)이 기간 안에 시작하면 계약 종료일은 보지 않는다) 전이면 422 PERIOD_NOT_ENDED — 남은 날의 근무가 빠진 명세서가 발송되지
   * 않게 막는다. 초안은 그 전에도 미리 보기로 만든다(운영 정책 PAY-06 v247 · v251).
   */
  async confirm(
    adminAccountId: number,
    payslipId: number,
    dto: PayslipStatusChangeDto,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    if (!EDITABLE.includes(current.status))
      throw statusConflict(current.status);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.claim(tx, payslipId, current.status, dto.updatedAt, {
        status: 'CONFIRMED',
        confirmedAt: now,
        confirmedBy: adminAccountId,
      });
      // 나누지 않은 섞인 장은 확정하지 않는다(2026-12-11 사용자 결정) — 상세 needsSplit 과 같은 함수, 트랜잭션 안에서 본다(밖에서 본 뒤
      // 그사이 다른 형태 계약이 체결돼도 섞인 채 확정되지 않게)
      if (await sheetNeedsSplit(tx, current))
        throw unprocessable(
          'PAYSLIP_NEEDS_SPLIT',
          '근로계약과 고용 형태가 맞지 않아 확정할 수 없습니다. 「출퇴근으로 다시 계산」으로 계약에 맞춰 주세요(고용 형태가 바뀐 달이면 명세서를 나눕니다).',
        );
      // 확정할 수 있는 날은 트랜잭션 안에서 본다 — 밖에서 본 뒤 그사이 퇴직일을 지우면 기간 중에 확정되지 않게(막히면 되돌린다).
      // 나눈 장은 같은 달 마지막 장 기준(PAY-25)
      const { from, lastLabel } = await groupConfirmableFrom(tx, current);
      if (dateOnly(kstToday(now)) < from)
        throw unprocessable(
          'PERIOD_NOT_ENDED',
          lastLabel
            ? `아직 확정할 수 없습니다. ${from} 부터 확정할 수 있습니다 — 고용 형태가 바뀌어 나눈 명세서는 같은 달 마지막 장(${lastLabel})의 확정할 수 있는 날부터 함께 확정합니다.`
            : `아직 확정할 수 없습니다. ${from} 부터 확정할 수 있습니다 — 급여 기간 마지막 날(그 전에 퇴직하거나 계약이 끝나면 그날. 진행 중인 갱신 계약이 있으면 급여 기간 마지막 날)이 지나야 합니다.`,
        );
      const insurance = await payslipInsurance(tx, current);
      // 4대보험 가입 계약인데 3.3% 가 켜진 채(작성 뒤 계약 변경 · 규칙 전 명세서, PAY-03)
      if (current.isWithholdingApplied && isInsured(insurance))
        throw unprocessable(
          'WITHHOLDING_NOT_ALLOWED',
          WITHHOLDING_NOT_ALLOWED_MESSAGE,
        );
      const lines = await this.lines(tx, payslipId);
      // 금액 미입력 — 보이는 공제와 종류 있는 상여 줄(WHALEERP-796, 옛 「상여」 줄 제외 — PAY-06 · PAY-21 2026-12-10). 목록의 검토 대기와 같은 판정
      const missing = lines.filter((l) =>
        isAmountMissing(l, current.isWithholdingApplied, insurance),
      );
      if (missing.length > 0)
        throw new UnprocessableEntityException({
          statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
          error: 'Unprocessable Entity',
          code: 'DEDUCTION_MISSING',
          message: `비어 있는 금액이 있어 확정할 수 없습니다: ${missing.map((l) => l.itemName).join(', ')}. 공제 대상이 아니면 0 을 넣고, 상여 줄은 금액을 넣거나 빼 주세요.`,
          items: missing.map((l) => ({
            payslipItemId: l.payslipItemId,
            itemName: l.itemName,
          })),
        });
      // 야간 · 휴일근로수당은 금액이 있으면 근무시간이 있어야 확정한다 — 시간 수는 임금명세서 기재사항이다(근로기준법 시행령 제27조의2,
      // WHALEERP-755). 임시저장도 막지만, 옛 관리자 화면 · 2026-11-24 전 명세서는 시간 없이 남아 있을 수 있다(최종 게이트)
      const noHours = lines.filter(
        (l) =>
          (ENTERED_HOURS_ITEM_CODES as readonly string[]).includes(
            l.payslipItemMaster.itemCode,
          ) &&
          (amountOf(l) ?? 0) > 0 &&
          !l.workMinutes, // NULL · 0 시간 모두(재영 리뷰)
      );
      if (noHours.length > 0)
        throw new UnprocessableEntityException({
          statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
          error: 'Unprocessable Entity',
          code: 'WORK_HOURS_MISSING',
          message: `근무시간이 없어 확정할 수 없습니다: ${noHours.map((l) => l.itemName).join(', ')}. 야간 · 휴일근로수당은 근무시간을 함께 입력해 주세요.`,
          items: noHours.map((l) => ({
            payslipItemId: l.payslipItemId,
            itemName: l.itemName,
          })),
        });
      const { count } = await tx.payslipReviewReason.updateMany({
        where: { payslipId, acknowledgedAt: null },
        data: { acknowledgedAt: now },
      });
      await tx.payslipLog.create({
        data: {
          payslipId,
          logType: 'CONFIRM',
          fromStatus: current.status,
          toStatus: 'CONFIRMED',
          summary: count > 0 ? `확정 · 검토 사유 ${count}건 확인` : '확정',
          changedBy: adminAccountId,
        },
      });
    });
    return this.detail.findOne(adminAccountId, payslipId, bp);
  }

  /**
   * [합계로 나눠 넣기](PAY-25, WHALEERP-821) — 고용 형태가 바뀌어 나눈 달의 공제를, 관리자가 넣은 그달 합계를 장들의 과세 지급액 비율로
   * 나눠 같은 달 모든 장의 그 공제 칸에 넣는다(요율은 셈하지 않는다 — PAY-03). `:id` 는 묶음의 아무 장이고, 나누기 셈은 여기 한 곳이다
   * (`allocateSplit` — 화면은 dryRun 결과를 보인다). 저장은 모든 장을 한 트랜잭션에서, 장마다 updatedAt 을 조건으로 잡아(PAYSLIP_STALE)
   * 공제 칸 · 합계 · 실지급액을 고치고 장마다 처리 이력(수정) 「합계로 나눠 넣기 · 국민연금 미입력 → 50,000원 · …」(값이 같은 항목은
   * 적지 않는다)을 남긴다. 합계는 저장하지 않는다. 범위 · 가림 404 는 다른 수정 경로와 같다(같은 직원이라 묶음 전체가 같다).
   */
  async splitDeductions(
    adminAccountId: number,
    payslipId: number,
    dto: SplitPayslipDeductionsDto,
    bp?: TargetBpContext,
  ): Promise<SplitPayslipDeductionsResponseDto> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    const masterIds = dto.totals.map((t) => t.payslipItemMasterId);
    if (new Set(masterIds).size !== masterIds.length)
      throw badRequest(
        'SPLIT_ITEM_DUPLICATED',
        '같은 항목을 두 번 보냈습니다.',
      );
    if (!isSplitPeriod(current.periodStartDate, current.periodEndDate))
      throw unprocessable(
        'NOT_SPLIT_PAYSLIP',
        '고용 형태가 바뀌어 나눈 명세서에서만 쓸 수 있습니다.',
      );
    const dryRun = dto.dryRun ?? false;

    // 묶음을 읽고 검사 · 나누기 — 저장은 트랜잭션 안에서 같은 순서로 다시 본다
    const plan = async (db: Tx | PrismaService) => {
      const group = await loadSplitGroup(
        db,
        current.staffMemberId,
        current.periodStartDate,
      );
      const locked = group.filter((g) => !EDITABLE.includes(g.status));
      if (locked.length > 0)
        throw conflict(
          'SPLIT_SHEET_NOT_EDITABLE',
          '같은 달 명세서 가운데 확정 · 발송한 장이 있어 나눠 넣을 수 없습니다. 확정 취소 뒤 다시 나눠 넣어 주세요.',
          { payslipIds: locked.map((g) => g.payslipId) },
        );
      const sent = new Set(dto.sheets.map((x) => x.payslipId));
      if (
        sent.size !== dto.sheets.length ||
        sent.size !== group.length ||
        group.some((g) => !sent.has(g.payslipId))
      )
        throw conflict(
          'SPLIT_SHEETS_MISMATCH',
          '같은 달 명세서 목록이 바뀌었습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
        );
      const items = splitItemsOf(group);
      const unknown = masterIds.filter(
        (id) => !items.some((i) => i.payslipItemMasterId === id),
      );
      if (unknown.length > 0) {
        const names = new Map(
          (
            await db.payslipItemMaster.findMany({
              where: { payslipItemMasterId: { in: unknown } },
              select: { payslipItemMasterId: true, name: true },
            })
          ).map((m) => [m.payslipItemMasterId, m.name]),
        );
        throw badRequest(
          'SPLIT_ITEM_NOT_ALLOWED',
          `나눠 넣을 수 없는 항목입니다: ${unknown.map((id) => names.get(id) ?? String(id)).join(', ')}.`,
        );
      }
      const allocations = dto.totals.map((t) => {
        const item = items.find(
          (i) => i.payslipItemMasterId === t.payslipItemMasterId,
        )!;
        const sheets = participantsOf(group, item);
        if (sheets.reduce((sum, x) => sum + x.taxableGrossAmount, 0) <= 0)
          throw unprocessable(
            'TAXABLE_TOTAL_ZERO',
            '과세 지급액 합계가 0원이라 나눌 수 없습니다.',
          );
        return {
          payslipItemMasterId: item.payslipItemMasterId,
          itemCode: item.itemCode,
          itemName: item.itemName,
          total: t.amount,
          shares: allocateSplit(t.amount, sheets).map((share, i) => ({
            ...share,
            previousAmount: amountOf(splitLineOf(sheets[i], item.itemCode)!),
          })),
        };
      });
      // 정산 환급(음수)이 있는 장은 나눈 몫이 작으면 공제액계가 0원 밑으로 간다 — 저장(totalsOf)에서 막히기 전에 미리 보기에서도
      // 같은 400 을 어느 장인지와 함께 낸다(WHALEERP-826). 저장된 공제액계는 그 장 줄의 totalsOf 결과다
      const negative = group.filter(
        (g) =>
          allocations.reduce((sum, a) => {
            const share = a.shares.find((x) => x.payslipId === g.payslipId);
            return share
              ? sum + share.amount - (share.previousAmount ?? 0)
              : sum;
          }, g.totalDeductionAmount) < 0,
      );
      if (negative.length > 0)
        throw badRequest(
          'NEGATIVE_DEDUCTION_TOTAL',
          `${negative.map((g) => splitLabel(g.periodStartDate, g.periodEndDate, g.employmentType)).join(', ')} 명세서의 공제액계가 0원보다 작아집니다. 그 명세서의 정산 환급을 확인해 주세요.`,
          { payslipIds: negative.map((g) => g.payslipId) },
        );
      return { group, allocations };
    };
    const response = (
      { group, allocations }: Awaited<ReturnType<typeof plan>>,
      updatedAt: (payslipId: number) => Date,
    ): SplitPayslipDeductionsResponseDto => ({
      dryRun,
      taxableGrossTotal: group.reduce((s, g) => s + g.taxableGrossAmount, 0),
      sheets: group.map((g) => ({
        payslipId: g.payslipId,
        periodStartDate: dateOnly(g.periodStartDate),
        periodEndDate: dateOnly(g.periodEndDate),
        employmentType: g.employmentType,
        taxableGrossAmount: g.taxableGrossAmount,
        updatedAt: updatedAt(g.payslipId),
      })),
      allocations,
    });

    if (dryRun) {
      const planned = await plan(this.prisma);
      return response(
        planned,
        (id) => planned.group.find((g) => g.payslipId === id)!.updatedAt,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const planned = await plan(tx);
      // 장마다 받은 updatedAt 으로 잡는다 — 하나라도 그사이 바뀌었으면 409 PAYSLIP_STALE 로 모두 되돌린다. 받은 순서와 관계없이
      // payslipId 오름차순으로 잡아 두 요청이 거꾸로 잡다 교착되지 않게
      const now = new Date();
      for (const x of [...dto.sheets].sort(
        (a, b) => a.payslipId - b.payslipId,
      )) {
        const { count } = await tx.payslip.updateMany({
          where: {
            payslipId: x.payslipId,
            status: { in: [...EDITABLE] },
            updatedAt: sameMillisecond(x.updatedAt),
          },
          data: { updatedAt: now },
        });
        if (count === 0) throw stale();
      }
      for (const g of planned.group) {
        const changes: string[] = [];
        for (const a of planned.allocations) {
          const share = a.shares.find((x) => x.payslipId === g.payslipId);
          if (!share) continue;
          const line = splitLineOf(g, a.itemCode)!;
          if (share.previousAmount === share.amount && line.isEntered) continue;
          await tx.payslipItem.update({
            where: { payslipItemId: line.payslipItemId },
            data: { adjustedAmount: share.amount, isEntered: true },
          });
          if (share.previousAmount !== share.amount)
            changes.push(
              `${line.itemName} ${won(share.previousAmount)} → ${won(share.amount)}`,
            );
        }
        await tx.payslip.update({
          where: { payslipId: g.payslipId },
          data: totalsOf(
            await this.lines(tx, g.payslipId),
            g.isWithholdingApplied,
            g.insurance,
          ),
        });
        if (changes.length > 0)
          await tx.payslipLog.create({
            data: {
              payslipId: g.payslipId,
              logType: 'EDIT',
              fromStatus: null,
              toStatus: null,
              summary: ['합계로 나눠 넣기', ...changes].join(' · '),
              changedBy: adminAccountId,
            },
          });
      }
      const after = new Map(
        (
          await tx.payslip.findMany({
            where: monthGroupWhere(
              current.staffMemberId,
              current.periodStartDate,
            ),
            select: { payslipId: true, updatedAt: true },
          })
        ).map((r) => [r.payslipId, r.updatedAt]),
      );
      return response(planned, (id) => after.get(id)!);
    });
  }

  /**
   * 확정 취소. 확정 · 발송 완료(보낸 뒤에도)에서 검토 중으로 돌린다. 확정 일시 · 관리자를 비우고, 확정이 확인한 검토 사유를
   * 다시 확인 전으로 돌린다(운영 정책 v221 PAY-06).
   */
  async cancelConfirmation(
    adminAccountId: number,
    payslipId: number,
    dto: PayslipStatusChangeDto,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    const current = await this.locate(adminAccountId, payslipId, bp);
    if (!CONFIRMED.includes(current.status))
      throw statusConflict(current.status);
    await this.prisma.$transaction(async (tx) => {
      // 발송 중(메일 · 첨부 PDF 를 보내는 중)이면 받지 않는다 — 취소된 명세서의 금액이 첨부로 나가지 않게(WHALEERP-766)
      await this.claim(
        tx,
        payslipId,
        current.status,
        dto.updatedAt,
        { status: 'REVIEWING', confirmedAt: null, confirmedBy: null },
        { notSending: true },
      );
      // 검토 중이 되었으니 지급 항목 이름을 지금 이름으로 맞춘다(PL-KMIP89 PAY-02 · WHALEERP-811) — 마이그레이션
      // 20261208140607 때 확정 · 발송이던 명세서는 옛 이름으로 남아 있다. PAY-21 의 「붙일 때 이름 그대로」는
      // 발송 상태로 남은 명세서의 보장이고, 검토 중에는 직원 앱이 항목을 가린다(PAY-20) — 다시 보내면 새 이름이 나간다.
      // 줄은 이름 글자가 아니라 항목 코드로 고르고, 사유는 마이그레이션과 같은 두 REPLACE 다. 처리 이력은 남기지 않는다
      await tx.$executeRaw`
        UPDATE "payslip_items" i
        SET "item_name" = m."name"
        FROM "payslip_item_masters" m
        WHERE i."payslip_id" = ${payslipId}
          AND m."payslip_item_master_id" = i."payslip_item_master_id"
          AND m."item_code" IN ('OVERTIME_PAY', 'NIGHT_WORK_PAY', 'HOLIDAY_WORK_PAY', 'EXTRA_WORK_PAY')`;
      await tx.$executeRaw`
        UPDATE "payslip_review_reasons"
        SET "detail" = REPLACE(
          REPLACE("detail", '기본급 · 주휴수당 · 연장수당은', '기본급 · 주휴수당 · 연장근로수당은'),
          '연장수당을 계산하지', '연장근로수당을 계산하지')
        WHERE "payslip_id" = ${payslipId}
          AND "review_reason" = 'CONTRACT_CHANGED'`;
      // 섞인 고용 형태 사유도 마이그레이션 20261217095935 와 같이 지금 글자로(PAY-25) — 확정 · 발송이던 섞인 명세서는 옛 「직접 입력」
      // 글자로 남아 있고, 검토 중이 되면 나누지 않은 섞인 장(needsSplit)이라 「출퇴근으로 다시 계산」으로 나누라고 알린다
      await tx.$executeRaw`
        UPDATE "payslip_review_reasons"
        SET "detail" = ${MIXED_EMPLOYMENT_DETAIL}
        WHERE "payslip_id" = ${payslipId}
          AND "review_reason" = 'CONTRACT_CHANGED'
          AND "detail" = ${OLD_MIXED_EMPLOYMENT_DETAIL}`;
      // 확정이 찍은 확인 표시를 푼다(사유를 확인하는 것은 확정뿐이다) — 다시 검토 중이 된 명세서가 남은 사유로 검토 대기에
      // 들게(운영 정책 v221 PAY-06)
      const { count } = await tx.payslipReviewReason.updateMany({
        where: { payslipId, acknowledgedAt: { not: null } },
        data: { acknowledgedAt: null },
      });
      await tx.payslipLog.create({
        data: {
          payslipId,
          logType: 'CANCEL_CONFIRMATION',
          fromStatus: current.status,
          toStatus: 'REVIEWING',
          summary:
            count > 0
              ? `확정 취소 · 검토 사유 ${count}건 다시 검토 대기`
              : '확정 취소',
          changedBy: adminAccountId,
        },
      });
    });
    return this.detail.findOne(adminAccountId, payslipId, bp);
  }

  /**
   * 다시 계산이 장의 고용 형태를 바꿨을 때 원천징수(WITHHOLDING) 줄을 초안 구성으로(결정 기록 10) — 정직원이면 지우고, 파트타이머면 없는
   * 원천징수 항목 줄을 미입력으로 붙인다. 처리 이력 문구를 돌려준다
   */
  private async matchWithholdingLines(
    tx: Tx,
    payslipId: number,
    sheet: { employmentType: EmploymentType },
  ): Promise<string[]> {
    if (sheet.employmentType === 'FULL_TIME') {
      const gone = await tx.payslipItem.findMany({
        where: { payslipId, itemCategory: 'WITHHOLDING' },
        select: { itemName: true },
      });
      if (gone.length === 0) return [];
      await tx.payslipItem.deleteMany({
        where: { payslipId, itemCategory: 'WITHHOLDING' },
      });
      return [`원천징수 줄 삭제(${gone.map((l) => l.itemName).join(' · ')})`];
    }
    const have = new Set(
      (
        await tx.payslipItem.findMany({
          where: { payslipId, itemCategory: 'WITHHOLDING' },
          select: { payslipItemMasterId: true },
        })
      ).map((l) => l.payslipItemMasterId),
    );
    const added = (await loadDraftMasters(tx)).filter(
      (m) => m.category === 'WITHHOLDING' && !have.has(m.payslipItemMasterId),
    );
    if (added.length === 0) return [];
    await tx.payslipItem.createMany({
      data: added.map((m) => ({
        payslipId,
        payslipItemMasterId: m.payslipItemMasterId,
        itemCategory: m.category,
        itemName: m.name,
        isTaxFree: m.isTaxFree,
      })),
    });
    return [`원천징수 줄 추가(${added.map((m) => m.name).join(' · ')})`];
  }

  /**
   * 장의 계약 목록(PAY-25) — 장 기간 구간(`loadSegments`)의 계약. 구간이 하나면 그 구간과 고용 형태가 같은 계약만(재계약 첫날 겹친
   * 직전 계약이 섞이지 않게, 2026-12-11 대조), 아직 나누지 않은 섞인 장이면 모든 구간의 계약(지금처럼 섞인 채 — 계산하지 않는다)
   */
  private async contractIdsOf(
    tx: Tx,
    current: {
      staffMemberId: number;
      periodStartDate: Date;
      periodEndDate: Date;
      employmentType: EmploymentType;
    },
  ): Promise<number[]> {
    const segments = await loadSegments(
      tx,
      current.staffMemberId,
      current.periodStartDate,
      current.periodEndDate,
      current.employmentType,
    );
    return segments.length === 1
      ? segments[0].contractIds
      : periodContractIds(
          tx,
          current.staffMemberId,
          current.periodStartDate,
          current.periodEndDate,
        );
  }

  /**
   * 검토 대기 사유를 지금 데이터로 모두 새로 판정한다 — 초안과 같은 규칙(`reviewReasonsOf`)으로, 확인 여부와 상관없이 지우고 다시
   * 만들어 「확인」 표시가 남지 않는다. 이력에 남길 「출퇴근 누락 해소」 · 「계약 만료 후 기록 추가」 모양의 말을 준다
   */
  private async refreshReviewReasons(
    tx: Tx,
    payslipId: number,
    current: {
      staffMemberId: number;
      periodStartDate: Date;
      periodEndDate: Date;
      employmentType: EmploymentType;
    },
    contractIds: readonly number[],
    split: readonly SplitRange[] | null,
  ): Promise<string[]> {
    const where = {
      payslipId,
      reviewReason: { in: [...RECALCULATED_REASONS] },
    };
    const before = await tx.payslipReviewReason.findMany({
      where,
      select: { reviewReason: true },
    });
    const boundaries = await employmentBoundaries(tx, current);
    const fresh = reviewReasonsOf(
      await attendanceReviewReasons(tx, {
        staffMemberId: current.staffMemberId,
        contractIds,
        periodStartDate: current.periodStartDate,
        periodEndDate: current.periodEndDate,
        leadingBoundary: boundaries.leadingBoundary,
        leadingFrom: boundaries.leadingFrom,
      }),
      contractIds,
      await contractsEmploymentMixed(tx, contractIds),
      split,
    );
    await tx.payslipReviewReason.deleteMany({ where });
    if (fresh.length)
      await tx.payslipReviewReason.createMany({
        data: fresh.map((r) => ({ ...r, payslipId })),
      });
    const label = (r: string) => REASON_LABEL[r] ?? r;
    return [
      ...before
        .filter((b) => !fresh.some((f) => f.reviewReason === b.reviewReason))
        .map((b) => `${label(b.reviewReason)} 해소`),
      ...fresh
        .filter((f) => !before.some((b) => b.reviewReason === f.reviewReason))
        .map((f) => `${label(f.reviewReason)} 추가`),
    ];
  }

  /**
   * 관리 범위 안에서 찾고, 가려지는 명세서(본사 역할 · 동의 없는 가맹 점포 직원)는 없는 것과 같은 404 — 상세와 같은 판정.
   * 사용 중인 관리자가 아니어도 404 다(상세와 같다).
   */
  private async locate(
    adminAccountId: number,
    payslipId: number,
    bp?: TargetBpContext,
  ) {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    const found =
      manageable &&
      (await this.prisma.payslip.findFirst({
        where: {
          payslipId,
          storeId: { in: manageable.stores.map((s) => s.storeId) },
        },
        select: {
          storeId: true,
          staffMemberId: true,
          contractId: true,
          status: true,
          employmentType: true,
          periodStartDate: true,
          periodEndDate: true,
          isPremiumApplied: true,
          isWithholdingApplied: true,
          staffMember: { select: HQ_SHARING_SELECT },
        },
      }));
    if (
      !manageable ||
      !found ||
      hidesPersonalData(
        manageable.roleTypeCode,
        manageable.stores.find((s) => s.storeId === found.storeId),
        hqSharingConsentedOf(found.staffMember),
      )
    )
      throw new NotFoundException(PAYSLIP_NOT_FOUND_MESSAGE);
    return found;
  }

  /**
   * 읽은 상태 · updatedAt 을 조건으로 명세서를 먼저 고친다 — 행이 잠기고 updatedAt 이 바뀐다. 0건이면 지금 상태가 다르면
   * 409 PAYSLIP_STATUS_CONFLICT, 같으면 그사이 누가 고친 것이라 409 PAYSLIP_STALE.
   */
  private async claim(
    tx: Tx,
    payslipId: number,
    status: PayslipStatus,
    updatedAt: string,
    data: Prisma.PayslipUpdateManyMutationInput,
    { notSending = false }: { notSending?: boolean } = {},
  ): Promise<void> {
    const at = new Date();
    const { count } = await tx.payslip.updateMany({
      where: {
        payslipId,
        status,
        updatedAt: sameMillisecond(updatedAt),
        ...(notSending ? notSendingSince(at) : {}),
      },
      data,
    });
    if (count > 0) return;
    const now = await tx.payslip.findUnique({
      where: { payslipId },
      select: { status: true, updatedAt: true, sendingStartedAt: true },
    });
    if (now && now.status !== status) throw statusConflict(now.status);
    if (
      notSending &&
      now?.sendingStartedAt &&
      now.sendingStartedAt.getTime() >= at.getTime() - SENDING_STALE_MS
    )
      throw sendingConflict();
    throw stale();
  }

  /** 상여(BONUS) 급여 항목 — 상여 줄을 붙일 때의 항목 id · 비과세 값 · 사용 여부(사용 중지면 새로 붙이지 않는다) */
  private bonusMaster(db: Tx | PrismaService = this.prisma) {
    return db.payslipItemMaster.findUniqueOrThrow({
      where: { itemCode: BONUS_ITEM_CODE },
      select: { payslipItemMasterId: true, isTaxFree: true, isActive: true },
    });
  }

  /**
   * 명세서 점포 BP 의 사용 중인 상여 종류(WHALEERP-796) — `CodesService.forBpId` 로 읽는다(그룹도 사용 중이어야 하고, 행이 복사되지
   * 않은 BP 는 빈 목록). BP 가 없거나 지워졌으면 빈 목록. 팝업 목록(`bonusTypes`)과 임시저장의 붙이기 검증이 함께 쓰고, 임시저장은
   * 트랜잭션 클라이언트(`db`)를 넘겨 그 안에서 읽는다
   */
  private async bonusTypesOf(
    storeId: number,
    db: Tx | PrismaService = this.prisma,
  ): Promise<PayslipBonusTypeDto[]> {
    const { bpCodeId } = await db.store.findUniqueOrThrow({
      where: { storeId },
      select: { bpCodeId: true },
    });
    const codes = await this.codes.forBpId(bpCodeId, [BONUS_TYPE_GROUP], db);
    return (codes?.[BONUS_TYPE_GROUP] ?? []).map((c) => ({
      bonusTypeCode: c.value,
      name: c.label,
    }));
  }

  private lines(tx: Tx, payslipId: number): Promise<Line[]> {
    return tx.payslipItem.findMany({
      where: { payslipId },
      orderBy: ITEM_ORDER,
      select: LINE_SELECT,
    });
  }

  /** 받은 금액을 칸에 옮긴다. 시스템 계산값이 있는 줄은 그 값과 같거나 null 이면 계산값으로 돌린다(넣은 것으로 본다). */
  private nextValue(
    l: Line,
    amount: number | null,
  ): { adjustedAmount: number | null; isEntered: boolean } {
    if (l.payslipItemMaster.isSystemCalculated && l.calculatedAmount !== null)
      return {
        adjustedAmount:
          amount === null || amount === l.calculatedAmount ? null : amount,
        isEntered: true,
      };
    return { adjustedAmount: amount, isEntered: amount !== null };
  }
}
