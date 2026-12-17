import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  findDuplicate,
  insertOptionProduct,
} from '../option-products/option-products.service';
import type {
  SaveProductDto,
  SaveProductOptionDto,
  SaveProductOptionSetDto,
  TargetStoresDto,
} from './dto/product.dto';
import { resolveStores } from './product-parts';
import { isDefaultOption, isPriceOverridden } from './product-rules';

type Tx = Prisma.TransactionClient;

/** 저장하는 상품 — products 잠금 안이다. saveBadges · saveComposition 은 lockForSave(products.service)까지 잡고 부른다. */
export interface SaveContext {
  tx: Tx;
  bpCodeId: number;
  productId: number;
  by: number;
}

const RELOAD = '화면을 다시 불러온 뒤 저장해 주세요.';

/** 세트 상품에 넣은 상품은 지우거나 세트로 바꿀 수 없다(PL-46 — 세트 안에 세트는 없다). */
export async function assertNotInSet(
  tx: Tx,
  productId: number,
  action: string,
): Promise<void> {
  const count = await tx.product.count({
    where: { components: { some: { componentProductId: productId } } },
  });
  if (count)
    throw new ConflictException(
      `세트 상품 ${count}개에 연결된 상품입니다. 세트에서 먼저 빼야 ${action}.`,
    );
}

/** 표준 카테고리의 배정. 이미 배정한 분류는 미사용이 되었어도 그대로 두고, 새로 고른 것만 검사해 맨 뒤에 붙인다. */
export async function saveCategories(
  { tx, bpCodeId, productId, by }: SaveContext,
  categoryIds: number[],
): Promise<void> {
  const standard = { categoryList: { bpCodeId, isStandard: true } };
  const before = await tx.categoryProduct.findMany({
    where: { productId, category: standard },
    select: { categoryId: true },
  });
  const { added, dropped } = diff(
    before.map((c) => c.categoryId),
    categoryIds,
  );
  if (!dropped.length && !added.length) return;
  // 카테고리 화면은 분류의 배정 상품을 통째로 보낸다 — 열어 둔 화면이 이 변경을 되돌리지 않게 트리의 수정일시를 올린다
  await tx.categoryList.updateMany({
    where: standard.categoryList,
    data: { updatedBy: by },
  });
  if (dropped.length)
    await tx.categoryProduct.deleteMany({
      where: { productId, categoryId: { in: dropped } },
    });
  if (!added.length) return;
  const rows = await tx.category.findMany({
    where: { ...standard, categoryId: { in: added } },
    select: {
      name: true,
      isActive: true,
      parentCategory: { select: { isActive: true } },
      _count: { select: { children: true } },
    },
  });
  if (rows.length !== added.length)
    throw new BadRequestException(
      `고를 수 없는 카테고리가 있습니다. ${RELOAD}`,
    );
  if (rows.some((c) => c._count.children > 0))
    throw new BadRequestException('카테고리 2단계를 선택해 주세요.');
  const unused = rows.find(
    (c) => !c.isActive || c.parentCategory?.isActive === false,
  );
  if (unused)
    throw new ConflictException(
      `「${unused.name}」 카테고리는 미사용이라 새로 고를 수 없습니다. ${RELOAD}`,
    );
  const last = await tx.categoryProduct.groupBy({
    by: ['categoryId'],
    where: { categoryId: { in: added } },
    _max: { displayOrder: true },
  });
  const lastOf = new Map(last.map((g) => [g.categoryId, g._max.displayOrder]));
  await tx.categoryProduct.createMany({
    data: added.map((categoryId) => ({
      categoryId,
      productId,
      displayOrder: (lastOf.get(categoryId) ?? 0) + 1,
      createdBy: by,
    })),
  });
}

/** 상품 뱃지. 이미 단 비활성 뱃지는 남고, 새로는 활성만 단다(PL-48). */
export async function saveBadges(
  { tx, bpCodeId, productId, by }: SaveContext,
  badgeIds: number[],
): Promise<void> {
  const before = await tx.productBadgeMapping.findMany({
    where: { productId },
    select: { productBadgeId: true },
  });
  const { added, dropped } = diff(
    before.map((b) => b.productBadgeId),
    badgeIds,
  );
  if (dropped.length)
    await tx.productBadgeMapping.deleteMany({
      where: { productId, productBadgeId: { in: dropped } },
    });
  if (!added.length) return;
  const rows = await tx.productBadge.findMany({
    where: { bpCodeId, isDeleted: false, productBadgeId: { in: added } },
    select: { name: true, isActive: true },
  });
  if (rows.length !== added.length)
    throw new BadRequestException(
      `고를 수 없는 상품 뱃지가 있습니다. ${RELOAD}`,
    );
  const inactive = rows.find((b) => !b.isActive);
  if (inactive)
    throw new ConflictException(
      `「${inactive.name}」 뱃지는 비활성이라 새로 고를 수 없습니다. ${RELOAD}`,
    );
  await tx.productBadgeMapping.createMany({
    data: added.map((productBadgeId) => ({
      productId,
      productBadgeId,
      createdBy: by,
    })),
  });
}

/** 대상 점포. 전체면 매핑을 모두 지운다(폐점 포함). 고른 점포면 폐점한 점포의 매핑은 보내지 않아도 남긴다(PL-3). */
export async function saveStores(
  { tx, bpCodeId, productId, by }: SaveContext,
  { isAllStores, storeIds }: TargetStoresDto,
): Promise<void> {
  if (isAllStores) {
    await tx.productStoreMapping.deleteMany({ where: { productId } });
    return;
  }
  const before = await tx.productStoreMapping.findMany({
    where: { productId },
    select: {
      storeId: true,
      store: { select: { storeStatusCode: true, isDeleted: true } },
    },
  });
  const { added, dropped, isEmptied } = await resolveStores(
    tx,
    bpCodeId,
    before,
    storeIds,
  );
  if (isEmptied) throw new BadRequestException('대상 점포를 골라 주세요.');
  if (dropped.length)
    await tx.productStoreMapping.deleteMany({
      where: { productId, storeId: { in: dropped } },
    });
  if (added.length)
    await tx.productStoreMapping.createMany({
      data: added.map((storeId) => ({ productId, storeId, createdBy: by })),
    });
}

/**
 * 세트 구성과 옵션 묶음. 보낸 것이 전부다 — 빠진 줄은 지운다. 남는 줄은 지웠다 만들지 않고 고친다: 점포가 옵션마다 정한 품절 ·
 * 노출이 product_option_id 에 걸려 있다. 옵션 줄은 묶음 안의 옵션 상품으로 짝짓는다(한 묶음에 같은 옵션은 하나뿐이다).
 */
export async function saveComposition(
  ctx: SaveContext,
  dto: Pick<SaveProductDto, 'components' | 'optionSets'>,
): Promise<void> {
  const { tx, productId, by } = ctx;
  await assertComponentProducts(
    ctx,
    dto.components.map((c) => c.componentProductId),
  );
  const beforeComponents = await tx.productComponent.findMany({
    where: { productId },
    select: {
      productComponentId: true,
      componentProductId: true,
      displayOrder: true,
    },
  });
  const componentById = new Map(
    beforeComponents.map((c) => [c.productComponentId, c]),
  );
  const beforeSets = await tx.productOptionSet.findMany({
    where: { productId },
    include: { productOptions: true },
  });
  const setById = new Map(beforeSets.map((s) => [s.productOptionSetId, s]));

  // 1. 보낸 ID 가 이 상품의 그 자리 것인지 — 남의 줄을 고치거나 다른 연결 상품으로 옮기지 못하게
  for (const c of dto.components)
    if (
      c.productComponentId !== undefined &&
      componentById.get(c.productComponentId)?.componentProductId !==
        c.componentProductId
    )
      throw new BadRequestException(`없는 연결 상품 줄입니다. ${RELOAD}`);
  const bundles: { componentId?: number; sets: SaveProductOptionSetDto[] }[] = [
    { sets: dto.optionSets },
    ...dto.components.map((c) => ({
      componentId: c.productComponentId,
      sets: c.optionSets,
    })),
  ];
  for (const [i, { componentId, sets }] of bundles.entries())
    for (const { productOptionSetId: id } of sets) {
      if (id === undefined) continue;
      const set = setById.get(id);
      const isHere =
        i === 0
          ? set?.productComponentId === null
          : set?.productComponentId === componentId;
      if (!set || !isHere)
        throw new BadRequestException(`없는 옵션 묶음입니다. ${RELOAD}`);
    }

  // 2. 옵션 상품 정하기 — 새 이름은 여기서 등록한다
  const resolve = await optionResolver(
    ctx,
    bundles.flatMap((b) => b.sets),
  );
  const plans: SetPlan[][] = [];
  for (const { sets } of bundles) {
    const planned: SetPlan[] = [];
    for (const set of sets) {
      const before = setById.get(set.productOptionSetId ?? 0);
      planned.push({
        set,
        before,
        lines: await planLines(set, before, resolve),
      });
    }
    plans.push(planned);
  }

  // 3. 빠진 줄 지우기 — 외래키가 모두 RESTRICT 라 바깥부터
  const keptSets = new Set(
    bundles.flatMap((b) => b.sets.map((s) => s.productOptionSetId)),
  );
  const droppedSets = beforeSets.filter(
    (s) => !keptSets.has(s.productOptionSetId),
  );
  const keptOptions = new Set(
    plans
      .flat()
      .flatMap((p) => p.lines.map((l) => l.before?.productOptionId ?? 0)),
  );
  await deleteOptions(
    tx,
    beforeSets
      .flatMap((s) => s.productOptions.map((o) => o.productOptionId))
      .filter((id) => !keptOptions.has(id)),
  );
  await tx.productOptionSet.deleteMany({
    where: {
      productOptionSetId: { in: droppedSets.map((s) => s.productOptionSetId) },
    },
  });
  const keptComponents = new Set(
    dto.components.map((c) => c.productComponentId),
  );
  await tx.productComponent.deleteMany({
    where: {
      productComponentId: {
        in: [...componentById.keys()].filter((id) => !keptComponents.has(id)),
      },
    },
  });

  // 4. 남는 줄을 고치고 새 줄을 넣는다
  await saveSets(ctx, null, plans[0]);
  for (const [i, c] of dto.components.entries()) {
    const displayOrder = i + 1;
    let componentId = c.productComponentId;
    if (componentId === undefined) {
      const { componentProductId } = c;
      ({ productComponentId: componentId } = await tx.productComponent.create({
        data: { productId, componentProductId, displayOrder, createdBy: by },
        select: { productComponentId: true },
      }));
    } else if (componentById.get(componentId)?.displayOrder !== displayOrder)
      await tx.productComponent.update({
        where: { productComponentId: componentId },
        data: { displayOrder },
      });
    await saveSets(ctx, componentId, plans[i + 1]);
  }
}

type SetRow = Prisma.ProductOptionSetGetPayload<{
  include: { productOptions: true };
}>;
interface LinePlan {
  before: SetRow['productOptions'][number] | undefined;
  data: {
    optionProductId: number;
    extraPriceAmount: number;
    isPriceOverridden: boolean;
    maxQuantity: number | null;
    defaultQuantity: number | null;
    isDefault: boolean;
    displayOrder: number;
    isActive: boolean;
  };
}
interface SetPlan {
  set: SaveProductOptionSetDto;
  before: SetRow | undefined;
  lines: LinePlan[];
}
interface Option {
  optionProductId: number;
  name: string;
  extraPriceAmount: number;
  isActive: boolean;
}
const OPTION_SELECT = {
  optionProductId: true,
  name: true,
  extraPriceAmount: true,
  isActive: true,
} as const;
type ResolveOption = (line: SaveProductOptionDto) => Promise<Option>;

async function assertComponentProducts(
  { tx, bpCodeId, productId }: SaveContext,
  ids: number[],
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return;
  const count = await tx.product.count({
    where: {
      bpCodeId,
      productType: 'SINGLE',
      productId: { in: wanted, not: productId },
    },
  });
  if (count !== wanted.length)
    throw new BadRequestException(
      `세트에는 다른 단일 상품만 넣을 수 있습니다. ${RELOAD}`,
    );
}

/** 옵션 줄 → 옵션 상품. 새 이름은 같은 이름(공백 · 대소문자를 뺀)이 있으면 그것을 쓰고, 없으면 활성으로 등록한다. */
async function optionResolver(
  { tx, bpCodeId, by }: SaveContext,
  sets: SaveProductOptionSetDto[],
): Promise<ResolveOption> {
  const ids = sets.flatMap((s) =>
    s.options.flatMap((o) => o.optionProductId ?? []),
  );
  const rows = await tx.optionProduct.findMany({
    where: { bpCodeId, isDeleted: false, optionProductId: { in: ids } },
    select: OPTION_SELECT,
  });
  const byId = new Map(rows.map((o) => [o.optionProductId, o]));
  const find = async (id: number) => {
    const known = byId.get(id);
    if (known) return known;
    const row = await tx.optionProduct.findUniqueOrThrow({
      where: { optionProductId: id },
      select: OPTION_SELECT,
    });
    byId.set(id, row);
    return row;
  };
  return async ({ optionProductId, newOptionName, extraPriceAmount }) => {
    if (newOptionName !== undefined) {
      const same = await findDuplicate(tx, bpCodeId, newOptionName);
      if (same) return find(same.optionProductId);
      const made = await insertOptionProduct(tx, bpCodeId, by, {
        name: newOptionName,
        extraPriceAmount: extraPriceAmount ?? 0,
        isActive: true,
      });
      return find(made.optionProductId);
    }
    const option = byId.get(optionProductId ?? 0);
    if (!option)
      throw new BadRequestException(`고를 수 없는 옵션이 있습니다. ${RELOAD}`);
    return option;
  };
}

async function planLines(
  set: SaveProductOptionSetDto,
  before: SetRow | undefined,
  resolve: ResolveOption,
): Promise<LinePlan[]> {
  const lines: LinePlan[] = [];
  const seen = new Set<number>();
  for (const [i, line] of set.options.entries()) {
    const option = await resolve(line);
    const { optionProductId } = option;
    if (seen.has(optionProductId))
      throw new BadRequestException(
        `「${set.name}」 묶음에 같은 옵션이 두 번 들어 있습니다.`,
      );
    seen.add(optionProductId);
    const row = before?.productOptions.find(
      (o) => o.optionProductId === optionProductId,
    );
    if (!row && !option.isActive)
      throw new ConflictException(
        `「${option.name}」은(는) 비활성 옵션 상품이라 「${set.name}」 묶음에 새로 넣을 수 없습니다. 옵션 상품 관리에서 활성으로 바꿔 주세요.`,
      );
    const { extraPriceAmount = option.extraPriceAmount } = line;
    lines.push({
      before: row,
      data: {
        optionProductId,
        extraPriceAmount,
        // 가격을 빼고 보냈으면 기본 추가 가격을 따르겠다는 뜻이다
        isPriceOverridden:
          line.extraPriceAmount !== undefined &&
          isPriceOverridden(
            extraPriceAmount,
            option.extraPriceAmount,
            row ?? null,
          ),
        maxQuantity: line.maxQuantity ?? null,
        defaultQuantity: line.defaultQuantity ?? null,
        isDefault: isDefaultOption(line),
        displayOrder: i + 1,
        isActive: line.isActive,
      },
    });
  }
  return lines;
}

async function saveSets(
  { tx, productId, by }: SaveContext,
  productComponentId: number | null,
  plans: SetPlan[],
): Promise<void> {
  for (const [i, { set, before, lines }] of plans.entries()) {
    const data = {
      name: set.name,
      isRequired: set.isRequired,
      isMultiple: set.isMultiple,
      isActive: set.isActive,
      displayOrder: i + 1,
    };
    let setId = before?.productOptionSetId;
    if (setId === undefined)
      ({ productOptionSetId: setId } = await tx.productOptionSet.create({
        data: {
          ...data,
          productId,
          productComponentId,
          createdBy: by,
          updatedBy: by,
        },
        select: { productOptionSetId: true },
      }));
    else if (before && !sameValues(before, data))
      await tx.productOptionSet.update({
        where: { productOptionSetId: setId },
        data: { ...data, updatedBy: by },
      });
    // 기본 선택이 묶음마다 하나라는 제약은 커밋할 때 본다 — 옛 줄을 끄기 전에 새 줄을 켜도 된다.
    for (const line of lines)
      if (line.before && !sameValues(line.before, line.data))
        await tx.productOption.update({
          where: { productOptionId: line.before.productOptionId },
          data: { ...line.data, updatedBy: by },
        });
    const fresh = lines.filter((l) => !l.before);
    if (fresh.length)
      await tx.productOption.createMany({
        data: fresh.map((l) => ({
          ...l.data,
          productOptionSetId: setId,
          createdBy: by,
          updatedBy: by,
        })),
      });
  }
}

/** 옵션 줄과, 점포가 그 줄에 정한 품절 · 서비스별 판매 설정을 함께 지운다. */
async function deleteOptions(tx: Tx, ids: number[]): Promise<void> {
  if (!ids.length) return;
  const where = { productOptionId: { in: ids } };
  await tx.storeProductServiceSetting.deleteMany({
    where: { storeProductSetting: where },
  });
  await tx.storeProductSetting.deleteMany({ where });
  await tx.productOption.deleteMany({ where });
}

function sameValues<T extends object>(before: T, data: Partial<T>): boolean {
  return (Object.keys(data) as (keyof T)[]).every(
    (key) => before[key] === data[key],
  );
}

function diff(before: number[], after: number[]) {
  return {
    added: after.filter((id) => !before.includes(id)),
    dropped: before.filter((id) => !after.includes(id)),
  };
}
