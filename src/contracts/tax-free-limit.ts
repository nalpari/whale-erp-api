import { BadRequestException } from '@nestjs/common';
import { INT4_MAX, PLATFORM_BP_CODE } from '../code-groups/code-format';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * 식대 · 자가운전보조금의 월 비과세 상한은 공통코드로 관리한다(WHALEERP-817, 2026-12-09 김민식 — 최저임금처럼 값 하나,
 * 시행일별 이력 없이 플랫폼 운영자가 고친다). 그룹 `TAX_FREE_LIMIT` 의 상세 `MEAL_ALLOWANCE` · `CAR_ALLOWANCE`, 코드명이
 * 월 상한(원, 숫자만 — 200000)이다. 플랫폼고정 그룹이라 플랫폼 원본(BP000000) 행만 본다. 육아수당은 자녀 1명당 한도라
 * 상한을 두지 않는다. 근로계약 저장과 급여명세서 저장이 같은 값으로 본다.
 */
export const TAX_FREE_LIMIT_GROUP = 'TAX_FREE_LIMIT';

/** 상세 코드 → 근로계약 · 응답 필드 */
const ITEMS = {
  MEAL_ALLOWANCE: { field: 'mealAllowanceAmount', name: '식대는' },
  CAR_ALLOWANCE: { field: 'carAllowanceAmount', name: '자가운전보조금은' },
} as const;
export type TaxFreeLimitItem = keyof typeof ITEMS;
export const TAX_FREE_LIMIT_ITEMS = Object.keys(ITEMS) as TaxFreeLimitItem[];

/** 급여 항목 코드(상세 코드와 같다)의 필드 — 상한이 없는 항목은 undefined */
export const taxFreeFieldOf = (itemCode: string) =>
  (ITEMS as Record<string, (typeof ITEMS)[TaxFreeLimitItem] | undefined>)[
    itemCode
  ]?.field;

export type TaxFreeAmounts = {
  mealAllowanceAmount?: number | null;
  carAllowanceAmount?: number | null;
};

const ASK = '플랫폼 관리자에게 문의해 주세요.';
const code = (item: TaxFreeLimitItem) =>
  `비과세 상한 공통코드(${TAX_FREE_LIMIT_GROUP} · ${item})`;
export const TAX_FREE_LIMIT_MISSING = (item: TaxFreeLimitItem) =>
  `${code(item)}가 없어 비과세 금액을 확인할 수 없습니다. ${ASK}`;
export const TAX_FREE_LIMIT_INACTIVE = (item: TaxFreeLimitItem) =>
  `${code(item)}가 사용 중지되어 비과세 금액을 확인할 수 없습니다. ${ASK}`;
export const TAX_FREE_LIMIT_NOT_NUMBER = (item: TaxFreeLimitItem) =>
  `${code(item)}의 코드명이 숫자가 아니어서 비과세 금액을 확인할 수 없습니다. ${ASK}`;

/** 지금 상한 — 쓸 수 있으면 두 상한, 아니면 그 까닭(저장 400 문장 그대로) */
export type TaxFreeLimits =
  | { limits: Required<{ [K in keyof TaxFreeAmounts]: number }> }
  | { problem: string };

/**
 * 지금 등록된 상한. 상세가 없거나(삭제 포함) · 그룹이나 상세가 사용 중지됐거나 · 코드명이 0 이상 숫자가 아니면 그 까닭을 준다
 * — 검사가 조용히 꺼지지 않게 저장이 그 문장으로 400 이다(최저임금과 같다).
 */
export async function readTaxFreeLimits(
  prisma: Pick<PrismaService, 'codeItem'>,
): Promise<TaxFreeLimits> {
  const rows = await prisma.codeItem.findMany({
    where: {
      groupCode: TAX_FREE_LIMIT_GROUP,
      itemCode: { in: TAX_FREE_LIMIT_ITEMS },
      bpCode: PLATFORM_BP_CODE,
    },
    select: {
      itemCode: true,
      label: true,
      status: true,
      isDeleted: true,
      codeGroup: { select: { status: true, isDeleted: true } },
    },
  });
  const limits = {} as Record<keyof TaxFreeAmounts, number>;
  for (const item of TAX_FREE_LIMIT_ITEMS) {
    const row = rows.find((r) => r.itemCode === item);
    if (!row || row.isDeleted || row.codeGroup.isDeleted)
      return { problem: TAX_FREE_LIMIT_MISSING(item) };
    if (row.status !== 'ACTIVE' || row.codeGroup.status !== 'ACTIVE')
      return { problem: TAX_FREE_LIMIT_INACTIVE(item) };
    const limit = Number(row.label);
    if (!/^\d+$/.test(row.label) || limit > INT4_MAX)
      return { problem: TAX_FREE_LIMIT_NOT_NUMBER(item) };
    limits[ITEMS[item].field] = limit;
  }
  return { limits };
}

/** 상한을 볼 값이 있는가 — 0 · 비움이면 공통코드를 읽지 않는다 */
export const needsTaxFreeLimitCheck = (dto: TaxFreeAmounts) =>
  TAX_FREE_LIMIT_ITEMS.some((item) => !!dto[ITEMS[item].field]);

/**
 * 식대 · 자가운전보조금이 상한 이하인지(WHALEERP-817). 관리자 웹은 상한을 넘는 값을 받지 않으므로 이 400 은 마지막 방어다.
 * 상한을 쓸 수 없으면 그 까닭으로 400 — 임시저장은 예외로 저장한다(최저임금과 같다, 초안 저장 때 다시 본다).
 */
export function checkTaxFreeLimits(
  dto: TaxFreeAmounts,
  current: TaxFreeLimits,
  temporary = false,
): void {
  if (!needsTaxFreeLimitCheck(dto)) return;
  if ('problem' in current) {
    if (temporary) return;
    throw new BadRequestException(current.problem);
  }
  for (const item of TAX_FREE_LIMIT_ITEMS) {
    const { field, name } = ITEMS[item];
    const amount = dto[field];
    if (amount && amount > current.limits[field])
      throw new BadRequestException(
        `${name} 월 ${current.limits[field].toLocaleString('ko-KR')}원 이하로 입력하세요.`,
      );
  }
}

/** 조회 응답 모양 — 근로계약 · 급여명세서 두 창구가 같다 */
export const taxFreeLimitsResponse = (current: TaxFreeLimits) =>
  'problem' in current
    ? {
        mealAllowanceAmount: null,
        carAllowanceAmount: null,
        problem: current.problem,
      }
    : { ...current.limits, problem: null };
