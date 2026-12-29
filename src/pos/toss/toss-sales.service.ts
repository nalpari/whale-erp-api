import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { posError, sessionExpired } from '../pos-error';

/**
 * 토스 POS 매출 보고. 플러그인이 웨일ERP 상품이 포함된 주문의 결제(SDK `payment` 의 `paid`)를 알리면 그 가맹점의 첫 매출
 * 시각을 한 번 기록한다. 기록된 가맹점은 다른 점포로 옮길 수 없다(2026-12-29 사용자).
 */
@Injectable()
export class PosTossSalesService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: { sessionId: number; storeId: number }): Promise<void> {
    const session = await this.prisma.posSession.findUnique({
      where: { posSessionId: input.sessionId },
      select: { tossMerchantId: true },
    });
    if (!session?.tossMerchantId)
      throw posError(
        HttpStatus.FORBIDDEN,
        'TOSS_SESSION_REQUIRED',
        '토스 POS 플러그인으로 로그인한 접속만 매출을 보고할 수 있습니다.',
      );
    // 점포 조건 — 그 사이 다른 점포로 옮겨졌으면 옛 점포의 보고는 기록하지 않는다.
    const { count } = await this.prisma.posTossMerchant.updateMany({
      where: {
        tossMerchantId: session.tossMerchantId,
        storeId: input.storeId,
        firstSaleAt: null,
      },
      data: { firstSaleAt: new Date() },
    });
    if (count > 0) return;
    // 0건이면 이미 기록됐거나 연결이 옮겨졌다. 옮겨졌으면 401 — 플러그인이 다시 로그인해 새 점포로 다시 보고한다.
    // 조용히 204 로 답하면 결제가 있었는데도 첫 매출이 기록되지 않아 점포 변경이 계속 열린다.
    const link = await this.prisma.posTossMerchant.findUnique({
      where: { tossMerchantId: session.tossMerchantId },
      select: { storeId: true },
    });
    if (link?.storeId !== input.storeId) throw sessionExpired();
  }
}
