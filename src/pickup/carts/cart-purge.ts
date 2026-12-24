import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/** 회원 장바구니는 마지막으로 바꾼 때부터 7일 보관한다 (F-CRTEDT). */
export const CART_RETENTION_MS = 7 * 24 * 60 * 60_000;

/** 마지막으로 바꾼 때부터 7일이 지난 장바구니를 지우고 지운 수를 돌려준다. 줄 · 옵션은 외래키로 함께 지워진다. */
export async function purgeExpiredCarts(
  prisma: Pick<PrismaService, 'pickupCart'>,
  now: Date,
): Promise<number> {
  const { count } = await prisma.pickupCart.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - CART_RETENTION_MS) } },
  });
  return count;
}

@Injectable()
export class CartPurgeScheduler {
  private readonly logger = new Logger(CartPurgeScheduler.name);

  constructor(private readonly prisma: PrismaService) {}

  // 하루 한 번이면 된다. 여러 서버가 함께 돌아도 지울 것을 지울 뿐이라 잠그지 않는다.
  @Cron('0 20 4 * * *', { name: 'pickup-cart-purge', timeZone: 'Asia/Seoul' })
  async purge(): Promise<void> {
    const purged = await purgeExpiredCarts(this.prisma, new Date());
    if (purged) this.logger.log(`pickup-cart-purge purged=${purged}`);
  }
}
