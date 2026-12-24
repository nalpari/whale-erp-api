import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { InUseStoreDto } from './dto/list-in-use.response.dto';

type Db = Prisma.TransactionClient | PrismaService;

// 판정과 막기는 BP 의 products 잠금(baseInfoWrite) 안에서 돈다. 점포가 리스트 · 가격 리스트를 고르게 하는 쓰기(점포 적용 설정 등)도
// 같은 잠금을 잡아야 한다 — 아니면 삭제와 겹쳐 지운 리스트를 고른 점포가 생기고, 적용 점포 빼기와 겹쳐 적용되지 않은 리스트로
// 판매하는 점포가 생긴다.

/** 쓰는 점포가 있어 비활성 · 미사용 · 삭제를 막거나, 판매하는 점포를 적용 점포에서 빼려 해 막은 409 의 code */
export const LIST_IN_USE_BY_STORES = 'LIST_IN_USE_BY_STORES';

const SELECT = {
  storeId: true,
  storeCode: true,
  name: true,
  storeTypeCode: true,
  storeStatusCode: true,
} satisfies Prisma.StoreSelect;
const ORDER = [
  { name: 'asc' },
  { storeId: 'asc' },
] satisfies Prisma.StoreOrderByWithRelationInput[];
/** 폐점 · 삭제한 점포는 쓰는 점포가 아니다 */
const OPEN = { isDeleted: false, storeStatusCode: { not: 'CLOSED' } } as const;

/**
 * 상품 리스트를 쓰는 점포 — 그 리스트를 적용한 점포. 카테고리 리스트는 연결된 상품 리스트로 묻는다. 상품 리스트가 없으면(표준
 * 카테고리) 빈 목록이다.
 */
export async function inUseStoresOfProductList(
  db: Db,
  productListId: number | null,
): Promise<InUseStoreDto[]> {
  if (productListId === null) return [];
  return db.store.findMany({
    where: { ...OPEN, storeProductLists: { some: { productListId } } },
    orderBy: ORDER,
    select: SELECT,
  });
}

/**
 * 적용 점포에서 빼려는 점포 중 이 상품 리스트로 판매하는 점포 — 노출 줄이 이 리스트를 거는 점포. 기본 줄은 늘, 기간 줄은 끝나지
 * 않은 것(앞으로의 것 포함)만 든다. 폐점 · 삭제한 점포는 들지 않는다(OPEN). 노출 줄에 걸지 않았거나 끝난 기간 줄뿐인 점포는 뺄 수
 * 있다. today 는 한국 날짜(kstToday)다.
 */
export async function scheduledStoresOfProductList(
  db: Db,
  productListId: number,
  storeIds: number[],
  today: Date,
): Promise<InUseStoreDto[]> {
  if (!storeIds.length) return [];
  return db.store.findMany({
    where: {
      ...OPEN,
      storeId: { in: storeIds },
      productListSchedules: {
        some: {
          productListId,
          OR: [{ listRole: 'DEFAULT' }, { endDate: { gte: today } }],
        },
      },
    },
    orderBy: ORDER,
    select: SELECT,
  });
}

/**
 * 가격 리스트를 쓰는 점포 — 일반이나 프로모션으로 고른 노출 줄 중 적용 기간이 끝나지 않은 줄의 점포. 기본 줄은 기간이 없어
 * 늘 든다. today 는 한국 날짜(kstToday)다.
 */
export async function inUseStoresOfPriceList(
  db: Db,
  priceListId: number,
  today: Date,
): Promise<InUseStoreDto[]> {
  return db.store.findMany({
    where: {
      ...OPEN,
      productListSchedules: {
        some: {
          AND: [
            { OR: [{ listRole: 'DEFAULT' }, { endDate: { gte: today } }] },
            {
              OR: [
                { generalPriceListId: priceListId },
                { promotionPriceListId: priceListId },
              ],
            },
          ],
        },
      },
    },
    orderBy: ORDER,
    select: SELECT,
  });
}

/** 쓰는 점포가 있으면 409 `LIST_IN_USE_BY_STORES` 와 그 점포들. */
export function assertNotInUse(stores: InUseStoreDto[], message: string): void {
  if (!stores.length) return;
  throw new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: LIST_IN_USE_BY_STORES,
    message,
    stores,
  });
}
