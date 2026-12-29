import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AdminScopeService } from '../../admin-scope/admin-scope.service';
import {
  ACCESS_DENIED_MESSAGE,
  ACCOUNT_UNAVAILABLE_MESSAGE,
} from '../../auth/access-messages';
import { PrismaService } from '../../prisma/prisma.service';

/** 가맹점 ID 모양(pos_toss_merchants CHECK 와 같다) — 아니면 조회 없이 404 */
const TOSS_MERCHANT_ID = /^[0-9]{1,20}$/;

export const TOSS_MERCHANT_NOT_FOUND_MESSAGE =
  '토스 가맹점 연결을 찾을 수 없습니다.';

/**
 * 토스 가맹점 ↔ 점포 연결의 운영 관리. 가맹점 ID 와 사업자등록번호는 플러그인이 보내는 값이라 서버가 진위를 확인할 수
 * 없어, 남의 가맹점을 먼저 연결해 실제 주인의 로그인을 막는 일이 생길 수 있다. 플랫폼 관리자가 그 연결을 해제하면
 * 다음 로그인이 다시 연결한다(PR #409 리뷰, 2026-12-29 사용자).
 */
@Injectable()
export class PosTossMerchantsService {
  private readonly logger = new Logger(PosTossMerchantsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
  ) {}

  /** 연결을 삭제하고 그 가맹점의 살아 있는 접속을 끝낸다. 첫 매출 기록도 함께 없어진다. */
  async unlink(adminAccountId: number, tossMerchantId: string): Promise<void> {
    const access = await this.scope.platformAdminAccess(adminAccountId);
    if (access === 'unavailable')
      throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
    // 허용만 통과시킨다 — 판정 값이 늘어도 열리지 않게.
    if (access !== 'allowed')
      throw new ForbiddenException(ACCESS_DENIED_MESSAGE);
    if (!TOSS_MERCHANT_ID.test(tossMerchantId))
      throw new NotFoundException(TOSS_MERCHANT_NOT_FOUND_MESSAGE);

    const storeId = await this.prisma.$transaction(async (tx) => {
      // 잠근다 — 같은 가맹점의 로그인 · 점포 변경 · 매출 보고가 이 행에서 줄을 선다.
      const [link] = await tx.$queryRaw<{ storeId: number }[]>`
        SELECT store_id AS "storeId" FROM pos_toss_merchants
        WHERE toss_merchant_id = ${tossMerchantId} FOR UPDATE`;
      if (!link) return null;
      // 접속을 먼저 끝낸다 — 행을 삭제하면 외래키가 toss_merchant_id 를 NULL 로 만들어 1시간 ERP 접속으로 바뀐다.
      await tx.posSession.updateMany({
        where: { tossMerchantId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'TOSS_MERCHANT_UNLINKED' },
      });
      await tx.posTossMerchant.delete({ where: { tossMerchantId } });
      return link.storeId;
    });
    if (storeId === null)
      throw new NotFoundException(TOSS_MERCHANT_NOT_FOUND_MESSAGE);
    this.logger.log(
      `토스 가맹점 연결 해제 — 가맹점 ${tossMerchantId} · 점포 ${storeId} · 관리자 ${adminAccountId}`,
    );
  }
}
