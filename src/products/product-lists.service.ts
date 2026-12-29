import { rewriteSchedules } from '../store-products/schedule-history';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, baseInfoWrite } from '../base-info/base-info-caller';
import { deleteCategories, unassignProduct } from '../categories/category-tree';
import { adminNames } from '../common/admin-names';
import {
  recordPriceListsDeleted,
  recordReferencesCleared,
} from '../prices/price-history';
import { PrismaService } from '../prisma/prisma.service';
import { kstToday } from '../staff-members/kst-date';
import type {
  AddProductListProductsDto,
  CreateProductListDto,
  ListProductListProductsQueryDto,
  ListProductListsQueryDto,
  UpdateProductListDto,
  UpdateProductListStoresDto,
} from './dto/product-list.dto';
import type {
  AddProductListProductsResponseDto,
  CreateProductListResponseDto,
  ProductInProductListDto,
  ProductListDetailResponseDto,
  ProductListPageResponseDto,
  ProductListProductPageResponseDto,
} from './dto/product-list.response.dto';
import type { UpdateProductResponseDto } from './dto/product.response.dto';
import {
  assertFresh,
  editableList,
  PRODUCT_LIST_NOT_FOUND,
  categoriesOf,
  CATEGORY_SELECT,
  deletePriceLines,
  idsMatching,
  LIVE_STORE,
  PRICE_LIST_SELECT,
  priceListOf,
  PRODUCT_NOT_FOUND,
  resolveStores,
  STORE_SELECT,
  tabCounts,
  USED_CATEGORY,
} from './product-parts';
import {
  assertNotInUse,
  inUseStoresOfProductList,
  scheduledStoresOfProductList,
} from './list-in-use';
import { changeMeta } from './product-history';
import { ensureStandardLists } from './standard-lists';

type Tx = Prisma.TransactionClient;

export { PRODUCT_LIST_NOT_FOUND };

const CATEGORY_LIST_SELECT = {
  select: { categoryListId: true, name: true },
} as const;
/** 이 가격 리스트를 고른 점포 */
const CHOSEN_BY = {
  where: LIVE_STORE,
  select: { store: { select: { storeId: true, name: true } } },
} as const;

/**
 * 관리자 웹 「상품 정보 관리 › 상품 리스트」(`/products` 의 둘째 탭). 기초정보 정책서 5장과 데모 master/product-lists.
 *
 * 표준 상품 리스트(모든 상품이 늘 담기고 늘 활성)는 여기서 보이지도 고쳐지지도 않는다 — 404 다(정책서 3장 · PL-38).
 */
@Injectable()
export class ProductListsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
    query: ListProductListsQueryDto,
  ): Promise<ProductListPageResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const { page, pageSize, keyword, isActive } = query;
    const where: Prisma.ProductListWhereInput = {
      ...editableList(bpCodeId),
      ...(isActive !== undefined && { isActive }),
      ...(keyword && {
        productListId: {
          in: await idsMatching(
            this.prisma,
            bpCodeId,
            keyword,
            'product_lists',
          ),
        },
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.productList.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { productListId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          productListId: true,
          name: true,
          isActive: true,
          updatedAt: true,
          updatedBy: true,
          categoryList: CATEGORY_LIST_SELECT,
          priceLists: {
            where: { isDeleted: false },
            select: { priceListType: true },
          },
          _count: {
            select: {
              productListItems: true,
              storeProductLists: { where: LIVE_STORE },
            },
          },
        },
      }),
      this.prisma.productList.count({ where }),
    ]);
    const [counts, names] = await Promise.all([
      tabCounts(this.prisma, bpCodeId),
      adminNames(
        this.prisma,
        rows.map((r) => r.updatedBy),
      ),
    ]);
    const items = rows.map(({ priceLists, updatedBy, _count, ...row }) => {
      const general = priceLists.filter((p) => p.priceListType === 'GENERAL');
      return {
        ...row,
        productCount: _count.productListItems,
        generalPriceListCount: general.length,
        promotionPriceListCount: priceLists.length - general.length,
        storeCount: _count.storeProductLists,
        updatedByName: names.get(updatedBy) ?? null,
      };
    });
    return { items, total, counts };
  }

  async detail(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
  ): Promise<ProductListDetailResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const row = await this.prisma.productList.findFirst({
      where: { ...editableList(bpCodeId), productListId },
      select: {
        name: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        updatedBy: true,
        categoryList: CATEGORY_LIST_SELECT,
        productListItems: {
          orderBy: ITEM_ORDER,
          select: itemSelect(productListId),
        },
        priceLists: {
          where: { isDeleted: false },
          orderBy: { priceListId: 'asc' },
          select: {
            ...PRICE_LIST_SELECT,
            generalSchedules: CHOSEN_BY,
            promotionSchedules: CHOSEN_BY,
          },
        },
        storeProductLists: {
          where: LIVE_STORE,
          orderBy: [{ store: { name: 'asc' } }, { storeId: 'asc' }],
          select: {
            store: { select: { ...STORE_SELECT, storeStatusCode: true } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
    const [names, inUseStores] = await Promise.all([
      adminNames(this.prisma, [row.updatedBy]),
      inUseStoresOfProductList(this.prisma, productListId),
    ]);
    const products = row.productListItems.map((item) =>
      lineOf(item, row.categoryList !== null),
    );
    return {
      productListId,
      name: row.name,
      isActive: row.isActive,
      products,
      productCount: products.length,
      unassignedCount: products.filter((p) => p.isUnassigned).length,
      categoryList: row.categoryList,
      priceLists: row.priceLists.map((p) => ({
        ...priceListOf(p),
        // 한 점포가 여러 기간에 걸었으면 한 번만
        storeNames: [
          ...new Map(
            [...p.generalSchedules, ...p.promotionSchedules].map((s) => [
              s.store.storeId,
              s.store.name,
            ]),
          ).values(),
        ],
      })),
      stores: row.storeProductLists.map((m) => m.store),
      inUseStores,
      // 폐점 점포만 남았으면 지울 수 있다 — 쓰는 점포가 아니다
      isDeletable: inUseStores.length === 0,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      updatedByName: names.get(row.updatedBy) ?? null,
    };
  }

  /** 담은 상품 쪽 조회 — 줄은 상세의 products 와 같고 차례도 같다(최근에 넣은 것이 위). */
  async products(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    {
      keyword,
      unassignedOnly,
      page,
      pageSize,
    }: ListProductListProductsQueryDto,
  ): Promise<ProductListProductPageResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const list = await this.prisma.productList.findFirst({
      where: { ...editableList(bpCodeId), productListId },
      select: { categoryList: { select: { categoryListId: true } } },
    });
    if (!list) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
    const hasCategoryList = list.categoryList !== null;
    // 카테고리 리스트가 없으면 미배정인 상품이 없다
    if (unassignedOnly && !hasCategoryList) return { items: [], total: 0 };
    const where: Prisma.ProductListItemWhereInput = {
      productListId,
      ...(keyword && {
        productId: {
          in: await idsMatching(this.prisma, bpCodeId, keyword, 'products'),
        },
      }),
      ...(unassignedOnly && {
        product: {
          categoryProducts: {
            none: {
              category: { categoryList: { productListId }, ...USED_CATEGORY },
            },
          },
        },
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.productListItem.findMany({
        where,
        orderBy: ITEM_ORDER,
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: itemSelect(productListId),
      }),
      this.prisma.productListItem.count({ where }),
    ]);
    return { items: rows.map((r) => lineOf(r, hasCategoryList)), total };
  }

  async create(
    callerId: number,
    bp: TargetBpContext,
    { name }: CreateProductListDto,
  ): Promise<CreateProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.productList.create({
      data: { bpCodeId, name, createdBy: callerId, updatedBy: callerId },
      select: { productListId: true, updatedAt: true },
    });
  }

  update(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    { name, updatedAt }: UpdateProductListDto,
  ): Promise<UpdateProductResponseDto> {
    return this.write(callerId, bp, productListId, updatedAt, (tx) =>
      touch(tx, productListId, callerId, { name }),
    );
  }

  changeActive(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    isActive: boolean,
    updatedAt?: string,
  ): Promise<UpdateProductResponseDto> {
    return this.write(
      callerId,
      bp,
      productListId,
      updatedAt,
      async (tx, _bpCodeId, current) => {
        // 비활성으로 바꿀 때만 — 이미 비활성이면 다시 꺼도 그대로다
        if (!isActive && current.isActive) {
          const stores = await inUseStoresOfProductList(tx, productListId);
          assertNotInUse(
            stores,
            `점포 ${stores.length}곳이 쓰는 상품 리스트라 비활성으로 바꿀 수 없습니다. 적용 점포를 먼저 빼 주세요. 판매 중인 점포는 점포의 상품 리스트 선택부터 바꿔 주세요.`,
          );
        }
        return touch(tx, productListId, callerId, { isActive });
      },
    );
  }

  /** 담기 — 이미 있으면 그대로다. */
  addProduct(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    productId: number,
    updatedAt?: string,
  ): Promise<UpdateProductResponseDto> {
    return this.write(
      callerId,
      bp,
      productListId,
      updatedAt,
      async (tx, bpCodeId, current) => {
        if (!(await tx.product.count({ where: { productId, bpCodeId } })))
          throw new NotFoundException(PRODUCT_NOT_FOUND);
        const { count } = await tx.productListItem.createMany({
          data: { productListId, productId, createdBy: callerId },
          skipDuplicates: true,
        });
        return count ? touch(tx, productListId, callerId) : current;
      },
    );
  }

  /**
   * 일괄 담기 — 같은 ID 는 한 번만, 이미 담긴 상품은 건너뛴다. 없거나 다른 BP 의 상품이 하나라도 섞이면 아무것도 담지 않고
   * 404 다(한 트랜잭션). 새로 담은 것이 없으면 updatedAt 도 그대로다.
   */
  addProducts(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    { productIds, updatedAt }: AddProductListProductsDto,
  ): Promise<AddProductListProductsResponseDto> {
    const ids = [...new Set(productIds)];
    return this.write(
      callerId,
      bp,
      productListId,
      updatedAt,
      async (tx, bpCodeId, current) => {
        const found = await tx.product.count({
          where: { productId: { in: ids }, bpCodeId },
        });
        if (found !== ids.length)
          throw new NotFoundException(PRODUCT_NOT_FOUND);
        const { count } = await tx.productListItem.createMany({
          data: ids.map((productId) => ({
            productListId,
            productId,
            createdBy: callerId,
          })),
          skipDuplicates: true,
        });
        const { updatedAt: next } = count
          ? await touch(tx, productListId, callerId)
          : current;
        return {
          addedCount: count,
          skippedCount: ids.length - count,
          updatedAt: next,
        };
      },
    );
  }

  /** 빼기 — 이 리스트의 가격 줄(이력은 남긴다)과 카테고리 배정이 함께 빠진다. 담겨 있지 않으면 그대로다. */
  removeProduct(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    productId: number,
    updatedAt?: string,
  ): Promise<UpdateProductResponseDto> {
    return this.write(
      callerId,
      bp,
      productListId,
      updatedAt,
      async (tx, _, current) => {
        const { count } = await tx.productListItem.deleteMany({
          where: { productListId, productId },
        });
        if (!count) return current;
        await deletePriceLines(tx, productListId, productId, callerId);
        await unassignProduct(tx, { productId, productListId }, callerId);
        return touch(tx, productListId, callerId);
      },
    );
  }

  /**
   * 적용 점포. 이 리스트로 판매하는 점포(기본 줄 · 끝나지 않은 기간 줄이 이 리스트)는 뺄 수 없어 409 `LIST_IN_USE_BY_STORES` 다.
   * 그래서 뺀 점포에서 resetSchedules 가 걷는 줄은 끝난 기간 줄과 지운 점포의 줄뿐이다(지운 점포의 기본 줄은 표준으로 되돌린다).
   */
  updateStores(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    { storeIds, updatedAt }: UpdateProductListStoresDto,
  ): Promise<UpdateProductResponseDto> {
    return this.write(
      callerId,
      bp,
      productListId,
      updatedAt,
      async (tx, bpCodeId) => {
        const before = await tx.storeProductList.findMany({
          where: { productListId },
          select: {
            storeId: true,
            store: { select: { storeStatusCode: true, isDeleted: true } },
          },
        });
        const { added, dropped } = await resolveStores(
          tx,
          bpCodeId,
          before,
          storeIds,
        );
        if (dropped.length) {
          const stores = await scheduledStoresOfProductList(
            tx,
            productListId,
            dropped,
            kstToday(),
          );
          assertNotInUse(
            stores,
            `점포 ${stores.length}곳이 이 상품 리스트로 판매하고 있어 뺄 수 없습니다. 점포의 상품 리스트 선택을 먼저 바꿔 주세요.`,
          );
          const where = { productListId, storeId: { in: dropped } };
          await resetSchedules(tx, bpCodeId, where, callerId);
          await tx.storeProductList.deleteMany({ where });
        }
        if (added.length)
          await tx.storeProductList.createMany({
            data: added.map((storeId) => ({
              storeId,
              productListId,
              createdBy: callerId,
            })),
          });
        return touch(tx, productListId, callerId);
      },
    );
  }

  /**
   * 삭제. 쓰는 점포(폐점 · 삭제하지 않은 적용 점포)가 있으면 409 `LIST_IN_USE_BY_STORES` 로 막는다 — 폐점 점포만 남았으면
   * 지운다(막기는 2026-12-22 사용자 결정). 폐점 점포의 매핑 · 노출 줄은 건드리지 않는다 — 폐점 전 기록이다(PL-3). 리스트는
   * 지움 표시라 그 행이 계속 가리켜도 외래키에 걸리지 않는다. 리스트와 가격 리스트는 지움 표시, 카테고리 리스트는 실제
   * 삭제다(PL-19 · PL-27). 외래키는 지움 표시를 모르므로 가격 리스트를 가리키는 칸은 여기서 비운다 — 폐점 점포의 노출 줄만
   * 예외로, 지운 가격 리스트를 그대로 가리킨다(폐점은 되돌릴 수 없어 다시 쓰이지 않고, 읽는 쪽은 지움 표시를 거른다).
   * 카테고리 리스트는 실제 삭제라 폐점 점포의 카테고리 설정(`store_category_settings`)도 함께 삭제된다.
   */
  async remove(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
  ): Promise<void> {
    await this.write(
      callerId,
      bp,
      productListId,
      undefined,
      async (tx, bpCodeId) => {
        const stores = await inUseStoresOfProductList(tx, productListId);
        assertNotInUse(
          stores,
          `점포 ${stores.length}곳이 쓰는 상품 리스트라 삭제할 수 없습니다. 적용 점포를 먼저 빼 주세요. 판매 중인 점포는 점포의 상품 리스트 선택부터 바꿔 주세요.`,
        );
        // 지운 점포의 매핑 · 노출 줄은 걷는다. 폐점 점포의 것은 기록으로 그대로(PL-3)
        const notClosed = {
          productListId,
          store: { storeStatusCode: { not: 'CLOSED' } },
        };
        const storeIds = [
          ...new Set(
            [
              ...(await tx.storeProductList.findMany({
                where: notClosed,
                select: { storeId: true },
              })),
              ...(await tx.productListSchedule.findMany({
                where: notClosed,
                select: { storeId: true },
              })),
            ].map((r) => r.storeId),
          ),
        ];
        if (storeIds.length) {
          const where = { productListId, storeId: { in: storeIds } };
          await resetSchedules(tx, bpCodeId, where, callerId);
          await tx.storeProductList.deleteMany({ where });
        }

        await deleteCategories(tx, { categoryList: { productListId } });
        await tx.categoryList.deleteMany({ where: { productListId } });

        const meta = changeMeta(callerId);
        await recordReferencesCleared(
          tx,
          { referencePriceList: { productListId } },
          meta,
        );
        await tx.priceList.updateMany({
          where: { referencePriceList: { productListId } },
          data: { referencePriceListId: null, updatedBy: callerId },
        });
        await recordPriceListsDeleted(
          tx,
          { productListId, isDeleted: false },
          meta,
        );
        await tx.priceList.updateMany({
          where: { productListId, isDeleted: false },
          data: { isDeleted: true, updatedBy: callerId },
        });
        return touch(tx, productListId, callerId, { isDeleted: true });
      },
    );
  }

  /** 쓰기의 앞부분 — BP 의 products 잠금을 잡고, 고칠 수 있는 리스트인지와 낡은 화면인지를 본다. */
  private async write<T>(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    updatedAt: string | undefined,
    work: (
      tx: Tx,
      bpCodeId: number,
      current: { updatedAt: Date; isActive: boolean },
    ) => Promise<T>,
  ): Promise<T> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      const current = await tx.productList.findFirst({
        where: { ...editableList(bpCodeId), productListId },
        select: { updatedAt: true, isActive: true },
      });
      if (!current) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
      assertFresh(current, updatedAt);
      return work(tx, bpCodeId, current);
    });
  }
}

/** 담은 상품의 차례 — 최근에 넣은 것이 위 */
const ITEM_ORDER = [
  { createdAt: 'desc' },
  { productId: 'desc' },
] satisfies Prisma.ProductListItemOrderByWithRelationInput[];

/** 담은 상품 한 줄 — 분류는 이 리스트의 카테고리 리스트에서의 배정만 */
const itemSelect = (productListId: number) =>
  ({
    product: {
      select: {
        productId: true,
        productCode: true,
        name: true,
        standardPriceAmount: true,
        isActive: true,
        categoryProducts: {
          where: { category: { categoryList: { productListId } } },
          select: CATEGORY_SELECT,
        },
      },
    },
  }) satisfies Prisma.ProductListItemSelect;

function lineOf(
  {
    product: { categoryProducts, ...product },
  }: Prisma.ProductListItemGetPayload<{
    select: ReturnType<typeof itemSelect>;
  }>,
  hasCategoryList: boolean,
): ProductInProductListDto {
  const categories = categoriesOf(categoryProducts);
  return {
    ...product,
    categories,
    isUnassigned: hasCategoryList && !categories.some((c) => c.isUsed),
  };
}

/** 리스트의 수정자 · 수정일시를 올린다 — 담은 상품이나 점포만 바뀌어도. */
function touch(
  tx: Tx,
  productListId: number,
  updatedBy: number,
  data: Prisma.ProductListUncheckedUpdateInput = {},
): Promise<{ updatedAt: Date }> {
  return tx.productList.update({
    where: { productListId },
    data: { ...data, updatedBy },
    select: { updatedAt: true },
  });
}

/**
 * 리스트를 쓰지 않게 된 점포의 노출 — 기간 줄은 지우고, 기본 줄은 표준 상품 리스트로 되돌린다(기본은 날마다 하나다, PL-43). 바뀐 줄은
 * 이력에 등록한다. 끝난 줄(기간 · 익일부터 복사로 끝난 기본)은 지난 기록이라 그대로 둔다 — 삭제된 리스트를 가리켜도 유지한다(2026-12-24 사용자 결정).
 */
async function resetSchedules(
  tx: Tx,
  bpCodeId: number,
  where: { productListId: number; storeId?: { in: number[] } },
  updatedBy: number,
): Promise<void> {
  const standardId = await ensureStandardLists(tx, bpCodeId);
  await rewriteSchedules(
    tx,
    where,
    (row) =>
      row.productListId !== where.productListId
        ? row
        : row.listRole === 'PERIOD'
          ? null
          : {
              ...row,
              productListId: standardId,
              generalPriceListId: null,
              promotionPriceListId: null,
            },
    updatedBy,
  );
}
