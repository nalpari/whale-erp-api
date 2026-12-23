import { Injectable } from '@nestjs/common';
import type { Prisma, StoreAmenityValue } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { kstToday } from '../../staff-members/kst-date';
import {
  type BusinessHourPlan,
  hhmmOf,
  sortAmenities,
} from '../../stores/store-operation-info';
import {
  buildMenuSections,
  type MenuSection,
  menusInOrder,
} from './menu-sections';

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
  /** 골라진 채로 시작하는 옵션 (MNU-04) */
  isDefault: boolean;
  isSoldOut: boolean;
};
export type CatalogProduct = {
  productId: number;
  name: string;
  isTaxFree: boolean;
  /** 픽업오더 적용 가격 — 프로모션 → 일반 → 표준가격 (SMN-04) */
  priceAmount: number;
  /** 프로모션 가격이 다음 순위 가격(일반, 없으면 표준가격)보다 쌀 때만 — 취소선으로 보일 그 가격. 아니면 null (SMN-04) */
  listPriceAmount: number | null;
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
/** 저장소 파일 하나 — 주소는 부르는 쪽이 서명한다. */
export type CatalogFile = { storageKey: string; fileName: string };
/** 점포 메인 · 매장정보에 보일 점포 값 (SMN-07 · 12, SIF). 시각은 HH:MM 글자다. */
export type CatalogStoreDetail = CatalogStore & {
  latitude: number | null;
  longitude: number | null;
  introduction: string | null;
  snsUrl: string | null;
  /** 오늘이 게시 기간 안일 때만 */
  notice: { content: string; startDate: Date; endDate: Date } | null;
  /** 대표 이미지 다음 서브 이미지를 정한 순서로 (SMN-12) */
  images: CatalogFile[];
  /** 요일 순서(월~일) */
  businessHours: BusinessHourPlan[];
  /** enum 순서 */
  amenities: StoreAmenityValue[];
};
/** 메뉴 목록 · 상세에 더 보일 값. */
export type CatalogMenu = CatalogProduct & {
  description: string | null;
  /** 상품 목록 이미지 한 장 */
  image: CatalogFile | null;
  /** 마케팅 표시 — 활성인 뱃지만, 붙인 순서로 (SMN-14 · MNU-01) */
  badges: { name: string; color: string }[];
};
export type CatalogMenus = {
  sections: MenuSection<CatalogMenu>[];
  /** 분류를 쓰지 않는 상품 리스트(isCategoryUsed=false)의 메뉴 — 분류가 없어 상품 번호 순서다 */
  uncategorized: CatalogMenu[];
};

/** 홈 목록의 점포 하나 (F-STRLST). 거리 · 5km · 정렬은 앱이 이 좌표로 한다. */
export type CatalogStoreSummary = {
  storeId: number;
  name: string;
  latitude: number | null;
  longitude: number | null;
};
/** 홈 카드의 나머지 값 (F-STRLST). */
export type CatalogStoreCard = {
  storeId: number;
  /** 도로명주소(상세주소 뺌) — 앱이 끝 괄호에서 동 단위 주소를 뽑는다 */
  address: string | null;
  /** 대표 이미지(없으면 서브 첫 장) */
  image: CatalogFile | null;
  /** 점포 메인에서 먼저 보이는 메뉴 이름 3개 */
  menuNames: string[];
};

/** 앱에 보이는 점포 조건 (SMN-11) — 구독은 isSubscribed 가 따로 본다. */
const VISIBLE_STORE = {
  isDeleted: false,
  isHq: false,
  storeStatusCode: 'OPERATING',
} satisfies Prisma.StoreWhereInput;
/** 번호를 꼭 받는다 — 빠지면 Prisma 가 조건을 버려 아무 점포나 준다. */
const visibleStoreWhere = (storeId: number | { in: number[] }) =>
  ({ storeId, ...VISIBLE_STORE }) satisfies Prisma.StoreWhereInput;

/** 홈 카드를 한 번에 읽는 점포 수 */
const CARD_BATCH = 4;

/** 대표 → 서브, 정한 순서 (SMN-12). enum 순서가 MAIN · SUB 다. */
const IMAGE_ORDER = [
  { imageKind: 'asc' },
  { displayOrder: 'asc' },
  { fileId: 'asc' },
] satisfies Prisma.StoreImageFileOrderByWithRelationInput[];

/** 픽업이 1팀 표(점포 · 상품 · 카테고리 · 가격 · 점포 적용)를 읽는 유일한 곳 (DC-PKTECH 4절). */
@Injectable()
export class StoreCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /** 앱에 보이는 점포 — 운영 중이고 본사가 아니고 픽업오더를 구독했다 (SMN-11). */
  async findStore(storeId: number): Promise<CatalogStore | null> {
    const store = await this.prisma.store.findFirst({
      where: visibleStoreWhere(storeId),
      include: { businessProfile: true },
    });
    return store && (await this.isSubscribed(storeId))
      ? toCatalogStore(store)
      : null;
  }

  /** 홈 목록 — 앱에 보이는 점포 전체 (SMN-11 · F-STRLST). 점포 번호 순서. */
  async findVisibleStores(): Promise<CatalogStoreSummary[]> {
    const stores = await this.prisma.store.findMany({
      where: VISIBLE_STORE,
      orderBy: { storeId: 'asc' },
      select: { storeId: true, name: true, latitude: true, longitude: true },
    });
    const subscribed = await Promise.all(
      stores.map((s) => this.isSubscribed(s.storeId)),
    );
    return stores
      .filter((_, i) => subscribed[i])
      .map((s) => ({
        storeId: s.storeId,
        name: s.name,
        latitude: s.latitude === null ? null : Number(s.latitude),
        longitude: s.longitude === null ? null : Number(s.longitude),
      }));
  }

  /**
   * 홈 카드 — 앱에 보이지 않는 점포는 뺀다(순서는 StoresService 가 받은 대로 맞춘다). 메뉴 이름은 점포 메인과 같은 findMenus 에서 뽑는다.
   * ponytail: 점포마다 findMenus 를 한 번씩 부른다(4곳씩). 500곳 시드에서 단건 약 100ms, 동시 10건이면 건마다 약 1초다 — 더 줄이려면 점포 묶음으로 읽는 함수로 바꾼다.
   */
  async findStoreCards(
    storeIds: number[],
    now: Date,
  ): Promise<CatalogStoreCard[]> {
    const stores = await this.prisma.store.findMany({
      where: visibleStoreWhere({ in: storeIds }),
      select: {
        storeId: true,
        bpCodeId: true,
        address: true,
        imageFiles: {
          where: { isDeleted: false },
          orderBy: IMAGE_ORDER,
          take: 1,
          select: { storageKey: true, fileName: true },
        },
      },
    });
    // 한 요청이 DB 연결을 여럿 잡지 않게 4곳씩 읽는다(연결 풀은 모든 모듈이 함께 쓴다)
    const cards: (CatalogStoreCard | null)[] = [];
    for (let i = 0; i < stores.length; i += CARD_BATCH) {
      const batch = stores.slice(i, i + CARD_BATCH);
      cards.push(
        ...(await Promise.all(
          batch.map(async (store) => {
            if (!(await this.isSubscribed(store.storeId))) return null;
            const menus = menusInOrder(await this.findMenus(store, now));
            return {
              storeId: store.storeId,
              address: store.address,
              image: store.imageFiles[0] ?? null,
              menuNames: menus.slice(0, 3).map((m) => m.name),
            };
          }),
        )),
      );
    }
    return cards.filter((c) => c !== null);
  }

  /** 점포 메인 · 매장정보의 점포 값. 앱에 보이지 않는 점포는 null. */
  async findStoreDetail(
    storeId: number,
    now: Date,
  ): Promise<CatalogStoreDetail | null> {
    const store = await this.prisma.store.findFirst({
      where: visibleStoreWhere(storeId),
      include: {
        businessProfile: true,
        imageFiles: {
          where: { isDeleted: false },
          orderBy: IMAGE_ORDER,
          select: { storageKey: true, fileName: true },
        },
        businessHours: { orderBy: { dayOfWeek: 'asc' } },
        amenities: { select: { amenity: true } },
      },
    });
    if (!store || !(await this.isSubscribed(storeId))) return null;
    const today = kstToday(now);
    const { noticeContent, noticeStartDate, noticeEndDate } = store;
    const isPosted =
      !!noticeContent &&
      !!noticeStartDate &&
      !!noticeEndDate &&
      noticeStartDate <= today &&
      today <= noticeEndDate;
    return {
      ...toCatalogStore(store),
      latitude: store.latitude === null ? null : Number(store.latitude),
      longitude: store.longitude === null ? null : Number(store.longitude),
      introduction: store.introduction,
      snsUrl: store.snsUrl,
      notice: isPosted
        ? {
            content: noticeContent,
            startDate: noticeStartDate,
            endDate: noticeEndDate,
          }
        : null,
      images: store.imageFiles,
      businessHours: store.businessHours.map((h) => ({
        dayOfWeek: h.dayOfWeek,
        isRegularHoliday: h.isRegularHoliday,
        openTime: hhmmOf(h.openTime),
        closeTime: hhmmOf(h.closeTime),
        isOpen24Hours: h.isOpen24Hours,
        closesNextDay: h.closesNextDay,
        breakStartTime: hhmmOf(h.breakStartTime),
        breakEndTime: hhmmOf(h.breakEndTime),
      })),
      amenities: sortAmenities(store.amenities.map((a) => a.amenity)),
    };
  }

  /**
   * 점포 메인의 메뉴 목록 — 노출 상품 리스트의 카테고리로 묶는다 (SMN-02 · 03 · 13). 노출 조건에 빠진 메뉴는 없다.
   * 둘 다 비면 「준비된 메뉴가 없습니다.」다.
   */
  async findMenus(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    now: Date,
  ): Promise<CatalogMenus> {
    const today = kstToday(now);
    const schedule = await findSchedule(this.prisma, store.storeId, today);
    const list = schedule?.productList;
    if (!list) return { sections: [], uncategorized: [] };
    const usesCategories =
      list.isStandard || list.storeProductLists[0]?.isCategoryUsed !== false;
    const categories = usesCategories
      ? await this.prisma.category.findMany({
          where: usedCategoryWhere(store, list),
          include: {
            categoryProducts: {
              orderBy: [{ displayOrder: 'asc' }, { productId: 'asc' }],
              select: { productId: true },
            },
          },
        })
      : [];
    const uncategorizedIds = usesCategories
      ? []
      : (
          await this.prisma.productListItem.findMany({
            where: { productListId: list.productListId },
            orderBy: { productId: 'asc' },
            select: { productId: true },
          })
        ).map((i) => i.productId);
    const menus = await this.menusOf(
      store,
      schedule,
      [
        ...categories.flatMap((c) =>
          c.categoryProducts.map((p) => p.productId),
        ),
        ...uncategorizedIds,
      ],
      today,
    );
    return {
      sections: buildMenuSections(
        categories.map((c) => ({
          categoryId: c.categoryId,
          parentCategoryId: c.parentCategoryId,
          name: c.name,
          displayOrder: c.displayOrder,
          productIds: c.categoryProducts.map((p) => p.productId),
        })),
        (id) => menus.get(id),
      ),
      uncategorized: uncategorizedIds.flatMap((id) => menus.get(id) ?? []),
    };
  }

  /** 메뉴 상세 — 담기 전 확인과 같은 값이다(findProducts). 노출 조건에 빠졌으면 null (MNU-01 · 02). */
  async findMenu(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    productId: number,
    now: Date,
  ): Promise<CatalogMenu | null> {
    const today = kstToday(now);
    const schedule = await findSchedule(this.prisma, store.storeId, today);
    const menus = await this.menusOf(store, schedule, [productId], today);
    return menus.get(productId) ?? null;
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
    const today = kstToday(now);
    const schedule = await findSchedule(this.prisma, store.storeId, today);
    return this.productsOf(store, schedule, productIds, today);
  }

  /** 노출 조건에 맞는 메뉴만, 목록 · 상세에 더 보일 값과 함께. */
  private async menusOf(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    schedule: Schedule,
    productIds: number[],
    today: Date,
  ): Promise<Map<number, CatalogMenu>> {
    const products = await this.productsOf(store, schedule, productIds, today);
    const visible = [...products.values()].filter((p) => p.isVisible);
    const extras = await this.prisma.product.findMany({
      where: { productId: { in: visible.map((p) => p.productId) } },
      select: {
        productId: true,
        description: true,
        // 상품 이미지는 상품마다 한 장이다(올리면 앞의 것을 지운다)
        productImageFiles: {
          where: { isDeleted: false },
          orderBy: { productImageFileId: 'asc' },
          take: 1,
          select: { storageKey: true, fileName: true },
        },
        productBadgeMappings: {
          where: { productBadge: { isActive: true, isDeleted: false } },
          orderBy: [{ createdAt: 'asc' }, { productBadgeId: 'asc' }],
          select: { productBadge: { select: { name: true, color: true } } },
        },
      },
    });
    const extraOf = new Map(extras.map((e) => [e.productId, e]));
    return new Map(
      visible.map((product) => {
        const extra = extraOf.get(product.productId);
        return [
          product.productId,
          {
            ...product,
            description: extra?.description ?? null,
            image: extra?.productImageFiles[0] ?? null,
            badges:
              extra?.productBadgeMappings.map((m) => m.productBadge) ?? [],
          },
        ];
      }),
    );
  }

  private async productsOf(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    schedule: Schedule,
    productIds: number[],
    today: Date,
  ): Promise<Map<number, CatalogProduct>> {
    const { storeId, bpCodeId } = store;
    const list = schedule?.productList;
    const isStandard = list?.isStandard ?? false;
    const activeId = (
      priceList:
        | {
            priceListId: number;
            isDeleted: boolean;
            startDate: Date | null;
            endDate: Date | null;
          }
        | null
        | undefined,
    ) => {
      if (!priceList || priceList.isDeleted) return null;
      const { startDate, endDate } = priceList;
      const started = !startDate || startDate <= today;
      const ended = !!endDate && endDate < today;
      return started && !ended ? priceList.priceListId : null;
    };
    const promotionId = activeId(schedule?.promotionPriceList);
    const generalId = activeId(schedule?.generalPriceList);
    const priceListIds = [promotionId, generalId].filter((id) => id !== null);

    const products = await this.prisma.product.findMany({
      where: { bpCodeId, productId: { in: productIds } },
      include: {
        productStoreMappings: { where: { storeId } },
        productListItems: {
          where: { productListId: list?.productListId ?? 0 },
        },
        categoryProducts: {
          where: { category: usedCategoryWhere(store, list) },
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
        const priceOf = (id: number | null) => {
          const item = product.priceListItems.find((i) => i.priceListId === id);
          return (
            item?.priceListItemServicePrices[0]?.priceAmount ??
            item?.basePriceAmount
          );
        };
        const promotion = priceOf(promotionId);
        const listPrice = priceOf(generalId) ?? product.standardPriceAmount;
        return [
          product.productId,
          {
            productId: product.productId,
            name: product.name,
            isTaxFree: product.taxType !== 'TAXABLE',
            priceAmount: promotion ?? listPrice,
            // 프로모션이 더 비싸도 적용은 프로모션이다. 취소선은 더 쌀 때만 (SMN-04)
            listPriceAmount:
              promotion != null && promotion < listPrice ? listPrice : null,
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
                  isDefault: o.isDefault,
                  isSoldOut: settingOf(o.productOptionId).isSoldOut,
                })),
            })),
          },
        ];
      }),
    );
  }

  /**
   * 픽업오더 구독 — 구독 표가 생기면 여기만 바꾼다. 그 전에는 모두 구독으로 본다(숨긴 찜 FAV-05 도 이것으로 가른다).
   * 표를 읽게 되면 홈 목록 · 카드가 점포 수만큼 부르므로 번호 묶음을 한 번에 보는 꼴로 바꾼다.
   */
  private isSubscribed(storeId: number): Promise<boolean> {
    void storeId;
    return Promise.resolve(true);
  }
}

/**
 * 오늘 노출되는 상품 리스트 — 기간 안인 기간 리스트, 없으면 기본 리스트 (SMN-01).
 * 기간이 겹칠 때의 규칙은 1팀 미정(문의 Q9)이라 늦게 시작한 것을 쓴다.
 */
async function findSchedule(
  prisma: PrismaService,
  storeId: number,
  today: Date,
) {
  const include = {
    productList: {
      include: { storeProductLists: { where: { storeId } } },
    },
    generalPriceList: true,
    promotionPriceList: true,
  };
  return (
    (await prisma.productListSchedule.findFirst({
      where: {
        storeId,
        listRole: 'PERIOD',
        startDate: { lte: today },
        endDate: { gte: today },
      },
      orderBy: [{ startDate: 'desc' }, { productListScheduleId: 'desc' }],
      include,
    })) ??
    (await prisma.productListSchedule.findFirst({
      where: { storeId, listRole: 'DEFAULT' },
      include,
    }))
  );
}
type Schedule = Awaited<ReturnType<typeof findSchedule>>;

/**
 * 점포가 쓰는 분류 — 노출 상품 리스트의 카테고리(표준이면 표준 카테고리)에서 활성이고 점포가 미사용으로 하지 않은 것.
 * 2단계는 부모도 그래야 한다 (SMN-03 · 13).
 */
function usedCategoryWhere(
  { storeId, bpCodeId }: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
  list: { isStandard: boolean; productListId: number } | undefined,
): Prisma.CategoryWhereInput {
  const used = {
    isActive: true,
    storeCategorySettings: { none: { storeId, isUsed: false } },
  };
  return {
    ...used,
    categoryList: {
      bpCodeId,
      isActive: true,
      ...(list?.isStandard
        ? { isStandard: true }
        : { productListId: list?.productListId ?? 0 }),
    },
    OR: [{ parentCategoryId: null }, { parentCategory: used }],
  };
}

function toCatalogStore(
  store: Prisma.StoreGetPayload<{ include: { businessProfile: true } }>,
): CatalogStore {
  return {
    storeId: store.storeId,
    bpCodeId: store.bpCodeId,
    name: store.name,
    phone: store.phone,
    address:
      [store.address, store.addressDetail].filter(Boolean).join(' ') || null,
    bizRegistrationNumber: store.businessProfile?.bizRegistrationNumber ?? null,
    bizCeoName: store.businessProfile?.bizCeoName ?? null,
  };
}
