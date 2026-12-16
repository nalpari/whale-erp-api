import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId } from '../base-info/base-info-caller';
import { adminNames } from '../common/admin-names';
import { isSameMillisecond } from '../common/updated-at';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateProductListDto,
  ListProductListsQueryDto,
  UpdateProductListDto,
  UpdateProductListStoresDto,
} from './dto/product-list.dto';
import type {
  CreateProductListResponseDto,
  ProductListDetailResponseDto,
  ProductListPageResponseDto,
} from './dto/product-list.response.dto';
import type { UpdateProductResponseDto } from './dto/product.response.dto';
import { PRODUCT_NOT_FOUND } from './product-images.service';
import {
  categoriesOf,
  CATEGORY_SELECT,
  CHANGED_MEANWHILE,
  deletePriceLines,
  idsMatching,
  LIVE_STORE,
  PRICE_LIST_SELECT,
  priceListOf,
  productWrite,
  resolveStores,
  STORE_SELECT,
  tabCounts,
} from './product-parts';
import { ensureStandardLists } from './standard-lists';

type Tx = Prisma.TransactionClient;

export const PRODUCT_LIST_NOT_FOUND = '상품 리스트를 찾을 수 없습니다';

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
 * 표준 상품 리스트(모든 상품이 늘 담기고 늘 활성)는 여기서 보이지도 고쳐지지도 않는다 — 404 다(PL-15 · PL-38).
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
      ...editable(bpCodeId),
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
      where: { ...editable(bpCodeId), productListId },
      select: {
        name: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        updatedBy: true,
        categoryList: CATEGORY_LIST_SELECT,
        productListItems: {
          orderBy: [{ createdAt: 'desc' }, { productId: 'desc' }],
          select: {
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
          },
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
    const names = await adminNames(this.prisma, [row.updatedBy]);
    return {
      productListId,
      name: row.name,
      isActive: row.isActive,
      products: row.productListItems.map(
        ({ product: { categoryProducts, ...product } }) => {
          const categories = categoriesOf(categoryProducts);
          return {
            ...product,
            categories,
            isUnassigned:
              row.categoryList !== null && !categories.some((c) => c.isUsed),
          };
        },
      ),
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
      isDeletable: row.storeProductLists.length === 0,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      updatedByName: names.get(row.updatedBy) ?? null,
    };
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
  ): Promise<UpdateProductResponseDto> {
    return this.write(callerId, bp, productListId, undefined, (tx) =>
      touch(tx, productListId, callerId, { isActive }),
    );
  }

  /** 담기 — 이미 있으면 그대로다. */
  addProduct(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    productId: number,
  ): Promise<UpdateProductResponseDto> {
    return this.write(
      callerId,
      bp,
      productListId,
      undefined,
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

  /** 빼기 — 이 리스트의 가격 줄(이력은 남긴다)과 카테고리 배정이 함께 빠진다. 담겨 있지 않으면 그대로다. */
  removeProduct(
    callerId: number,
    bp: TargetBpContext,
    productListId: number,
    productId: number,
  ): Promise<UpdateProductResponseDto> {
    return this.write(
      callerId,
      bp,
      productListId,
      undefined,
      async (tx, _, current) => {
        const { count } = await tx.productListItem.deleteMany({
          where: { productListId, productId },
        });
        if (!count) return current;
        await deletePriceLines(tx, productListId, productId, callerId);
        await tx.categoryProduct.deleteMany({
          where: { productId, category: { categoryList: { productListId } } },
        });
        return touch(tx, productListId, callerId);
      },
    );
  }

  /** 적용 점포. 빠진 점포에서는 이 리스트를 건 노출 줄도 걷는다(resetSchedules). */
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
   * 삭제. 적용 점포가 있으면(폐점한 점포도) 막는다. 리스트와 가격 리스트는 지움 표시, 카테고리 리스트는 실제 삭제다
   * (PL-18 · PL-27). 외래키는 지움 표시를 모르므로 가격 리스트를 가리키는 칸은 여기서 비운다.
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
        const stores = await tx.storeProductList.findMany({
          where: { productListId, ...LIVE_STORE },
          select: { store: { select: { storeStatusCode: true } } },
        });
        // 폐점한 점포는 풀 수 없으니 「먼저 빼 주세요」라고 하지 않는다
        if (stores.length)
          throw new ConflictException(
            stores.every((m) => m.store.storeStatusCode === 'CLOSED')
              ? `폐점한 점포 ${stores.length}개에 적용했던 리스트라 삭제할 수 없습니다. 비활성으로 바꿔 주세요.`
              : `${stores.length}개 점포가 쓰는 리스트입니다. 적용 점포를 먼저 빼 주세요.`,
          );
        // 지운 점포의 매핑 · 노출 줄이 남아 있을 수 있다
        await resetSchedules(tx, bpCodeId, { productListId }, callerId);
        await tx.storeProductList.deleteMany({ where: { productListId } });

        const categoryList = { categoryList: { productListId } };
        const inList = { category: categoryList };
        await tx.storeCategorySetting.deleteMany({ where: inList });
        await tx.categoryProduct.deleteMany({ where: inList });
        await tx.category.deleteMany({ where: { ...categoryList, depth: 2 } });
        await tx.category.deleteMany({ where: categoryList });
        await tx.categoryList.deleteMany({ where: { productListId } });

        await tx.priceList.updateMany({
          where: { referencePriceList: { productListId } },
          data: { referencePriceListId: null, updatedBy: callerId },
        });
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
      current: { updatedAt: Date },
    ) => Promise<T>,
  ): Promise<T> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return productWrite(this.prisma, bpCodeId, async (tx) => {
      const current = await tx.productList.findFirst({
        where: { ...editable(bpCodeId), productListId },
        select: { updatedAt: true },
      });
      if (!current) throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
      if (
        updatedAt !== undefined &&
        !isSameMillisecond(current.updatedAt, updatedAt)
      )
        throw new ConflictException(CHANGED_MEANWHILE);
      return work(tx, bpCodeId, current);
    });
  }
}

const editable = (bpCodeId: number) => ({
  bpCodeId,
  isStandard: false,
  isDeleted: false,
});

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

/** 리스트를 쓰지 않게 된 점포의 노출 — 기간 줄은 지우고, 기본 줄은 표준 상품 리스트로 되돌린다(기본은 늘 하나다, PL-43). */
async function resetSchedules(
  tx: Tx,
  bpCodeId: number,
  where: { productListId: number; storeId?: { in: number[] } },
  updatedBy: number,
): Promise<void> {
  await tx.productListSchedule.deleteMany({
    where: { ...where, listRole: 'PERIOD' },
  });
  await tx.productListSchedule.updateMany({
    where: { ...where, listRole: 'DEFAULT' },
    data: {
      productListId: await ensureStandardLists(tx, bpCodeId),
      generalPriceListId: null,
      promotionPriceListId: null,
      updatedBy,
    },
  });
}
