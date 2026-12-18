import type { Prisma } from '@prisma/client';

/**
 * 오늘 노출되는 상품 리스트 스케줄 줄 — 기간 안인 기간 리스트, 없으면 기본 리스트 (SMN-01).
 * 기간이 겹칠 때의 규칙은 1팀 미정(문의 Q9)이라 늦게 시작한 것을 쓴다.
 */
export async function scheduleOn<T extends Prisma.ProductListScheduleInclude>(
  db: Pick<Prisma.TransactionClient, 'productListSchedule'>,
  storeId: number,
  today: Date,
  include: T,
): Promise<Prisma.ProductListScheduleGetPayload<{ include: T }> | null> {
  return (
    (await db.productListSchedule.findFirst({
      where: {
        storeId,
        listRole: 'PERIOD',
        startDate: { lte: today },
        endDate: { gte: today },
      },
      orderBy: [{ startDate: 'desc' }, { productListScheduleId: 'desc' }],
      include,
    })) ??
    (await db.productListSchedule.findFirst({
      where: { storeId, listRole: 'DEFAULT' },
      include,
    }))
  );
}
