import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { isProduction } from '../../config/profile';
import { DB_ENUMS } from '../../enums/db-enums.generated';
import { PrismaService } from '../../prisma/prisma.service';
import { type OptionalStorage, STORAGE } from '../../storage/storage.module';
import type { StorageService } from '../../storage/storage.service';
import { breakTimesOf } from '../../stores/store-operation-info';
import { dateOnly } from '../../common/date-only';
import {
  type CatalogChannel,
  type CatalogFile,
  type CatalogMenu,
  type CatalogStore,
  type CatalogStoreDetail,
  type CatalogStoreSummary,
  StoreCatalogService,
} from '../catalog/store-catalog.service';
import { menusInOrder } from '../catalog/menu-sections';
import { posError } from '../../pos/pos-error';
import type { PosMenuDetailResponseDto } from './dto/pos-menu.response.dto';
import type {
  PickupMenuDetailResponseDto,
  PickupMenuDto,
  PickupStoreInfoResponseDto,
  PickupStoreMenusResponseDto,
  PickupStoreNoticeDto,
  PickupStoreCardListResponseDto,
  PickupStoreResponseDto,
  PickupStoreListResponseDto,
  PickupStoreSearchResponseDto,
  PickupStoreSummaryDto,
} from './dto/pickup-store.response.dto';
import { isOpenForBusiness } from './store-open';
import { minPickupMinutesOf } from '../orders/order-rules';

export const STORE_NOT_FOUND = '점포를 찾을 수 없습니다.';
export const MENU_NOT_FOUND = '메뉴를 찾을 수 없습니다.';
const AMENITY_LABELS = new Map(DB_ENUMS.StoreAmenity);

/** 홈 목록 · 카드 · 검색 · 점포 메인 · 매장정보 · 메뉴 상세 (API 1 ~ 7). 1팀 표는 StoreCatalogService 로만 읽는다. */
@Injectable()
export class StoresService {
  private readonly logger = new Logger(StoresService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: StoreCatalogService,
    @Inject(STORAGE) private readonly storage: OptionalStorage,
  ) {
    // 고객 앱에는 503 이 나는 곳이 없어 저장소 설정이 빠진 것이 드러나지 않는다 — 기동 때 한 번 남긴다
    if (!storage && isProduction())
      this.logger.warn(
        '첨부파일 저장소 설정이 없어 픽업 이미지 주소를 모두 null 로 준다',
      );
  }

  /** 점포 메인 머리 (API 4) — customerId 가 있으면 내 찜 여부를 본다(비회원은 false). */
  async store(
    storeId: number,
    customerId: number | null,
    now = new Date(),
  ): Promise<PickupStoreResponseDto> {
    const store = await this.detailOrThrow(storeId, now);
    const [open, counts, images, favorite] = await Promise.all([
      this.openStoreIds([storeId], now),
      this.countsOf([storeId]),
      this.sign(store.images, (s, f) =>
        s.downloadUrl(f.storageKey, f.fileName),
      ),
      customerId === null
        ? null
        : this.prisma.pickupStoreFavorite.findUnique({
            where: { customerId_storeId: { customerId, storeId } },
            select: { storeId: true },
          }),
    ]);
    return {
      storeId,
      name: store.name,
      introduction: store.introduction,
      notice: noticeOf(store),
      images: images.map((url) => ({ url })),
      isOpen: open.has(storeId),
      ...counts(storeId),
      isFavorite: !!favorite,
    };
  }

  /** 홈 목록 (API 1) — 앱에 보이는 점포 전체. 거리 · 5km · 정렬은 앱이 한다 (F-STRLST · MBR-46). */
  async list(now = new Date()): Promise<PickupStoreListResponseDto> {
    const items = await this.summariesOf(
      await this.catalog.findVisibleStores(),
      now,
    );
    return { items, total: items.length };
  }

  /**
   * 점포 · 메뉴 검색 (API 3, F-STRSCH) — [매장] 점포명에 검색어가 든 점포, [메뉴] 메뉴명에 검색어가 든 노출 메뉴를 파는 점포마다 한 줄.
   * 거리 · 5km · 정렬은 앱이 한다. 검색어(DTO 가 앞뒤 공백을 지운다)가 비면 둘 다 빈 결과다.
   */
  async search(
    q: string,
    now = new Date(),
  ): Promise<PickupStoreSearchResponseDto> {
    if (!q)
      return {
        stores: { items: [], total: 0 },
        menuStores: { items: [], total: 0 },
      };
    const [named, products] = await Promise.all([
      this.catalog.findVisibleStores({ name: q }),
      this.catalog.findProductsByName(q),
    ]);
    const candidates = products.length
      ? await this.catalog.findVisibleStores({
          bpCodeIds: [...new Set(products.map((p) => p.bpCodeId))],
        })
      : [];
    const menus = await this.catalog.findMenusOfStores(
      candidates,
      now,
      products.map((p) => p.productId),
    );
    const representative = new Map(
      candidates.flatMap((store) => {
        const menu = representativeMenu(
          menusInOrder(menus.get(store.storeId)!),
          q,
        );
        return menu ? [[store.storeId, menu] as const] : [];
      }),
    );
    const sold = candidates.filter((s) => representative.has(s.storeId));
    const summaries = await this.summariesOf(
      [...new Map([...named, ...sold].map((s) => [s.storeId, s])).values()],
      now,
    );
    const summaryOf = new Map(summaries.map((s) => [s.storeId, s]));
    const storeItems = named.map((s) => summaryOf.get(s.storeId)!);
    const menuItems = sold.map((s) => {
      const menu = representative.get(s.storeId)!;
      return {
        ...summaryOf.get(s.storeId)!,
        menu: { name: menu.name, priceAmount: menu.priceAmount },
      };
    });
    return {
      stores: { items: storeItems, total: storeItems.length },
      menuStores: { items: menuItems, total: menuItems.length },
    };
  }

  /** 목록 한 줄 — 좌표 · 영업중 · 찜 수 · 주문수 (홈 · 검색 · 찜 목록이 같이 쓴다). 받은 순서대로. */
  async summariesOf(
    stores: CatalogStoreSummary[],
    now: Date,
  ): Promise<PickupStoreSummaryDto[]> {
    const ids = stores.map((s) => s.storeId);
    const [open, counts] = await Promise.all([
      this.openStoreIds(ids, now),
      this.countsOf(ids),
    ]);
    return stores.map((s) => ({
      storeId: s.storeId,
      name: s.name,
      latitude: s.latitude,
      longitude: s.longitude,
      isOpen: open.has(s.storeId),
      ...counts(s.storeId),
    }));
  }

  /** 홈 카드 (API 2) — 받은 순서대로, 앱에 보이지 않는 점포는 뺀다. 사진은 썸네일이다. */
  async cards(
    storeIds: number[],
    now = new Date(),
  ): Promise<PickupStoreCardListResponseDto> {
    const cards = await this.catalog.findStoreCards(storeIds, now);
    const urls = await this.sign(
      cards.map((c) => c.image),
      (s, f) => s.thumbnailUrl(f.storageKey),
    );
    const cardOf = new Map(
      cards.map((c, i) => [
        c.storeId,
        {
          storeId: c.storeId,
          address: c.address,
          imageUrl: urls[i],
          menuNames: c.menuNames,
        },
      ]),
    );
    const items = storeIds.flatMap((id) => cardOf.get(id) ?? []);
    return { items, total: items.length };
  }

  async info(
    storeId: number,
    now = new Date(),
  ): Promise<PickupStoreInfoResponseDto> {
    const [store, setting] = await Promise.all([
      this.detailOrThrow(storeId, now),
      this.prisma.pickupStoreSetting.findUnique({
        where: { storeId },
        select: { minPickupMinutes: true },
      }),
    ]);
    return {
      storeId,
      name: store.name,
      bizCeoName: store.bizCeoName,
      bizRegistrationNumber: store.bizRegistrationNumber,
      address: store.address,
      latitude: store.latitude,
      longitude: store.longitude,
      phone: store.phone,
      businessHours: store.businessHours.map(
        ({ breakStartTime, breakEndTime, ...hour }) => {
          void breakStartTime;
          void breakEndTime;
          return hour;
        },
      ),
      breakTimes: breakTimesOf(store.businessHours),
      introduction: store.introduction,
      notice: noticeOf(store),
      amenities: store.amenities.map((value) => ({
        value,
        label: AMENITY_LABELS.get(value) ?? value,
      })),
      snsUrl: store.snsUrl,
      minPickupMinutes: minPickupMinutesOf(setting),
    };
  }

  async menus(
    storeId: number,
    now = new Date(),
  ): Promise<PickupStoreMenusResponseDto> {
    return this.menusFor(await this.storeOrThrow(storeId), now);
  }

  /** 토스 POS 플러그인의 메뉴 목록 — 토큰의 점포를 POS 판매 채널로. 모양은 픽업 메뉴 목록과 같다. */
  async posMenus(
    storeId: number,
    now = new Date(),
  ): Promise<PickupStoreMenusResponseDto> {
    return this.menusFor(await this.posStoreOrThrow(storeId), now, 'POS');
  }

  /** 토스 POS 플러그인의 메뉴 상세 — 영업 여부(isOpen)는 매장에서 쓸 일이 없어 뺀다. */
  async posMenu(
    storeId: number,
    productId: number,
    now = new Date(),
  ): Promise<PosMenuDetailResponseDto> {
    const store = await this.posStoreOrThrow(storeId);
    const menu = await this.catalog.findMenu(store, productId, now, 'POS');
    if (!menu)
      throw posError(HttpStatus.NOT_FOUND, 'MENU_NOT_FOUND', MENU_NOT_FOUND);
    const [imageUrl] = await this.sign([menu.image], (s, f) =>
      s.downloadUrl(f.storageKey, f.fileName),
    );
    return { ...menuFields(menu), imageUrl, optionSets: menu.optionSets };
  }

  private async menusFor(
    store: Pick<CatalogStore, 'storeId' | 'bpCodeId'>,
    now: Date,
    channel?: CatalogChannel,
  ): Promise<PickupStoreMenusResponseDto> {
    const { sections, uncategorized } = await this.catalog.findMenus(
      store,
      now,
      ...(channel ? [channel] : []),
    );
    // 같은 메뉴가 여러 분류에 있어도 서명은 한 번만 한다
    const menus = menusInOrder({ sections, uncategorized });
    const urls = await this.sign(
      menus.map((m) => m.image),
      (s, f) => s.thumbnailUrl(f.storageKey),
    );
    const urlOf = new Map(menus.map((m, i) => [m.productId, urls[i]]));
    const row = (m: CatalogMenu): PickupMenuDto => ({
      ...menuFields(m),
      imageUrl: urlOf.get(m.productId) ?? null,
    });
    return {
      sections: sections.map((s) => ({
        ...s,
        menus: s.menus.map(row),
        groups: s.groups.map((g) => ({ ...g, menus: g.menus.map(row) })),
      })),
      uncategorized: uncategorized.map(row),
    };
  }

  async menu(
    storeId: number,
    productId: number,
    now = new Date(),
  ): Promise<PickupMenuDetailResponseDto> {
    const store = await this.storeOrThrow(storeId);
    const menu = await this.catalog.findMenu(store, productId, now);
    if (!menu) throw new NotFoundException(MENU_NOT_FOUND);
    const [[imageUrl], open] = await Promise.all([
      this.sign([menu.image], (s, f) =>
        s.downloadUrl(f.storageKey, f.fileName),
      ),
      this.openStoreIds([storeId], now),
    ]);
    return {
      ...menuFields(menu),
      imageUrl,
      isOpen: open.has(storeId),
      optionSets: menu.optionSets,
    };
  }

  private async storeOrThrow(storeId: number) {
    const store = await this.catalog.findStore(storeId);
    if (!store) throw new NotFoundException(STORE_NOT_FOUND);
    return store;
  }

  private async posStoreOrThrow(storeId: number) {
    const store = await this.catalog.findPosStore(storeId);
    if (!store)
      throw posError(HttpStatus.NOT_FOUND, 'STORE_NOT_FOUND', STORE_NOT_FOUND);
    return store;
  }

  private async detailOrThrow(storeId: number, now: Date) {
    const store = await this.catalog.findStoreDetail(storeId, now);
    if (!store) throw new NotFoundException(STORE_NOT_FOUND);
    return store;
  }

  /**
   * 영업중인 점포 — 주문받기 · 연결 신호를 읽는 유일한 곳이다. 그 값은 매장 PC 쪽이 쓰고 저장할 표가 바뀔 수 있어,
   * 바뀌면 여기와 isOpenForBusiness, info 의 도착 최소 시간 조회를 고친다. 설정 행이 없는 점포는 준비중이다.
   */
  private async openStoreIds(
    storeIds: number[],
    now: Date,
  ): Promise<Set<number>> {
    const settings = await this.prisma.pickupStoreSetting.findMany({
      where: { storeId: { in: storeIds } },
      select: { storeId: true, isAcceptingOrders: true, lastHeartbeatAt: true },
    });
    return new Set(
      settings.filter((s) => isOpenForBusiness(s, now)).map((s) => s.storeId),
    );
  }

  /**
   * 주문수(픽업완료만 · 전체 기간)와 찜 수 — 홈 · 점포 메인이 같은 수를 쓴다 (F-STRLST).
   * ponytail: 요청마다 센다. 목록이 200ms 를 넘으면 점포별 칸으로 쌓는다.
   */
  private async countsOf(storeIds: number[]) {
    const [orders, favorites] = await Promise.all([
      this.prisma.pickupOrder.groupBy({
        by: ['storeId'],
        where: { storeId: { in: storeIds }, status: 'PICKED_UP' },
        _count: { _all: true },
      }),
      this.prisma.pickupStoreFavorite.groupBy({
        by: ['storeId'],
        where: { storeId: { in: storeIds } },
        _count: { _all: true },
      }),
    ]);
    const orderOf = new Map(orders.map((r) => [r.storeId, r._count._all]));
    const favoriteOf = new Map(
      favorites.map((r) => [r.storeId, r._count._all]),
    );
    return (storeId: number) => ({
      orderCount: orderOf.get(storeId) ?? 0,
      favoriteCount: favoriteOf.get(storeId) ?? 0,
    });
  }

  /** 서명이 실패해도 조회는 막지 않는다 — null 로 두고 몇 건인지와 첫 키 · 원인을 한 줄로 남긴다. 저장소 설정이 없으면 모두 null. */
  private async sign(
    files: (CatalogFile | null)[],
    urlOf: (
      storage: StorageService,
      file: CatalogFile,
    ) => Promise<string | null>,
  ): Promise<(string | null)[]> {
    const storage = this.storage;
    if (!storage) return files.map(() => null);
    const failures: { key: string; error: unknown }[] = [];
    const urls = await Promise.all(
      files.map(async (file) => {
        if (!file) return null;
        try {
          return await urlOf(storage, file);
        } catch (error) {
          failures.push({ key: file.storageKey, error });
          return null;
        }
      }),
    );
    if (failures.length)
      this.logger.warn(
        `픽업 이미지 서명 주소를 만들지 못했다 ${failures.length}/${files.filter(Boolean).length}건 첫 key=${failures[0].key}`,
        stackOf(failures[0].error),
      );
    return urls;
  }
}

/**
 * 대표 메뉴 (F-STRSCH) — 맞은 메뉴 가운데 이름이 검색어와 똑같은 것(대소문자 무시), 없으면 점포 메인에서 가장 앞의 것.
 * menus 는 점포 메인 순서이고 검색어에 맞은 메뉴만 있다.
 */
export function representativeMenu<T extends { name: string }>(
  menus: T[],
  q: string,
): T | undefined {
  const lower = q.toLowerCase();
  return menus.find((m) => m.name.toLowerCase() === lower) ?? menus[0];
}

function noticeOf({ notice }: CatalogStoreDetail): PickupStoreNoticeDto | null {
  return (
    notice && {
      content: notice.content,
      startDate: dateOnly(notice.startDate),
      endDate: dateOnly(notice.endDate),
    }
  );
}

function menuFields(m: CatalogMenu) {
  return {
    productId: m.productId,
    name: m.name,
    description: m.description,
    priceAmount: m.priceAmount,
    listPriceAmount: m.listPriceAmount,
    isSoldOut: m.isSoldOut,
    badges: m.badges,
  };
}

function stackOf(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
}
