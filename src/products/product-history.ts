import { randomUUID } from 'node:crypto';
import type { Prisma, ProductChangeType } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * 기초정보 변경 이력(2026-12-24) — 화면 없이 개발자가 DB 로 추적하는 기록이다. 저장 한 번에 생긴 줄은 상품 · 가격 리스트 · 가격 이력
 * 모두 같은 change_batch_id 로 묶는다. 저장마다 하나 만든다 — 서비스가, 또는 그 저장의 유일한 이력을 쓰는 함수가.
 */
export interface ChangeMeta {
  batchId: string;
  by: number;
  changedAt: Date;
}

export function changeMeta(by: number): ChangeMeta {
  return { batchId: randomUUID(), by, changedAt: new Date() };
}

/** 이력의 값 칸은 글자다 — DB 의 ::text 와 같은 모양(참 · 거짓은 true · false). */
export function textOf(value: string | number | boolean | null): string | null {
  return value === null ? null : String(value);
}

const PRODUCT_FIELDS = [
  ['productType', 'product_type'],
  ['name', 'name'],
  ['nameEn', 'name_en'],
  ['nameJa', 'name_ja'],
  ['nameZhHans', 'name_zh_hans'],
  ['nameZhHant', 'name_zh_hant'],
  ['description', 'description'],
  ['taxType', 'tax_type'],
  ['isAllStores', 'is_all_stores'],
] as const;
const SET_FIELDS = [
  ['name', 'name'],
  ['isRequired', 'is_required'],
  ['isMultiple', 'is_multiple'],
] as const;
const OPTION_FIELDS = [
  ['extraPriceAmount', 'extra_price_amount'],
  ['isPriceOverridden', 'is_price_overridden'],
  ['maxQuantity', 'max_quantity'],
  ['defaultQuantity', 'default_quantity'],
  ['isDefault', 'is_default'],
] as const;

export const PRODUCT_SNAPSHOT_SELECT = {
  productId: true,
  productCode: true,
  name: true,
  productType: true,
  nameEn: true,
  nameJa: true,
  nameZhHans: true,
  nameZhHant: true,
  description: true,
  taxType: true,
  isAllStores: true,
  isActive: true,
} as const satisfies Prisma.ProductSelect;

export interface ProductSnapshot {
  product: Prisma.ProductGetPayload<{ select: typeof PRODUCT_SNAPSHOT_SELECT }>;
  sets: {
    productOptionSetId: number;
    name: string;
    isRequired: boolean;
    isMultiple: boolean;
    isActive: boolean;
  }[];
  options: {
    productOptionId: number;
    productOptionSetId: number;
    optionProductId: number;
    optionProductName: string;
    extraPriceAmount: number;
    isPriceOverridden: boolean;
    maxQuantity: number | null;
    defaultQuantity: number | null;
    isDefault: boolean;
    isActive: boolean;
  }[];
}

/** 상품의 지금 기본 칸 · 옵션 SET(세트 구성 상품의 SET 포함) · 옵션 줄. */
export async function snapshotProduct(
  tx: Tx,
  productId: number,
): Promise<ProductSnapshot> {
  const product = await tx.product.findUniqueOrThrow({
    where: { productId },
    select: PRODUCT_SNAPSHOT_SELECT,
  });
  const sets = await tx.productOptionSet.findMany({
    where: { productId },
    orderBy: { productOptionSetId: 'asc' },
    select: {
      productOptionSetId: true,
      name: true,
      isRequired: true,
      isMultiple: true,
      isActive: true,
      productOptions: {
        orderBy: { productOptionId: 'asc' },
        select: {
          productOptionId: true,
          productOptionSetId: true,
          optionProductId: true,
          extraPriceAmount: true,
          isPriceOverridden: true,
          maxQuantity: true,
          defaultQuantity: true,
          isDefault: true,
          isActive: true,
          optionProduct: { select: { name: true } },
        },
      },
    },
  });
  return {
    product,
    sets: sets.map((s) => ({
      productOptionSetId: s.productOptionSetId,
      name: s.name,
      isRequired: s.isRequired,
      isMultiple: s.isMultiple,
      isActive: s.isActive,
    })),
    options: sets.flatMap((s) =>
      s.productOptions.map(({ optionProduct, ...o }) => ({
        ...o,
        optionProductName: optionProduct.name,
      })),
    ),
  };
}

export type ProductChangeRow = Omit<
  Prisma.ProductChangeHistoryCreateManyInput,
  'changeBatchId' | 'changedAt' | 'changedBy'
>;

/**
 * 이전 · 이후 상태를 견줘 이력 줄을 만든다. 이전이 없으면 등록이다. 바뀐 칸마다 한 줄(등록은 빈 칸이 아닌 칸마다, 사용 여부도
 * 칸 is_active 한 줄), 이후의 사용 · 미사용 전환과 삭제는 칸 이름 없는 사건 한 줄. 상품명 · 옵션 SET 이름 · 옵션 상품명은 이후 값(빠진 것은 이전 값)이다.
 */
export function productChangeRows(
  before: ProductSnapshot | null,
  after: ProductSnapshot,
): ProductChangeRow[] {
  const rows: ProductChangeRow[] = [];
  const { productId, productCode, name: productName } = after.product;
  const base = { productId, productCode, productName };
  // 사용 · 미사용 · 삭제 사건 줄 — 칸 이름 · 값 없이
  const event = { fieldName: null, beforeValue: null, afterValue: null };

  const fields = <T, K extends keyof T>(
    list: readonly (readonly [K, string])[],
    was: T | undefined,
    now: T,
    target: Omit<
      ProductChangeRow,
      'changeType' | 'productId' | 'productCode' | 'productName'
    >,
  ) => {
    for (const [key, fieldName] of list) {
      const afterValue = textOf(now[key] as string | number | boolean | null);
      const beforeValue = was
        ? textOf(was[key] as string | number | boolean | null)
        : null;
      if (beforeValue === afterValue) continue;
      rows.push({
        ...base,
        ...target,
        changeType: was ? 'UPDATE' : 'CREATE',
        fieldName,
        beforeValue,
        afterValue,
      });
    }
  };
  const activity = (
    was: { isActive: boolean } | undefined,
    now: { isActive: boolean },
    target: Omit<
      ProductChangeRow,
      'changeType' | 'productId' | 'productCode' | 'productName'
    >,
  ) => {
    if (!was) {
      // 등록은 사건이 아니라 칸 — 이관 줄(is_active)과 같은 모양
      rows.push({
        ...base,
        ...target,
        changeType: 'CREATE',
        fieldName: 'is_active',
        beforeValue: null,
        afterValue: textOf(now.isActive),
      });
      return;
    }
    if (was.isActive === now.isActive) return;
    const changeType: ProductChangeType = now.isActive
      ? 'ACTIVATE'
      : 'DEACTIVATE';
    rows.push({ ...base, ...target, ...event, changeType });
  };

  const product = { targetType: 'PRODUCT' as const };
  fields(PRODUCT_FIELDS, before?.product, after.product, product);
  activity(before?.product, after.product, product);

  const beforeSets = new Map(
    before?.sets.map((s) => [s.productOptionSetId, s]),
  );
  const afterSets = new Map(after.sets.map((s) => [s.productOptionSetId, s]));
  const setName = (id: number) =>
    afterSets.get(id)?.name ?? beforeSets.get(id)?.name ?? null;

  for (const set of before?.sets ?? [])
    if (!afterSets.has(set.productOptionSetId))
      rows.push({
        ...base,
        ...event,
        changeType: 'DELETE',
        targetType: 'OPTION_SET',
        productOptionSetId: set.productOptionSetId,
        optionSetName: set.name,
      });
  for (const set of after.sets) {
    const target = {
      targetType: 'OPTION_SET' as const,
      productOptionSetId: set.productOptionSetId,
      optionSetName: set.name,
    };
    const was = beforeSets.get(set.productOptionSetId);
    fields(SET_FIELDS, was, set, target);
    activity(was, set, target);
  }

  const afterOptions = new Set(after.options.map((o) => o.productOptionId));
  const beforeOptions = new Map(
    before?.options.map((o) => [o.productOptionId, o]),
  );
  const optionTarget = (o: ProductSnapshot['options'][number]) => ({
    targetType: 'OPTION' as const,
    productOptionSetId: o.productOptionSetId,
    optionSetName: setName(o.productOptionSetId),
    productOptionId: o.productOptionId,
    optionProductId: o.optionProductId,
    optionProductName: o.optionProductName,
  });
  for (const option of before?.options ?? [])
    if (!afterOptions.has(option.productOptionId))
      rows.push({
        ...base,
        ...optionTarget(option),
        ...event,
        changeType: 'DELETE',
      });
  for (const option of after.options) {
    const target = optionTarget(option);
    const was = beforeOptions.get(option.productOptionId);
    fields(OPTION_FIELDS, was, option, target);
    activity(was, option, target);
  }
  return rows;
}

/**
 * 옵션 SET · 옵션 줄을 건드리지 않는 저장(상태 · 적용 점포)의 이후 상태 — 상품 칸만 견주게 이전의 SET · 줄을 그대로 쓴다.
 * 이 저장은 옵션 상품 잠금을 잡지 않아, 그사이 커밋된 옵션 상품 가격 반영을 이 관리자의 변경으로 적지 않게 한다.
 */
export function productOnly(
  before: ProductSnapshot,
  after: ProductSnapshot,
): ProductSnapshot {
  return { ...after, sets: before.sets, options: before.options };
}

/** 옵션 상품 기본 가격을 따라 바뀐 옵션 줄 하나의 이력(OPTION_PRODUCT_PRICE) */
export function optionProductPriceRow(
  line: {
    productId: number;
    productCode: string;
    productName: string;
    productOptionSetId: number;
    optionSetName: string;
    productOptionId: number;
    optionProductId: number;
    optionProductName: string;
    beforeAmount: number;
    afterAmount: number;
  },
  meta: ChangeMeta,
): Prisma.ProductChangeHistoryCreateManyInput {
  const { beforeAmount, afterAmount, ...ids } = line;
  return {
    ...ids,
    changeType: 'OPTION_PRODUCT_PRICE',
    targetType: 'OPTION',
    fieldName: 'extra_price_amount',
    beforeValue: textOf(beforeAmount),
    afterValue: textOf(afterAmount),
    changeBatchId: meta.batchId,
    changedAt: meta.changedAt,
    changedBy: meta.by,
  };
}

/** 이전 · 이후를 견줘 쓴다. 쓴 줄 수를 준다. */
export async function recordProductChanges(
  tx: Tx,
  before: ProductSnapshot | null,
  after: ProductSnapshot,
  meta: ChangeMeta,
): Promise<number> {
  const rows = productChangeRows(before, after);
  if (rows.length)
    await tx.productChangeHistory.createMany({
      data: rows.map((r) => ({
        ...r,
        changeBatchId: meta.batchId,
        changedAt: meta.changedAt,
        changedBy: meta.by,
      })),
    });
  return rows.length;
}
