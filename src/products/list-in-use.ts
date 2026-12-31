import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { notEndedWhere } from '../base-info/store-schedule';
import { kstDayStart } from '../staff-members/kst-date';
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
 * 상품 리스트를 쓰는 점포 — 점포 상품 관리에서 이 리스트를 고른 끝나지 않은 줄(종료일이 없거나 오늘 이후 — 지금 · 예정된 기본 · 기간)이
 * 있는 점포. 적용 점포로 넣기만 하고 고르지 않았거나, 끝난 줄(지난 기간 · 익일부터 복사로 끝난 기본)뿐이면 쓰는 점포가 아니다
 * (2026-12-30 사용자 결정 — 그 전에는 적용 점포면 막았다). 오늘 바뀌거나 삭제되기 전 값도 든다(오늘 앞서 판 주문에 쓰였을 수 있다).
 * 카테고리 리스트는 연결된 상품 리스트로 묻는다. 상품 리스트가 없으면(표준 카테고리) 빈 목록이다. today 는 한국 날짜(kstToday)다.
 */
export async function inUseStoresOfProductList(
  db: Db,
  productListId: number | null,
  today: Date,
): Promise<InUseStoreDto[]> {
  if (productListId === null) return [];
  const changedToday = await storesChangedTodayWith(
    db,
    (r) => r.productListId === productListId,
    today,
  );
  return db.store.findMany({
    where: {
      ...OPEN,
      OR: [
        {
          productListSchedules: {
            some: { AND: [notEndedWhere(today), { productListId }] },
          },
        },
        { storeId: { in: changedToday } },
      ],
    },
    orderBy: ORDER,
    select: SELECT,
  });
}

/**
 * 적용 점포에서 빼려는 점포 중 이 상품 리스트로 판매하는 점포 — 노출 줄이 이 리스트를 거는 점포. 끝나지 않은 줄(지금 · 앞으로의
 * 기본 · 기간)만 든다 — 익일부터 복사로 끝난 기본 줄은 들지 않는다. 폐점 · 삭제한 점포는 들지 않는다(OPEN). 노출 줄에 걸지 않았거나 끝난 기간 줄뿐인 점포는 뺄 수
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
          ...notEndedWhere(today),
        },
      },
    },
    orderBy: ORDER,
    select: SELECT,
  });
}

/**
 * 가격 리스트를 쓰는 점포 — 일반이나 프로모션으로 선택한 노출 줄 중 끝나지 않은 줄(종료일이 없거나 오늘 이후 — 지금 · 예정된 기본
 * 줄도)의 점포. 익일부터 복사로 끝난 기본 줄만 건 가격 리스트는 쓰는 중이 아니다. 오늘 바뀌거나 삭제되기 전 값도 든다(오늘 앞서 판
 * 주문에 쓰였을 수 있다). today 는 한국 날짜(kstToday)다.
 */
export async function inUseStoresOfPriceList(
  db: Db,
  priceListId: number,
  today: Date,
): Promise<InUseStoreDto[]> {
  const changedToday = await storesChangedTodayWith(
    db,
    (r) =>
      r.generalPriceListId === priceListId ||
      r.promotionPriceListId === priceListId,
    today,
  );
  return db.store.findMany({
    where: {
      ...OPEN,
      OR: [
        {
          productListSchedules: {
            some: {
              AND: [notEndedWhere(today), { OR: priceListIs(priceListId) }],
            },
          },
        },
        { storeId: { in: changedToday } },
      ],
    },
    orderBy: ORDER,
    select: SELECT,
  });
}

/** 일정 줄 한 값 — 오늘 바뀐 줄을 볼 때 이 값이 그 리스트를 걸었는지 가린다 */
type ScheduleValue = {
  productListId: number;
  generalPriceListId: number | null;
  promotionPriceListId: number | null;
};

/**
 * 오늘 바뀐 일정 줄 중, 오늘 어느 때라도 그 리스트를 건(uses), 오늘을 품은 값이었던 줄의 점포 — 앞으로의 기간 줄을 오늘 넣었다가
 * 뺀 것은 오늘 팔지 않았으니 들지 않는다 — 오늘 남긴 이력 줄(바뀐 뒤 값 · 삭제된
 * 값)과 오늘 0시의 값(그 줄의 오늘 전 마지막 이력)을 본다.
 */
async function storesChangedTodayWith(
  db: Db,
  uses: (row: ScheduleValue) => boolean,
  today: Date,
): Promise<number[]> {
  const dayStart = kstDayStart(today);
  // shortcut: 오늘 바뀐 줄을 모든 BP 에서 찾는다(created_at 만의 인덱스 없음) — 하루 변경이 많아지면 BP 로 좁히거나 인덱스를 더한다
  const changed = await db.productListScheduleHistory.findMany({
    where: { createdAt: { gte: dayStart } },
    select: { productListScheduleId: true },
    distinct: ['productListScheduleId'],
  });
  if (!changed.length) return [];
  const ids = changed.map((r) => r.productListScheduleId);
  const select = {
    storeId: true,
    changeType: true,
    startDate: true,
    endDate: true,
    productListId: true,
    generalPriceListId: true,
    promotionPriceListId: true,
  } as const;
  const [todays, atDayStart] = await Promise.all([
    db.productListScheduleHistory.findMany({
      where: {
        productListScheduleId: { in: ids },
        createdAt: { gte: dayStart },
      },
      select,
    }),
    db.productListScheduleHistory.findMany({
      where: {
        productListScheduleId: { in: ids },
        createdAt: { lt: dayStart },
      },
      orderBy: [
        { productListScheduleId: 'asc' },
        { createdAt: 'desc' },
        { productListScheduleHistoryId: 'desc' },
      ],
      distinct: ['productListScheduleId'],
      select,
    }),
  ]);
  const used = (r: (typeof todays)[number], wasLive: boolean) =>
    wasLive &&
    (!r.startDate || r.startDate <= today) &&
    (!r.endDate || r.endDate >= today) &&
    uses(r);
  return [
    ...new Set(
      [
        ...todays.filter((r) => used(r, true)),
        ...atDayStart.filter((r) => used(r, r.changeType !== 'DELETE')),
      ].map((r) => r.storeId),
    ),
  ];
}

const priceListIs = (priceListId: number) => [
  { generalPriceListId: priceListId },
  { promotionPriceListId: priceListId },
];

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
