import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PosAccountKind, PosSessionRevokeReason, Prisma } from '@prisma/client';
import { hashToken } from '../../auth/password';
import { PrismaService } from '../../prisma/prisma.service';
import { sessionExpired } from '../pos-error';

const HOUR = 60 * 60 * 1000;

/** 재발급 토큰 수명을 정하는 접속의 값 */
type Lifetime = {
  accountKind: PosAccountKind;
  /** 토스 POS 플러그인 접속이면 그 가맹점 */
  tossMerchantId: string | null;
};

/**
 * 재발급 토큰 수명 — 마지막 사용부터. 점포번호 계정 30일, 웨일ERP 계정 1시간. 토스 POS 플러그인의 웨일ERP 접속은
 * 가맹점이 점포에 연결돼 있어 30일이다(2026-12-29 사용자). 비밀번호 변경 · 탈퇴에서 바로, 그 밖의 계정 변경에서 다음
 * 재발급 때 끊기는 것은 다른 ERP 접속과 같다.
 */
function lifetimeMs({ accountKind, tossMerchantId }: Lifetime): number {
  return accountKind === 'STORE' || tossMerchantId !== null
    ? 30 * 24 * HOUR
    : HOUR;
}

/**
 * 매장 프로그램 접속(pos_sessions). 갱신 토큰은 관리자 웹과 같이 `<세션 id>.<무작위>` 이고, DB 에는 무작위 부분의
 * sha256 만 남긴다. 회전하지 않는다.
 */
@Injectable()
export class PosSessionService {
  constructor(private readonly prisma: PrismaService) {}

  async issue(
    client: Pick<Prisma.TransactionClient, 'posSession'>,
    input: {
      storeId: number;
      deviceUid: string;
      accountKind: PosAccountKind;
      adminAccountId: number | null;
      /** 토스 POS 플러그인 접속이면 그 가맹점. 생략하면 없음 */
      tossMerchantId?: string | null;
    },
  ): Promise<{ sessionId: number; refreshToken: string; expiresAt: Date }> {
    const now = new Date();
    const secret = randomBytes(32).toString('base64url');
    const tossMerchantId = input.tossMerchantId ?? null;
    const expiresAt = new Date(
      now.getTime() + lifetimeMs({ ...input, tossMerchantId }),
    );
    const { posSessionId } = await client.posSession.create({
      data: {
        ...input,
        tossMerchantId,
        refreshTokenHash: hashToken(secret),
        lastUsedAt: now,
        expiresAt,
      },
      select: { posSessionId: true },
    });
    return {
      sessionId: posSessionId,
      refreshToken: `${posSessionId}.${secret}`,
      expiresAt,
    };
  }

  /** 갱신 토큰이 가리키는 살아 있는 접속. 없음 · 종료 · 만료를 같은 401 로 거부한다. */
  async find(refreshToken: string) {
    const [rawId, secret, ...rest] = refreshToken.split('.');
    if (secret === undefined || rest.length > 0) throw sessionExpired();
    const posSessionId = Number(rawId);
    if (
      !Number.isInteger(posSessionId) ||
      posSessionId < 1 ||
      posSessionId > 2147483647
    )
      throw sessionExpired();
    const session = await this.prisma.posSession.findUnique({
      where: { posSessionId },
    });
    if (
      !session ||
      !sameHash(session.refreshTokenHash, hashToken(secret)) ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now()
    )
      throw sessionExpired();
    return session;
  }

  /** 만료를 지금부터 다시 센다. 읽은 뒤 종료 · 만료됐을 수 있어 살아 있는 조건을 다시 건다. */
  async extend(posSessionId: number, lifetime: Lifetime): Promise<Date> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + lifetimeMs(lifetime));
    const { count } = await this.prisma.posSession.updateMany({
      where: { posSessionId, revokedAt: null, expiresAt: { gt: now } },
      data: { lastUsedAt: now, expiresAt },
    });
    if (count === 0) throw sessionExpired();
    return expiresAt;
  }

  /** 접근 토큰이 가리키는 접속이 살아 있으면 그 계정, 아니면 null. 요청마다 가드가 부른다. */
  findActive(posSessionId: number, storeId: number) {
    return this.prisma.posSession.findFirst({
      where: {
        posSessionId,
        storeId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { accountKind: true, adminAccountId: true, tossMerchantId: true },
    });
  }

  /** 접속 하나를 종료한다. 이미 종료됐으면 그대로 둔다. */
  async revoke(
    posSessionId: number,
    revokeReason: PosSessionRevokeReason,
    client: Pick<Prisma.TransactionClient, 'posSession'> = this.prisma,
  ): Promise<void> {
    // undefined 면 Prisma 가 조건을 빼 모든 접속이 종료된다.
    if (!Number.isInteger(posSessionId))
      throw new Error(`세션 ID 가 정수가 아니다: ${String(posSessionId)}`);
    await client.posSession.updateMany({
      where: { posSessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason },
    });
  }
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
