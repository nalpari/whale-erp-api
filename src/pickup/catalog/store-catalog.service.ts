import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { kstToday } from '../../staff-members/kst-date';

/** 공통코드 SERVICE — 부가서비스별 가격 · 판매 상태에서 픽업오더의 값을 고른다. */
const SERVICE_CODE = 'PICK_UP_ORDER';

export type CatalogOption = {
  productOptionId: number;
  name: string;
  /** 추가 가격 — 더하는 금액은 수량 · 기본 수량에 따라 다르다(MNU-05) */
  extraPriceAmount: number;
  /** 비면 수량을 고르지 않는 옵션 */
  maxQuantity: number | null;
  defaultQuantity: number | null;
  isSoldOut: boolean;
};
export type CatalogProduct = {
  productId: number;
  name: string;
  isTaxFree: boolean;
  /** 픽업오더 적용 가격 — 프로모션 → 일반 → 표준가격 (SMN-04) */
  priceAmount: number;
  /** 노출 조건 다섯 가지를 모두 채웠는지 (SMN-01) */
  isVisible: boolean;
  isSoldOut: boolean;
  /** 지금 고를 수 있는 옵션만 — 활성이고 픽업오더에서 판매 중인 것 */
  optionSets: {
    name: string;
    isRequired: boolean;
    isMultiple: boolean;
    options: CatalogOption[];
  }[];
};
/** 주문에 복사할 점포 값 (ORD-20). */
export type CatalogStore = {
  storeId: number;
  bpCodeId: number;
  name: string;
  phone: string | null;
  address: string | null;
  bizRegistrationNumber: string | null;
  bizCeoName: string | null;
};

/** 픽업이 1팀 표(점포 · 상품 · 카테고리 · 가격 · 점포 적용)를 읽는 유일한 곳 (DC-PKTECH 4절). */
@Injectable()
export class StoreCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /** 앱에 보이는 점포 — 운영 중이고 본사가 아니다 (SMN-11). 픽업오더 구독 표가 생기면 여기서 함께 본다. */
  async findStore(storeId: number): Promise<CatalogStore | null> {
    const store = await this.prisma.store.findFirst({
      where: {
        storeId,
        isDeleted: false,
        isHq: false,
        storeStatusCode: 'OPERATING',
      },
      include: { businessProfile: true },
    });
    if (!store) return null;
    return {
      storeId,
      bpCodeId: store.bpCodeId,
      name: store.name,
      phone: store.phone,
      address:
        [store.address, store.addressDetail].filter(Boolean).join(' ') || null,
      bizRegistrationNumber:
        store.businessProfile?.bizRegistrationNumber ?? null,
      bizCeoName: store.businessProfile?.bizCeoName ?? null,
    };
  }

  /** 점포코드 — 등록 뒤 바뀌지 않는다. 주문번호를 매기는 트랜잭션 안에서 읽는다 (S-OCNUMB). */
  async getStoreCode(
    tx: Prisma.TransactionClient,
    storeId: number,
  ): Promise<string> {
    const { storeCode } = await tx.store.findUniqueOrThrow({
      where: { storeId },
      select: { storeCode: true },
    });
    return storeCode;
  }

  /**
   * 지금 그 점포에서의 메뉴 값. 지워졌거나 다른 BP 의 상품은 결과에 없다.
   * 세트 상품은 세트 자신의 상태 · 품절만 본다 — 연결 상품은 세트의 가격 · 노출을 바꾸지 않는다 (기초정보 정책서 PL-46).
   */
  async findProducts(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    productIds: number[],
    now: Date,
  ): Promise<Map<number, CatalogProduct>> {
    const { storeId, bpCodeId } = store;
    const today = kstToday(now);
    const schedule = await this.findSchedule(storeId, today);
    const list = schedule?.productList;
    const isStandard = list?.isStandard ?? false;
    const priceListIds = [
      schedule?.promotionPriceList,
      schedule?.generalPriceList,
    ].flatMap((priceList) => {
      if (!priceList || priceList.isDeleted) return [];
      const { startDate, endDate } = priceList;
      const started = !startDate || startDate <= today;
      const ended = !!endDate && endDate < today;
      return started && !ended ? [priceList.priceListId] : [];
    });

    const products = await this.prisma.product.findMany({
      where: { bpCodeId, productId: { in: productIds } },
      include: {
        productStoreMappings: { where: { storeId } },
        productListItems: {
          where: { productListId: list?.productListId ?? 0 },
        },
        categoryProducts: {
          where: {
            category: {
              isActive: true,
              storeCategorySettings: { none: { storeId, isUsed: false } },
              categoryList: {
                bpCodeId,
                isActive: true,
                ...(isStandard
                  ? { isStandard: true }
                  : { productListId: list?.productListId ?? 0 }),
              },
              OR: [
                { parentCategoryId: null },
                {
                  parentCategory: {
                    isActive: true,
                    storeCategorySettings: { none: { storeId, isUsed: false } },
                  },
                },
              ],
            },
          },
        },
        priceListItems: {
          where: { priceListId: { in: priceListIds } },
          include: {
            priceListItemServicePrices: {
              where: { serviceCode: SERVICE_CODE },
            },
          },
        },
        storeProductSettings: {
          where: { storeId },
          include: {
            storeProductServiceSettings: {
              where: { serviceCode: SERVICE_CODE },
            },
          },
        },
        // 연결 상품별 묶음은 픽업오더에서 쓰지 않는다 (MNU-06)
        productOptionSets: {
          where: { isActive: true, productComponentId: null },
          orderBy: [{ displayOrder: 'asc' }, { productOptionSetId: 'asc' }],
          include: {
            productOptions: {
              where: {
                isActive: true,
                optionProduct: { isActive: true, isDeleted: false },
              },
              orderBy: [{ displayOrder: 'asc' }, { productOptionId: 'asc' }],
              include: { optionProduct: true },
            },
          },
        },
      },
    });

    const mapping = list?.storeProductLists[0];
    return new Map(
      products.map((product) => {
        const settingOf = (productOptionId: number | null) => {
          const setting = product.storeProductSettings.find(
            (row) => row.productOptionId === productOptionId,
          );
          return {
            isSoldOut: setting?.isSoldOut ?? false,
            isOnSale: setting?.storeProductServiceSettings[0]?.isOnSale ?? true,
          };
        };
        const own = settingOf(null);
        const isMapped = isStandard
          ? product.isAllStores || product.productStoreMappings.length > 0
          : !!mapping && product.productListItems.length > 0;
        const isCategorized =
          (!isStandard && mapping?.isCategoryUsed === false) ||
          product.categoryProducts.length > 0;
        // 비어 있으면 다음 순위 가격, 0 은 무료다 (PL-33)
        const prices = priceListIds.map((id) => {
          const item = product.priceListItems.find((i) => i.priceListId === id);
          return (
            item?.priceListItemServicePrices[0]?.priceAmount ??
            item?.basePriceAmount
          );
        });
        return [
          product.productId,
          {
            productId: product.productId,
            name: product.name,
            isTaxFree: product.taxType !== 'TAXABLE',
            priceAmount:
              prices.find((price) => price != null) ??
              product.standardPriceAmount,
            isVisible:
              product.isActive &&
              !!list?.isActive &&
              !list.isDeleted &&
              isMapped &&
              isCategorized &&
              own.isOnSale,
            isSoldOut: own.isSoldOut,
            optionSets: product.productOptionSets.map((set) => ({
              name: set.name,
              isRequired: set.isRequired,
              isMultiple: set.isMultiple,
              options: set.productOptions
                .filter((o) => settingOf(o.productOptionId).isOnSale)
                .map((o) => ({
                  productOptionId: o.productOptionId,
                  name: o.optionProduct.name,
                  extraPriceAmount: o.extraPriceAmount,
                  maxQuantity: o.maxQuantity,
                  defaultQuantity: o.defaultQuantity,
                  isSoldOut: settingOf(o.productOptionId).isSoldOut,
                })),
            })),
          },
        ];
      }),
    );
  }

  /**
   * 오늘 노출되는 상품 리스트 — 기간 안인 기간 리스트, 없으면 기본 리스트 (SMN-01).
   * 기간이 겹칠 때의 규칙은 1팀 미정(문의 Q9)이라 늦게 시작한 것을 쓴다.
   */
  private async findSchedule(storeId: number, today: Date) {
    const include = {
      productList: {
        include: { storeProductLists: { where: { storeId } } },
      },
      generalPriceList: true,
      promotionPriceList: true,
    };
    return (
      (await this.prisma.productListSchedule.findFirst({
        where: {
          storeId,
          listRole: 'PERIOD',
          startDate: { lte: today },
          endDate: { gte: today },
        },
        orderBy: [{ startDate: 'desc' }, { productListScheduleId: 'desc' }],
        include,
      })) ??
      (await this.prisma.productListSchedule.findFirst({
        where: { storeId, listRole: 'DEFAULT' },
        include,
      }))
    );
  }
}
