import { Injectable } from '@nestjs/common';
import type { Prisma, StoreAmenityValue } from '@prisma/client';
import { containsText } from '../../common/contains-text';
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

/**
 * 메뉴를 읽는 판매 채널(공통코드 SERVICE) — 채널마다 가격(price_list_item_service_prices)과 판매 여부
 * (store_product_service_settings) 줄이 따로다. 픽업오더 앱은 PICK_UP_ORDER, 토스 POS 플러그인은 POS 를 읽는다.
 */
export type CatalogChannel = 'PICK_UP_ORDER' | 'POS';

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

/** 홈 목록 · 검색 · 찜의 점포 하나 (F-STRLST). 거리 · 5km · 정렬은 앱이 이 좌표로 한다. */
export type CatalogStoreSummary = {
  storeId: number;
  bpCodeId: number;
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

  /**
   * 토스 POS 플러그인이 메뉴를 받을 점포 — 지워지지 않았고 폐점이 아니다. 픽업 앱 노출(운영 중 · 구독)은 보지 않는다:
   * 미운영 점포도 매장에서 POS 를 쓴다. 관리 권한은 로그인 · 재발급이 본다.
   */
  async findPosStore(
    storeId: number,
  ): Promise<Pick<CatalogStore, 'storeId' | 'bpCodeId'> | null> {
    return this.prisma.store.findFirst({
      where: { storeId, isDeleted: false, storeStatusCode: { not: 'CLOSED' } },
      select: { storeId: true, bpCodeId: true },
    });
  }

  /**
   * 앱에 보이는 점포 (SMN-11) — 홈 목록은 전체, 검색은 점포명 · BP 로, 찜은 번호로 좁힌다. 점포 번호 순서.
   * 점포명은 대소문자를 가리지 않고 포함 여부로 찾는다. 트랜잭션 안에서는 db 로 tx 를 넘겨 연결을 하나만 쓴다.
   */
  async findVisibleStores(
    filter: { name?: string; storeIds?: number[]; bpCodeIds?: number[] } = {},
    db: Pick<Prisma.TransactionClient, 'store'> = this.prisma,
  ): Promise<CatalogStoreSummary[]> {
    const stores = await db.store.findMany({
      where: {
        ...VISIBLE_STORE,
        ...(filter.name !== undefined && {
          name: containsText(filter.name),
        }),
        ...(filter.storeIds && { storeId: { in: filter.storeIds } }),
        ...(filter.bpCodeIds && { bpCodeId: { in: filter.bpCodeIds } }),
      },
      orderBy: { storeId: 'asc' },
      select: {
        storeId: true,
        bpCodeId: true,
        name: true,
        latitude: true,
        longitude: true,
      },
    });
    return (await this.subscribedOf(stores)).map((s) => ({
      storeId: s.storeId,
      bpCodeId: s.bpCodeId,
      name: s.name,
      latitude: s.latitude === null ? null : Number(s.latitude),
      longitude: s.longitude === null ? null : Number(s.longitude),
    }));
  }

  /**
   * 이름에 검색어가 든 상품(대소문자 무시) — 메뉴 검색이 계산할 메뉴를 먼저 좁힌다. 노출 여부는 findMenusOfStores 가 본다.
   * bpCodeIds 를 주면 그 BP 의 상품만.
   */
  async findProductsByName(
    name: string,
    bpCodeIds?: number[],
  ): Promise<{ productId: number; bpCodeId: number }[]> {
    return this.prisma.product.findMany({
      where: {
        name: containsText(name),
        ...(bpCodeIds && { bpCodeId: { in: bpCodeIds } }),
      },
      select: { productId: true, bpCodeId: true },
    });
  }

  /**
   * 홈 카드 — 앱에 보이지 않는 점포는 뺀다(순서는 StoresService 가 받은 대로 맞춘다).
   * 메뉴 이름은 점포 메인과 같은 순서로 findMenusOfStores 에서 뽑는다 — 점포 수와 상관없이 쿼리 수가 같다.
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
    const subscribed = await this.subscribedOf(stores);
    const menus = await this.findMenusOfStores(subscribed, now);
    return subscribed.map((store) => ({
      storeId: store.storeId,
      address: store.address,
      image: store.imageFiles[0] ?? null,
      menuNames: menusInOrder(menus.get(store.storeId)!)
        .slice(0, 3)
        .map((m) => m.name),
    }));
  }

  /**
   * 여러 점포의 점포 메인 메뉴 목록 — findMenus 와 같은 결과를 점포 수와 상관없이 일정한 쿼리 수로 낸다(카드 · 검색).
   * productIds 를 주면 그 메뉴만 계산한다 — 순서는 점포 메인 순서 그대로다.
   */
  async findMenusOfStores(
    stores: Pick<CatalogStore, 'storeId' | 'bpCodeId'>[],
    now: Date,
    productIds?: number[],
  ): Promise<Map<number, CatalogMenus>> {
    const result = new Map<number, CatalogMenus>();
    if (!stores.length) return result;
    const today = kstToday(now);
    const storeIds = stores.map((s) => s.storeId);
    const schedules = await findSchedules(this.prisma, storeIds, today);
    const plans = stores.map((store) => {
      const schedule = schedules.get(store.storeId) ?? null;
      const list = schedule?.productList;
      const mapping = list?.storeProductLists.find(
        (m) => m.storeId === store.storeId,
      );
      const usesCategories =
        !!list && (list.isStandard || mapping?.isCategoryUsed !== false);
      return { store, schedule, list, mapping, usesCategories };
    });
    const lists = plans.flatMap((p) => (p.list ? [p.list] : []));
    const listIds = [...new Set(lists.map((l) => l.productListId))];
    const [categories, listItems] = await Promise.all([
      this.prisma.category.findMany({
        where: {
          isActive: true,
          categoryList: {
            bpCodeId: { in: stores.map((s) => s.bpCodeId) },
            isActive: true,
            OR: [{ isStandard: true }, { productListId: { in: listIds } }],
          },
        },
        include: {
          categoryList: {
            select: { bpCodeId: true, isStandard: true, productListId: true },
          },
          storeCategorySettings: {
            where: { storeId: { in: storeIds }, isUsed: false },
            select: { storeId: true },
          },
          parentCategory: {
            select: {
              isActive: true,
              storeCategorySettings: {
                where: { storeId: { in: storeIds }, isUsed: false },
                select: { storeId: true },
              },
            },
          },
          categoryProducts: {
            ...(productIds && { where: { productId: { in: productIds } } }),
            orderBy: [{ displayOrder: 'asc' }, { productId: 'asc' }],
            select: { productId: true },
          },
        },
      }),
      this.prisma.productListItem.findMany({
        where: {
          productListId: { in: listIds },
          ...(productIds && { productId: { in: productIds } }),
        },
        orderBy: { productId: 'asc' },
        select: { productListId: true, productId: true },
      }),
    ]);
    const itemsOf = groupBy(listItems, (i) => i.productListId);
    // 점포 미사용 설정 — 분류 자신과 부모의 것을 분류 번호로 한 번 묶는다
    const storesOf = (settings: { storeId: number }[]) =>
      new Set(settings.map((x) => x.storeId));
    const unusedIn = new Map(
      categories.map((c) => [c.categoryId, storesOf(c.storeCategorySettings)]),
    );
    const parentUnusedIn = new Map(
      categories.map((c) => [
        c.categoryId,
        storesOf(c.parentCategory?.storeCategorySettings ?? []),
      ]),
    );
    const wanted = productIds && new Set(productIds);
    const only = (ids: number[]) =>
      wanted ? ids.filter((id) => wanted.has(id)) : ids;
    // 점포마다 쓰는 분류와 계산할 메뉴 — usedCategoryWhere 와 같은 조건을 메모리에서 본다
    const perStore = plans.map((plan) => {
      const { store, list, usesCategories } = plan;
      const used =
        list && usesCategories
          ? categories.filter(
              (c) =>
                c.categoryList.bpCodeId === store.bpCodeId &&
                (list.isStandard
                  ? c.categoryList.isStandard
                  : c.categoryList.productListId === list.productListId) &&
                !unusedIn.get(c.categoryId)?.has(store.storeId) &&
                (c.parentCategoryId === null ||
                  (!!c.parentCategory?.isActive &&
                    !parentUnusedIn.get(c.categoryId)?.has(store.storeId))),
            )
          : [];
      const uncategorizedIds =
        list && !usesCategories
          ? only(
              (itemsOf.get(list.productListId) ?? []).map((i) => i.productId),
            )
          : [];
      const ids = [
        ...used.flatMap((c) =>
          only(c.categoryProducts.map((p) => p.productId)),
        ),
        ...uncategorizedIds,
      ];
      return { ...plan, used, uncategorizedIds, ids };
    });
    const allIds = [...new Set(perStore.flatMap((p) => p.ids))];
    const usedCategoryIds = new Set(
      perStore.flatMap((p) => p.used.map((c) => c.categoryId)),
    );
    const priceListIds = [
      ...new Set(
        perStore.flatMap((p) => {
          const { promotionId, generalId } = priceIdsOf(p.schedule, today);
          return [promotionId, generalId].filter((id) => id !== null);
        }),
      ),
    ];
    const products = allIds.length
      ? await this.prisma.product.findMany({
          where: { productId: { in: allIds } },
          include: productInclude({
            storeIds,
            productListIds: listIds,
            priceListIds,
            category: { categoryId: { in: [...usedCategoryIds] } },
            changedSettingsOnly: true,
          }),
        })
      : [];
    const productOf = new Map(products.map((p) => [p.productId, p]));
    // 점포 × 메뉴마다 관계 줄 전체를 훑지 않게 상품마다 점포 번호로 한 번 묶는다
    const settingsOf = new Map(
      products.map((p) => [
        p.productId,
        groupBy(p.storeProductSettings, (x) => x.storeId),
      ]),
    );
    const mappedOf = new Map(
      products.map((p) => [
        p.productId,
        new Set(p.productStoreMappings.map((m) => m.storeId)),
      ]),
    );
    const visibleOf = perStore.map(
      ({ store, schedule, list, mapping, used, ids }) => {
        const usedIds = new Set(used.map((c) => c.categoryId));
        return ids.flatMap((id) => {
          const row = productOf.get(id);
          if (!row || row.bpCodeId !== store.bpCodeId) return [];
          const product = catalogProductOf(row, {
            storeId: store.storeId,
            settings: settingsOf.get(id)?.get(store.storeId) ?? [],
            isStoreMapped: !!mappedOf.get(id)?.has(store.storeId),
            list,
            mapping,
            ...priceIdsOf(schedule, today),
            isUsedCategory: (categoryId) => usedIds.has(categoryId),
          });
          return product.isVisible ? [product] : [];
        });
      },
    );
    const extraOf = await this.menuExtrasOf([
      ...new Set(visibleOf.flat().map((p) => p.productId)),
    ]);
    perStore.forEach(({ store, used, uncategorizedIds }, i) => {
      const menus = new Map(
        visibleOf[i].map((p) => [p.productId, withExtras(p, extraOf)]),
      );
      result.set(store.storeId, {
        sections: buildMenuSections(
          used.map((c) => ({
            categoryId: c.categoryId,
            parentCategoryId: c.parentCategoryId,
            name: c.name,
            displayOrder: c.displayOrder,
            productIds: c.categoryProducts.map((p) => p.productId),
          })),
          (id) => menus.get(id),
        ),
        uncategorized: uncategorizedIds.flatMap((id) => menus.get(id) ?? []),
      });
    });
    return result;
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
    channel: CatalogChannel = SERVICE_CODE,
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
      channel,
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
    channel: CatalogChannel = SERVICE_CODE,
  ): Promise<CatalogMenu | null> {
    const today = kstToday(now);
    const schedule = await findSchedule(this.prisma, store.storeId, today);
    const menus = await this.menusOf(
      store,
      schedule,
      [productId],
      today,
      channel,
    );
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

  /**
   * 운영 중인 옵션 → 그 옵션의 상품. 옵션 · 옵션 묶음 · 옵션 상품이 활성이고 지워지지 않은 것만 있다.
   * 점포의 판매 중지 · 품절은 보지 않는다 — 장바구니를 열 때 되돌아오지 않는 변경만 정리하는 데 쓴다 (F-CRTEDT).
   */
  async findOperatingOptions(
    productOptionIds: number[],
  ): Promise<Map<number, number>> {
    const options = await this.prisma.productOption.findMany({
      where: {
        productOptionId: { in: productOptionIds },
        isActive: true,
        optionProduct: { isActive: true, isDeleted: false },
        // 연결 상품별 묶음은 픽업오더에서 쓰지 않는다 (MNU-06)
        productOptionSet: { isActive: true, productComponentId: null },
      },
      select: {
        productOptionId: true,
        productOptionSet: { select: { productId: true } },
      },
    });
    return new Map(
      options.map((o) => [o.productOptionId, o.productOptionSet.productId]),
    );
  }

  /** 노출 조건에 맞는 메뉴만, 목록 · 상세에 더 보일 값과 함께. */
  private async menusOf(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    schedule: Schedule,
    productIds: number[],
    today: Date,
    channel: CatalogChannel,
  ): Promise<Map<number, CatalogMenu>> {
    const products = await this.productsOf(
      store,
      schedule,
      productIds,
      today,
      channel,
    );
    const visible = [...products.values()].filter((p) => p.isVisible);
    const extraOf = await this.menuExtrasOf(visible.map((p) => p.productId));
    return new Map(
      visible.map((product) => [
        product.productId,
        withExtras(product, extraOf),
      ]),
    );
  }

  /** 메뉴 목록 · 상세에만 보일 값 — 설명 · 이미지 한 장 · 활성 뱃지 */
  private async menuExtrasOf(productIds: number[]) {
    const extras = await this.prisma.product.findMany({
      where: { productId: { in: productIds } },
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
    return new Map(extras.map((e) => [e.productId, e]));
  }

  private async productsOf(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    schedule: Schedule,
    productIds: number[],
    today: Date,
    channel: CatalogChannel = SERVICE_CODE,
  ): Promise<Map<number, CatalogProduct>> {
    const { storeId, bpCodeId } = store;
    const list = schedule?.productList;
    const ids = priceIdsOf(schedule, today);
    const products = await this.prisma.product.findMany({
      where: { bpCodeId, productId: { in: productIds } },
      include: productInclude({
        storeIds: [storeId],
        productListIds: [list?.productListId ?? 0],
        priceListIds: [ids.promotionId, ids.generalId].filter(
          (id) => id !== null,
        ),
        category: usedCategoryWhere(store, list),
        channel,
      }),
    });
    const mapping = list?.storeProductLists[0];
    return new Map(
      products.map((product) => [
        product.productId,
        catalogProductOf(product, {
          storeId,
          list,
          mapping,
          ...ids,
          // 분류는 쿼리가 이미 이 점포가 쓰는 것만 골랐다
          isUsedCategory: () => true,
        }),
      ]),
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

  /** 구독한 점포만, 받은 순서대로 */
  private async subscribedOf<T extends { storeId: number }>(
    stores: T[],
  ): Promise<T[]> {
    const subscribed = await Promise.all(
      stores.map((s) => this.isSubscribed(s.storeId)),
    );
    return stores.filter((_, i) => subscribed[i]);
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
type ScheduleList = NonNullable<Schedule>['productList'];

/** 여러 점포의 findSchedule — 같은 규칙(기간 리스트 가운데 늦게 시작한 것, 없으면 기본)으로 점포마다 하나 */
async function findSchedules(
  prisma: PrismaService,
  storeIds: number[],
  today: Date,
): Promise<Map<number, NonNullable<Schedule>>> {
  const rows = await prisma.productListSchedule.findMany({
    where: {
      storeId: { in: storeIds },
      OR: [
        {
          listRole: 'PERIOD',
          startDate: { lte: today },
          endDate: { gte: today },
        },
        { listRole: 'DEFAULT' },
      ],
    },
    orderBy: [{ startDate: 'desc' }, { productListScheduleId: 'desc' }],
    include: {
      productList: {
        include: {
          storeProductLists: { where: { storeId: { in: storeIds } } },
        },
      },
      generalPriceList: true,
      promotionPriceList: true,
    },
  });
  const byStore = new Map<number, NonNullable<Schedule>>();
  for (const role of ['PERIOD', 'DEFAULT'] as const)
    for (const row of rows)
      if (row.listRole === role && !byStore.has(row.storeId))
        byStore.set(row.storeId, row);
  return byStore;
}

/** 오늘 쓰는 프로모션 · 일반 가격 리스트 — 지워졌거나 기간 밖이면 null */
function priceIdsOf(schedule: Schedule, today: Date) {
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
  return {
    promotionId: activeId(schedule?.promotionPriceList),
    generalId: activeId(schedule?.generalPriceList),
  };
}

/** 메뉴 값을 정할 때 읽는 상품 관계 — 점포 · 리스트 조건은 부르는 쪽이 넣는다(점포 하나 또는 여럿). */
function productInclude(w: {
  storeIds: number[];
  productListIds: number[];
  priceListIds: number[];
  category: Prisma.CategoryWhereInput;
  /** 기본값(품절 아님 · 판매)과 다른 설정 줄만 — 같은 줄은 결과를 바꾸지 않는다(묶음 읽기) */
  changedSettingsOnly?: boolean;
  /** 가격 · 판매 여부를 읽을 판매 채널. 비면 픽업오더 */
  channel?: CatalogChannel;
}) {
  const serviceCode = w.channel ?? SERVICE_CODE;
  return {
    productStoreMappings: { where: { storeId: { in: w.storeIds } } },
    productListItems: { where: { productListId: { in: w.productListIds } } },
    categoryProducts: { where: { category: w.category } },
    priceListItems: {
      where: { priceListId: { in: w.priceListIds } },
      include: {
        priceListItemServicePrices: { where: { serviceCode } },
      },
    },
    storeProductSettings: {
      where: {
        storeId: { in: w.storeIds },
        ...(w.changedSettingsOnly && {
          OR: [
            { isSoldOut: true },
            {
              storeProductServiceSettings: {
                some: { serviceCode, isOnSale: false },
              },
            },
          ],
        }),
      },
      include: {
        storeProductServiceSettings: { where: { serviceCode } },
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
  } satisfies Prisma.ProductInclude;
}
type ProductRow = Prisma.ProductGetPayload<{
  include: ReturnType<typeof productInclude>;
}>;

/**
 * 한 점포에서의 메뉴 값 — 노출 조건 다섯 가지(SMN-01) · 가격 순위(SMN-04) · 품절 · 옵션.
 * 관계 줄은 여러 점포 것이 섞여 올 수 있어 여기서 이 점포 것만 본다.
 */
function groupBy<T, K>(rows: T[], keyOf: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = out.get(key);
    if (group) group.push(row);
    else out.set(key, [row]);
  }
  return out;
}

function catalogProductOf(
  product: ProductRow,
  ctx: {
    storeId: number;
    /** 이 점포의 설정 줄 · 매핑 여부를 미리 묶어 왔으면 그것을 쓴다(묶음 읽기) */
    settings?: ProductRow['storeProductSettings'];
    isStoreMapped?: boolean;
    list: ScheduleList | undefined;
    mapping: { isCategoryUsed: boolean } | undefined;
    promotionId: number | null;
    generalId: number | null;
    isUsedCategory: (categoryId: number) => boolean;
  },
): CatalogProduct {
  const { storeId, list, mapping } = ctx;
  const isStandard = list?.isStandard ?? false;
  const settings =
    ctx.settings ??
    product.storeProductSettings.filter((row) => row.storeId === storeId);
  const settingOf = (productOptionId: number | null) => {
    const setting = settings.find(
      (row) => row.productOptionId === productOptionId,
    );
    return {
      isSoldOut: setting?.isSoldOut ?? false,
      isOnSale: setting?.storeProductServiceSettings[0]?.isOnSale ?? true,
    };
  };
  const own = settingOf(null);
  const isMapped = isStandard
    ? product.isAllStores ||
      (ctx.isStoreMapped ??
        product.productStoreMappings.some((m) => m.storeId === storeId))
    : !!mapping &&
      product.productListItems.some(
        (i) => i.productListId === list?.productListId,
      );
  const isCategorized =
    (!isStandard && mapping?.isCategoryUsed === false) ||
    product.categoryProducts.some((c) => ctx.isUsedCategory(c.categoryId));
  // 비어 있으면 다음 순위 가격, 0 은 무료다 (PL-33)
  const priceOf = (id: number | null) => {
    const item = product.priceListItems.find((i) => i.priceListId === id);
    return (
      item?.priceListItemServicePrices[0]?.priceAmount ?? item?.basePriceAmount
    );
  };
  const promotion = priceOf(ctx.promotionId);
  const listPrice = priceOf(ctx.generalId) ?? product.standardPriceAmount;
  return {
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
  };
}

type MenuExtra = {
  description: string | null;
  productImageFiles: CatalogFile[];
  productBadgeMappings: { productBadge: { name: string; color: string } }[];
};
function withExtras(
  product: CatalogProduct,
  extraOf: Map<number, MenuExtra>,
): CatalogMenu {
  const extra = extraOf.get(product.productId);
  return {
    ...product,
    description: extra?.description ?? null,
    image: extra?.productImageFiles[0] ?? null,
    badges: extra?.productBadgeMappings.map((m) => m.productBadge) ?? [],
  };
}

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
