import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, baseInfoWrite } from '../base-info/base-info-caller';
import { adminNames } from '../common/admin-names';
import { PrismaService } from '../prisma/prisma.service';
import { kstToday } from '../staff-members/kst-date';
import {
  assertNotInUse,
  inUseStoresOfProductList,
} from '../products/list-in-use';
import { PRODUCT_LIST_NOT_FOUND } from '../products/product-lists.service';
import {
  ensureStandardLists,
  nextBaseInfoCode,
  nextBaseInfoCodes,
} from '../products/standard-lists';
import {
  categoryWrite,
  softDeleteCategoryLists,
  touchTree,
  type TreeRef,
  type Tx,
} from './category-tree';
import { pickCopiedCategories } from './category-copy';
import type {
  CopyCategoryListDto,
  CreateCategoryListDto,
  UpdateCategoryListDto,
} from './dto/category.dto';
import type {
  CategoryChildDto,
  CategoryListChoicesResponseDto,
  CategoryListsResponseDto,
  CategoryTreeResponseDto,
  CreateCategoryListResponseDto,
  SaveCategoryResponseDto,
} from './dto/category.response.dto';

export const CATEGORY_LIST_NOT_FOUND = '카테고리 리스트를 찾을 수 없습니다';
const STANDARD_CATEGORY_NOT_FOUND = '표준 카테고리를 찾을 수 없습니다';

const BY_ORDER = [
  { displayOrder: 'asc' },
  { categoryId: 'asc' },
] satisfies Prisma.CategoryOrderByWithRelationInput[];
const CHILD_SELECT = {
  categoryId: true,
  categoryCode: true,
  name: true,
  isActive: true,
  categoryProducts: {
    orderBy: [{ displayOrder: 'asc' }, { productId: 'asc' }],
    select: { productId: true },
  },
} satisfies Prisma.CategorySelect;

/**
 * 관리자 웹 「카테고리 정보 관리」(`/categories`)의 트리 조회와 카테고리 리스트. 기초정보 정책서 5장(PL-23 ~ 27)과 데모
 * master/categories · categories-list.
 *
 * 표준 카테고리는 standard() 로만 읽고, 리스트 경로에서는 404 다 — 이름을 바꾸거나 끄거나 지울 수 없다(PL-23).
 */
@Injectable()
export class CategoryListsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<CategoryListsResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const [rows, unassigned] = await Promise.all([
      this.prisma.categoryList.findMany({
        where: { bpCodeId, isStandard: false, isDeleted: false },
        orderBy: [{ createdAt: 'desc' }, { categoryListId: 'desc' }],
        select: {
          categoryListId: true,
          categoryListCode: true,
          name: true,
          isActive: true,
          productList: { select: { productListId: true, name: true } },
          _count: { select: { categories: { where: { isDeleted: false } } } },
        },
      }),
      this.unassignedCounts(bpCodeId),
    ]);
    const items = rows.map(({ _count, productList, ...row }) => ({
      ...row,
      // 표준이 아니면 상품 리스트가 늘 있다(CHECK category_lists_is_standard_product_list_id)
      productList: productList!,
      categoryCount: _count.categories,
      unassignedCount: unassigned.get(row.categoryListId) ?? 0,
    }));
    return { items, total: items.length };
  }

  async choices(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<CategoryListChoicesResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const rows = await this.prisma.productList.findMany({
      where: {
        bpCodeId,
        isStandard: false,
        isDeleted: false,
        categoryList: null,
      },
      orderBy: [{ name: 'asc' }, { productListId: 'asc' }],
      select: {
        productListId: true,
        name: true,
        isActive: true,
        productListItems: { select: { productId: true } },
      },
    });
    return {
      productLists: rows.map(({ productListItems, ...row }) => ({
        ...row,
        productIds: productListItems.map((i) => i.productId),
      })),
    };
  }

  async standard(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<CategoryTreeResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const where = { bpCodeId, isStandard: true };
    const found = await this.tree(where);
    if (found) return found;
    // 옛 코드가 만든 BP 에는 없을 수 있다(ensureStandardLists)
    await baseInfoWrite(this.prisma, 'products', bpCodeId, (tx) =>
      ensureStandardLists(tx, bpCodeId),
    );
    return orNotFound(await this.tree(where));
  }

  async detail(
    callerId: number,
    bp: TargetBpContext,
    categoryListId: number,
  ): Promise<CategoryTreeResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return orNotFound(
      await this.tree({ bpCodeId, categoryListId, isStandard: false }),
    );
  }

  /** 등록 — 분류 없이 사용 상태로. */
  async create(
    callerId: number,
    bp: TargetBpContext,
    dto: CreateCategoryListDto,
  ): Promise<CreateCategoryListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, (tx) =>
      insertList(tx, bpCodeId, dto, true, callerId),
    );
  }

  /**
   * 복사 — 분류 구조 · 사용 여부 · 순서와 리스트 상태를 그대로 옮기고 코드는 새로 딴다. 새 상품 리스트에 담지 않은 상품의 배정은
   * 빠진다(PL-25, 2026-12-14 사용자 결정). 점포의 분류 사용 설정은 옮기지 않는다 — 점포가 정하는 값이다.
   * `categoryIds` 를 보내면 체크한 분류만 옮긴다(pickCopiedCategories, 2026-12-30 사용자 요청).
   */
  copy(
    callerId: number,
    bp: TargetBpContext,
    sourceId: number,
    dto: CopyCategoryListDto,
  ): Promise<CreateCategoryListResponseDto> {
    return this.write(
      callerId,
      bp,
      sourceId,
      undefined,
      (tx, { bpCodeId, isActive }) =>
        copyInto(tx, { bpCodeId, sourceId, isActive, dto, callerId }),
    );
  }

  /**
   * 표준 카테고리를 새 카테고리 리스트로 복사한다(2026-12-30 사용자 요청) — 규칙은 리스트 복사와 같고, 새 리스트는 사용
   * 상태로 만든다. 표준 카테고리 자체는 바뀌지 않는다.
   */
  async copyStandard(
    callerId: number,
    bp: TargetBpContext,
    dto: CopyCategoryListDto,
  ): Promise<CreateCategoryListResponseDto> {
    // 옛 코드가 만든 BP 에는 표준이 없을 수 있다 — standard() 처럼 먼저 만든다(ensureStandardLists)
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const hasStandard = await this.prisma.categoryList.count({
      where: { bpCodeId, isStandard: true },
    });
    if (!hasStandard)
      await baseInfoWrite(this.prisma, 'products', bpCodeId, (tx) =>
        ensureStandardLists(tx, bpCodeId),
      );
    const target = {
      where: { isStandard: true },
      updatedAt: undefined,
      notFound: STANDARD_CATEGORY_NOT_FOUND,
    };
    return categoryWrite(this.prisma, callerId, bp, target, (tx, source) =>
      copyInto(tx, {
        bpCodeId: source.bpCodeId,
        sourceId: source.categoryListId,
        isActive: true,
        dto,
        callerId,
      }),
    );
  }

  update(
    callerId: number,
    bp: TargetBpContext,
    categoryListId: number,
    { name, isActive, updatedAt }: UpdateCategoryListDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.write(
      callerId,
      bp,
      categoryListId,
      updatedAt,
      async (tx, list) => {
        // 미사용으로 바꿀 때만 — 이미 미사용이면 이름만 고쳐도 된다
        if (!isActive && list.isActive)
          await assertUnused(tx, list.productListId, '미사용으로 바꿀');
        await assertNameFree(tx, list.bpCodeId, name, categoryListId);
        return touchTree(tx, categoryListId, callerId, { name, isActive });
      },
    );
  }

  /**
   * 삭제 — 지움 표시만 하고 분류 · 배정 · 점포 분류 사용 설정은 유지한다(softDeleteCategoryLists — 점포 상품 관리의 지난 일자에
   * 보인다, 2026-12-30 사용자 결정. 그 전에는 실제로 지웠다, PL-27). 상품 리스트와 상품은 남는다. 연결된 상품 리스트를 점포 상품
   * 관리에서 쓰는 점포(끝나지 않은 기본 · 기간 줄)가 있으면 409 `LIST_IN_USE_BY_STORES` 다.
   */
  remove(
    callerId: number,
    bp: TargetBpContext,
    categoryListId: number,
    updatedAt?: string,
  ): Promise<void> {
    return this.write(
      callerId,
      bp,
      categoryListId,
      updatedAt,
      async (tx, list) => {
        await assertUnused(tx, list.productListId, '삭제할');
        await softDeleteCategoryLists(tx, { categoryListId }, callerId);
      },
    );
  }

  private write<T>(
    callerId: number,
    bp: TargetBpContext,
    categoryListId: number,
    updatedAt: string | undefined,
    work: (tx: Tx, list: TreeRef) => Promise<T>,
  ): Promise<T> {
    const target = {
      where: { categoryListId, isStandard: false },
      updatedAt,
      notFound: CATEGORY_LIST_NOT_FOUND,
    };
    return categoryWrite(this.prisma, callerId, bp, target, work);
  }

  /** updatedAt 을 분류보다 먼저 읽는다 — 그 사이 바뀌면 다음 저장이 409 가 될 뿐, 낡은 트리에 새 updatedAt 이 붙지 않는다. */
  private async tree(where: {
    bpCodeId: number;
    isStandard: boolean;
    categoryListId?: number;
  }): Promise<CategoryTreeResponseDto | null> {
    const list = await this.prisma.categoryList.findFirst({
      where: { ...where, isDeleted: false },
      select: {
        categoryListId: true,
        categoryListCode: true,
        name: true,
        isActive: true,
        updatedAt: true,
        updatedBy: true,
        productList: { select: { productListId: true, name: true } },
      },
    });
    if (!list) return null;
    const { updatedBy, productList, ...rest } = list;
    const [rows, products, names, inUseStores] = await Promise.all([
      this.prisma.category.findMany({
        where: {
          categoryListId: list.categoryListId,
          depth: 1,
          isDeleted: false,
        },
        orderBy: BY_ORDER,
        select: {
          ...CHILD_SELECT,
          children: {
            where: { isDeleted: false },
            orderBy: BY_ORDER,
            select: CHILD_SELECT,
          },
        },
      }),
      this.prisma.product.findMany({
        where: {
          bpCodeId: where.bpCodeId,
          ...(productList && {
            productListItems: {
              some: { productListId: productList.productListId },
            },
          }),
        },
        orderBy: { productId: 'asc' },
        select: {
          productId: true,
          productCode: true,
          name: true,
          isActive: true,
        },
      }),
      adminNames(this.prisma, [updatedBy]),
      // 표준 카테고리는 끄거나 지울 수 없어 묻지 않는다(빈 목록)
      inUseStoresOfProductList(
        this.prisma,
        productList?.productListId ?? null,
        kstToday(),
      ),
    ]);
    const categories = rows.map(({ children, ...row }) => ({
      ...childOf(row),
      children: children.map(childOf),
    }));
    // 쓰는 분류 = 그 분류와 상위 분류가 모두 사용 중(product-parts 의 USED_CATEGORY 와 같은 판정)
    const assigned = new Set(
      categories
        .filter((c) => c.isActive)
        .flatMap((c) => [c, ...c.children.filter((child) => child.isActive)])
        .flatMap((c) => c.productIds),
    );
    return {
      ...rest,
      productList,
      categories,
      products: products.map((p) => ({
        ...p,
        isUnassigned: !assigned.has(p.productId),
      })),
      inUseStores,
      updatedByName: names.get(updatedBy) ?? null,
    };
  }

  /** 리스트마다 미배정 상품 수 — tree() 의 isUnassigned 와 같은 판정. */
  private async unassignedCounts(
    bpCodeId: number,
  ): Promise<Map<number, number>> {
    const rows = await this.prisma.$queryRaw<{ id: number; count: number }[]>`
      SELECT l."category_list_id" AS "id", count(*)::int AS "count"
        FROM "category_lists" l JOIN "product_list_items" i USING ("product_list_id")
       WHERE l."bp_code_id" = ${bpCodeId} AND NOT EXISTS (
         SELECT 1 FROM "category_products" cp
           JOIN "categories" c USING ("category_id")
           LEFT JOIN "categories" p ON p."category_id" = c."parent_category_id"
          -- 1단계를 지우면 2단계도 함께 지움 표시하므로 상위의 is_deleted 는 보지 않는다
          WHERE cp."product_id" = i."product_id" AND c."category_list_id" = l."category_list_id"
            AND c."is_active" AND NOT c."is_deleted" AND p."is_active" IS NOT FALSE)
       GROUP BY 1`;
    return new Map(rows.map((r) => [r.id, r.count]));
  }
}

function childOf({
  categoryProducts,
  ...row
}: Prisma.CategoryGetPayload<{
  select: typeof CHILD_SELECT;
}>): CategoryChildDto {
  return { ...row, productIds: categoryProducts.map((p) => p.productId) };
}

function orNotFound<T>(row: T | null): T {
  if (!row) throw new NotFoundException(CATEGORY_LIST_NOT_FOUND);
  return row;
}

/** 카테고리 리스트를 쓰는 점포 = 연결된 상품 리스트를 쓰는 점포. 있으면 409 `LIST_IN_USE_BY_STORES`. */
async function assertUnused(
  tx: Tx,
  productListId: number | null,
  action: '미사용으로 바꿀' | '삭제할',
): Promise<void> {
  const stores = await inUseStoresOfProductList(tx, productListId, kstToday());
  assertNotInUse(
    stores,
    `점포 ${stores.length}곳이 점포 상품 관리에서 쓰는 상품 리스트의 카테고리 리스트라 ${action} 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.`,
  );
}

/** 리스트명은 BP 안에서 글자 그대로 겹치지 않는다(2026-12-15 사용자 결정). */
async function assertNameFree(
  tx: Tx,
  bpCodeId: number,
  name: string,
  exceptId?: number,
): Promise<void> {
  const taken = await tx.categoryList.count({
    where: {
      bpCodeId,
      name,
      isDeleted: false,
      categoryListId: { not: exceptId },
    },
  });
  if (taken) throw new ConflictException('이미 있는 리스트명입니다.');
}

/** 상품 리스트 하나에 카테고리 리스트 하나다(PL-25). 표준 상품 리스트는 표준 카테고리를 쓰므로 붙이지 않는다. */
async function insertList(
  tx: Tx,
  bpCodeId: number,
  { name, productListId }: CreateCategoryListDto,
  isActive: boolean,
  callerId: number,
): Promise<CreateCategoryListResponseDto> {
  const productList = await tx.productList.findFirst({
    where: { productListId, bpCodeId, isStandard: false, isDeleted: false },
    select: { categoryList: { select: { categoryListId: true } } },
  });
  if (!productList) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
  // 표준 카테고리가 아직 없는 BP 면 먼저 만든다 — 그 이름을 리스트가 차지하면 표준 행을 만들 수 없어 상품 등록까지 막힌다
  await ensureStandardLists(tx, bpCodeId);
  await assertNameFree(tx, bpCodeId, name);
  if (productList.categoryList)
    throw new ConflictException(
      '이미 카테고리 리스트가 있는 상품 리스트입니다. 다른 상품 리스트를 선택해 주세요.',
    );
  return tx.categoryList.create({
    data: {
      bpCodeId,
      productListId,
      categoryListCode: await nextBaseInfoCode(tx, bpCodeId, 'CT'),
      name,
      isActive,
      createdBy: callerId,
      updatedBy: callerId,
    },
    select: { categoryListId: true, updatedAt: true },
  });
}

/** 새 리스트를 만들고 원본의 분류를 옮긴다 — 표준 카테고리 복사와 리스트 복사가 함께 쓴다. */
async function copyInto(
  tx: Tx,
  {
    bpCodeId,
    sourceId,
    isActive,
    dto,
    callerId,
  }: {
    bpCodeId: number;
    sourceId: number;
    isActive: boolean;
    dto: CopyCategoryListDto;
    callerId: number;
  },
): Promise<CreateCategoryListResponseDto> {
  // 체크한 분류를 리스트를 만들기 전에 본다 — 원본에 없는 ID 면 이름 · 상품 리스트 409 보다 먼저 400 이다
  const rows = pickCopiedCategories(
    await sourceCategories(tx, sourceId),
    dto.categoryIds,
  );
  const created = await insertList(tx, bpCodeId, dto, isActive, callerId);
  await copyCategories(tx, {
    bpCodeId,
    rows,
    categoryListId: created.categoryListId,
    productListId: dto.productListId,
    callerId,
  });
  return created;
}

/** 원본 리스트의 분류 — 1단계가 앞, 같은 단계 안에서는 순서대로 */
function sourceCategories(tx: Tx, sourceId: number) {
  return tx.category.findMany({
    where: { categoryListId: sourceId, isDeleted: false },
    orderBy: [{ depth: 'asc' }, ...BY_ORDER],
    select: {
      categoryId: true,
      parentCategoryId: true,
      depth: true,
      name: true,
      isActive: true,
      displayOrder: true,
    },
  });
}

/** 분류를 새 리스트로 옮겨 적고, 새 상품 리스트에 담긴 상품의 배정만 따라오게 한다. */
async function copyCategories(
  tx: Tx,
  {
    bpCodeId,
    rows,
    categoryListId,
    productListId,
    callerId,
  }: {
    bpCodeId: number;
    rows: Awaited<ReturnType<typeof sourceCategories>>;
    categoryListId: number;
    productListId: number;
    callerId: number;
  },
): Promise<void> {
  if (!rows.length) return;
  const codes = await nextBaseInfoCodes(tx, bpCodeId, 'CL', rows.length);
  const sources = rows.map((row, i) => ({ ...row, categoryCode: codes[i] }));
  const newIds = new Map<number, number>();
  // 1단계를 먼저 넣어야 2단계가 새 상위 ID 를 가리킬 수 있다
  for (const depth of [1, 2]) {
    const batch = sources.filter((s) => s.depth === depth);
    const inserted = await tx.category.createManyAndReturn({
      data: batch.map((s) => ({
        categoryListId,
        parentCategoryId: s.parentCategoryId && newIds.get(s.parentCategoryId)!,
        depth,
        categoryCode: s.categoryCode,
        name: s.name,
        isActive: s.isActive,
        displayOrder: s.displayOrder,
        createdBy: callerId,
        updatedBy: callerId,
      })),
      select: { categoryId: true, categoryCode: true },
    });
    const idOf = new Map(inserted.map((c) => [c.categoryCode, c.categoryId]));
    for (const s of batch) newIds.set(s.categoryId, idOf.get(s.categoryCode)!);
  }
  const assigned = await tx.categoryProduct.findMany({
    where: {
      categoryId: { in: [...newIds.keys()] },
      product: { productListItems: { some: { productListId } } },
    },
    select: { categoryId: true, productId: true, displayOrder: true },
  });
  await tx.categoryProduct.createMany({
    data: assigned.map((a) => ({
      ...a,
      categoryId: newIds.get(a.categoryId)!,
      createdBy: callerId,
    })),
  });
}
