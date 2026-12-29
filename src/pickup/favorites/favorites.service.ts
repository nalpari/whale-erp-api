import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { INVALID_SESSION_MESSAGE } from '../../auth-session/auth-session.service';
import { PrismaService } from '../../prisma/prisma.service';
import { menusInOrder } from '../catalog/menu-sections';
import { StoreCatalogService } from '../catalog/store-catalog.service';
import { STORE_NOT_FOUND, StoresService } from '../stores/stores.service';
import type { PickupFavoriteListResponseDto } from './dto/pickup-favorite.response.dto';

/** 회원마다 찜할 수 있는 점포 수 (FAV-04) — 숨긴 찜은 세지 않는다 */
export const FAVORITE_LIMIT = 100;
export const FAVORITE_LIMIT_REACHED = '즐겨찾기는 100개까지 넣을 수 있습니다.';

/** 점포 즐겨찾기 (API 8 ~ 10, F-FAVSTR · PL-FAVSTR). 숨긴 찜(앱 노출 조건에서 빠진 점포)은 지우지 않고 목록 · 개수에서 뺀다(FAV-05). */
@Injectable()
export class FavoritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: StoreCatalogService,
    private readonly stores: StoresService,
  ) {}

  /**
   * 내 찜 전체의 간단한 목록 (FAV-12) — 최근 찜한 순. 정렬 · [영업중] 거르기는 앱이 한다.
   * 검색어(DTO 가 앞뒤 공백을 지운다)가 있으면 점포명이나 그 점포의 노출 메뉴명에 든 찜만 (FAV-17). 비었으면 전체.
   */
  async list(
    customerId: number,
    q: string | undefined,
    now = new Date(),
  ): Promise<PickupFavoriteListResponseDto> {
    const favorites = await this.prisma.pickupStoreFavorite.findMany({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }, { storeId: 'asc' }],
      select: { storeId: true, createdAt: true },
    });
    let stores = await this.catalog.findVisibleStores({
      storeIds: favorites.map((f) => f.storeId),
    });
    if (q) stores = await this.matching(stores, q, now);
    const summaryOf = new Map(
      (await this.stores.summariesOf(stores, now)).map((s) => [s.storeId, s]),
    );
    const items = favorites.flatMap((f) => {
      const summary = summaryOf.get(f.storeId);
      return summary ? [{ ...summary, favoritedAt: f.createdAt }] : [];
    });
    return { items, total: items.length };
  }

  /**
   * 찜 넣기 (FAV-03 · 04) — 이미 있으면(숨긴 찜이어도) 개수와 상관없이 그대로 성공. 앱에 보이지 않는 점포는 404, 보이는 찜이 100개면 409.
   * 같은 고객의 동시 요청이 100개를 넘기지 않게 고객마다 잠그고, 잠근 트랜잭션의 연결 하나로만 읽는다.
   * 가드가 확인한 뒤 탈퇴했을 수 있다 — 탈퇴(회원 행 FOR UPDATE → 찜 삭제)가 지운 뒤 다시 넣지 않게 회원 행을 먼저 잠근다.
   */
  async add(customerId: number, storeId: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const [customer] = await tx.$queryRaw<
        { customerId: number }[]
      >`SELECT customer_id AS "customerId" FROM customers WHERE customer_id = ${customerId} AND status = 'ACTIVE' FOR KEY SHARE`;
      if (!customer) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pickup_store_favorites:${customerId}`}))`;
      const mine = await tx.pickupStoreFavorite.findMany({
        where: { customerId },
        select: { storeId: true },
      });
      if (mine.some((f) => f.storeId === storeId)) return;
      const visible = await this.catalog.findVisibleStores(
        { storeIds: [storeId, ...mine.map((f) => f.storeId)] },
        tx,
      );
      if (!visible.some((s) => s.storeId === storeId))
        throw new NotFoundException(STORE_NOT_FOUND);
      if (visible.length - 1 >= FAVORITE_LIMIT)
        throw new ConflictException(FAVORITE_LIMIT_REACHED);
      await tx.pickupStoreFavorite.create({ data: { customerId, storeId } });
    });
  }

  /** 찜 빼기 — 숨긴 점포의 찜도 뺀다. 없어도 성공 */
  async remove(customerId: number, storeId: number): Promise<void> {
    await this.prisma.pickupStoreFavorite.deleteMany({
      where: { customerId, storeId },
    });
  }

  /** 점포명이나 노출 메뉴명에 검색어가 든 점포만 (FAV-17) */
  private async matching<
    T extends { storeId: number; bpCodeId: number; name: string },
  >(stores: T[], q: string, now: Date): Promise<T[]> {
    const lower = q.toLowerCase();
    const byName = new Set(
      stores
        .filter((s) => s.name.toLowerCase().includes(lower))
        .map((s) => s.storeId),
    );
    const rest = stores.filter((s) => !byName.has(s.storeId));
    const products = rest.length
      ? await this.catalog.findProductsByName(q, [
          ...new Set(rest.map((s) => s.bpCodeId)),
        ])
      : [];
    const menus = products.length
      ? await this.catalog.findMenusOfStores(
          rest,
          now,
          products.map((p) => p.productId),
        )
      : undefined;
    return stores.filter((s) => {
      const found = menus?.get(s.storeId);
      return (
        byName.has(s.storeId) || (!!found && menusInOrder(found).length > 0)
      );
    });
  }
}
