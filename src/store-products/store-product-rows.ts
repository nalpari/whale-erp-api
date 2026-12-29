import type { Prisma } from '@prisma/client';
import { visibilityOf } from '../base-info/store-visibility';
import type { PromotionStatus } from '../products/product-rules';
import type {
  StoreProductRowDto,
  StoreProductServiceDto,
} from './dto/store-product.response.dto';

/** 점포 상품 줄 하나를 만드는 데 읽는 것 — 픽업 findProducts 와 같은 규칙(옵션 SET · 분류) */
export function productRowInclude(
  bpCodeId: number,
  storeId: number,
  list: { productListId: number; isStandard: boolean },
  priceListIds: number[],
  /** false 면 옵션을 읽지 않는다 — 「상품 보기」 */
  hasOptions = true,
) {
  return {
    productStoreMappings: { where: { storeId }, select: { storeId: true } },
    // 그 상품 리스트의 카테고리 리스트에 배정된 분류 전부 — 본사 · 점포 조건은 줄을 만들 때 본다
    categoryProducts: {
      where: {
        category: {
          categoryList: {
            bpCodeId,
            ...(list.isStandard
              ? { isStandard: true }
              : { productListId: list.productListId }),
          },
        },
      },
      orderBy: { category: { displayOrder: 'asc' } },
      select: {
        category: {
          select: {
            name: true,
            isActive: true,
            categoryList: { select: { isActive: true } },
            storeCategorySettings: {
              where: { storeId, isUsed: false },
              select: { isUsed: true },
            },
            parentCategory: {
              select: {
                name: true,
                isActive: true,
                storeCategorySettings: {
                  where: { storeId, isUsed: false },
                  select: { isUsed: true },
                },
              },
            },
          },
        },
      },
    },
    priceListItems: {
      where: { priceListId: { in: priceListIds } },
      select: { priceListId: true, basePriceAmount: true },
    },
    storeProductSettings: {
      where: {
        storeId,
        productListId: list.productListId,
        ...(!hasOptions && { productOptionId: null }),
      },
      select: {
        productOptionId: true,
        isSoldOut: true,
        storeProductServiceSettings: {
          select: { serviceCode: true, isOnSale: true },
        },
      },
    },
    // 연결 상품별 묶음은 쓰지 않는다 — 픽업과 같다 (MNU-06)
    productOptionSets: {
      where: hasOptions
        ? { isActive: true, productComponentId: null }
        : { productOptionSetId: { in: [] } },
      orderBy: [{ displayOrder: 'asc' }, { productOptionSetId: 'asc' }],
      select: {
        name: true,
        productOptions: {
          where: { isActive: true, optionProduct: { isDeleted: false } },
          orderBy: [{ displayOrder: 'asc' }, { productOptionId: 'asc' }],
          select: {
            productOptionId: true,
            maxQuantity: true,
            defaultQuantity: true,
            optionProduct: { select: { name: true, isActive: true } },
          },
        },
      },
    },
  } satisfies Prisma.ProductInclude;
}

export type RowProduct = Prisma.ProductGetPayload<{
  include: ReturnType<typeof productRowInclude>;
}>;

/** 본사 기준으로 살아 있는 분류 — 분류 · 카테고리 리스트 · 상위가 모두 활성. 상품 노출 · 점포 분류 화면이 같이 쓴다 */
export function isHqLiveCategory(c: {
  isActive: boolean;
  categoryList: { isActive: boolean };
  parentCategory: { isActive: boolean } | null;
}): boolean {
  return (
    c.isActive &&
    c.categoryList.isActive &&
    (c.parentCategory?.isActive ?? true)
  );
}

export type RowContext = {
  list: { isStandard: boolean; isActive: boolean; isDeleted: boolean };
  /** 점포-상품 리스트 매핑 — 표준 상품 리스트는 null */
  mapping: { isCategoryUsed: boolean } | null;
  /** 판매 채널 — GET /enums/SalesService 값 전부 */
  serviceCodes: string[];
  generalPriceListId: number | null;
  promotion: {
    priceListId: number;
    startDate: string;
    endDate: string;
    status: PromotionStatus;
  } | null;
};

export function buildStoreProductRow(
  product: RowProduct,
  ctx: RowContext,
): StoreProductRowDto {
  const settingOf = (productOptionId: number | null) => {
    const setting = product.storeProductSettings.find(
      (row) => row.productOptionId === productOptionId,
    );
    const services: StoreProductServiceDto[] = ctx.serviceCodes.map(
      (serviceCode) => ({
        serviceCode,
        isOnSale:
          setting?.storeProductServiceSettings.find(
            (s) => s.serviceCode === serviceCode,
          )?.isOnSale ?? true,
      }),
    );
    return { isSoldOut: setting?.isSoldOut ?? false, services };
  };
  // 비어 있으면 다음 순위, 0 은 무료다 (PL-33)
  const amountOf = (priceListId: number | null) =>
    product.priceListItems.find((i) => i.priceListId === priceListId)
      ?.basePriceAmount ?? null;
  const general = amountOf(ctx.generalPriceListId);
  const promotionAmount = ctx.promotion && amountOf(ctx.promotion.priceListId);

  const categories = product.categoryProducts.map((c) => c.category);
  const hqLive = categories.filter(isHqLiveCategory);
  const own = settingOf(null);
  const { isStandard } = ctx.list;
  const visibility = visibilityOf({
    isProductActive: product.isActive,
    list: ctx.list,
    isTargetStore: isStandard
      ? product.isAllStores || product.productStoreMappings.length > 0
      : !!ctx.mapping,
    isCategoryUsed: isStandard || ctx.mapping?.isCategoryUsed !== false,
    liveCategoryCount: hqLive.filter(
      (c) =>
        !c.storeCategorySettings.length &&
        !c.parentCategory?.storeCategorySettings.length,
    ).length,
    hqLiveCategoryCount: hqLive.length,
    offServices: own.services
      .filter((s) => !s.isOnSale)
      .map((s) => s.serviceCode),
    serviceCount: ctx.serviceCodes.length,
  });

  return {
    productId: product.productId,
    productCode: product.productCode,
    name: product.name,
    categoryPaths: categories.map((c) =>
      c.parentCategory ? `${c.parentCategory.name} › ${c.name}` : c.name,
    ),
    priceAmount: general ?? product.standardPriceAmount,
    priceSource: general === null ? 'STANDARD' : 'GENERAL',
    promotion:
      ctx.promotion && promotionAmount != null
        ? {
            amount: promotionAmount,
            status: ctx.promotion.status,
            startDate: ctx.promotion.startDate,
            endDate: ctx.promotion.endDate,
          }
        : null,
    visibility: visibility.state,
    hiddenReasons: visibility.reasons,
    isSoldOut: own.isSoldOut,
    services: own.services,
    options: product.productOptionSets.flatMap((set) =>
      set.productOptions.map((option) => ({
        productOptionId: option.productOptionId,
        optionSetName: set.name,
        name: option.optionProduct.name,
        maxQuantity: option.maxQuantity,
        defaultQuantity: option.defaultQuantity,
        isOptionProductActive: option.optionProduct.isActive,
        ...settingOf(option.productOptionId),
      })),
    ),
  };
}
