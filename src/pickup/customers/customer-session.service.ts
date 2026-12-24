import { randomBytes } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  INVALID_SESSION_MESSAGE,
  SESSION_LIFETIME_DAYS,
  SHORT_SESSION_LIFETIME_DAYS,
} from '../../auth-session/auth-session.service';
import { hashToken } from '../../auth/password';
import { PrismaService } from '../../prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;

const expiresAtFrom = (now: Date, isRemembered: boolean): Date =>
  new Date(
    now.getTime() +
      (isRemembered ? SESSION_LIFETIME_DAYS : SHORT_SESSION_LIFETIME_DAYS) *
        DAY_MS,
  );

export interface IssuedCustomerSession {
  customerSessionId: number;
  /** 원문은 이 응답에만 있다. DB 에는 해시만 저장한다. */
  refreshToken: string;
  expiresAt: Date;
}

type SessionClient = Pick<Prisma.TransactionClient, 'customerSession'>;

/**
 * 고객 앱의 접속 상태. 직원 앱(AuthSessionService)과 같은 규칙을 다른 표에 쓴다 — 갱신 토큰은 회전하지 않고 마지막 사용 뒤
 * 30일(자동로그인을 끄면 7일) 유지한다(MBR-20, DC-PKTECH 5절).
 */
@Injectable()
export class CustomerSessionService {
  constructor(private readonly prisma: PrismaService) {}

  /** 새 접속을 만든다. 같은 기기의 이전 접속은 종료한다. */
  async issue(
    client: SessionClient,
    input: {
      customerId: number;
      deviceIdentifier?: string;
      isRemembered: boolean;
    },
  ): Promise<IssuedCustomerSession> {
    const now = new Date();
    const { customerId, deviceIdentifier, isRemembered } = input;
    // 앱이 null 을 보내면 기기 번호가 없는 접속이 모두 끝난다.
    if (deviceIdentifier)
      await client.customerSession.updateMany({
        where: { customerId, deviceIdentifier, revokedAt: null },
        data: { revokedAt: now },
      });
    const refreshToken = randomBytes(32).toString('base64url');
    const expiresAt = expiresAtFrom(now, isRemembered);
    const { customerSessionId } = await client.customerSession.create({
      data: {
        customerId,
        deviceIdentifier,
        isRemembered,
        refreshTokenHash: hashToken(refreshToken),
        expiresAt,
      },
    });
    return { customerSessionId, refreshToken, expiresAt };
  }

  /** 갱신 토큰이 살아 있으면 만료를 뒤로 민다. 없는 토큰 · 만료 · 종료 · 탈퇴를 같은 401 로 답한다. */
  async validate(
    refreshToken: string,
  ): Promise<{ customerId: number; sid: number; expiresAt: Date }> {
    const now = new Date();
    const session = await this.prisma.customerSession.findUnique({
      where: { refreshTokenHash: hashToken(refreshToken) },
    });
    if (!session) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    const expiresAt = expiresAtFrom(now, session.isRemembered);
    // 살아 있다는 조건을 갱신에 건다 — 읽은 뒤 로그아웃 · 탈퇴한 접속을 되살리지 않는다.
    const { count } = await this.prisma.customerSession.updateMany({
      where: {
        customerSessionId: session.customerSessionId,
        revokedAt: null,
        expiresAt: { gt: now },
        customer: { status: 'ACTIVE' },
      },
      data: { lastUsedAt: now, expiresAt },
    });
    if (count === 0) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    return {
      customerId: session.customerId,
      sid: session.customerSessionId,
      expiresAt,
    };
  }

  /** 요청마다 가드가 부른다. 토큰의 주체와 접속의 주인이 같은지도 본다. */
  async isActive(sid: number, customerId: number): Promise<boolean> {
    const alive = await this.prisma.customerSession.count({
      where: {
        customerSessionId: sid,
        customerId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        customer: { status: 'ACTIVE' },
      },
    });
    return alive > 0;
  }

  /** 로그아웃. 그 기기만 종료하고, 이미 종료됐어도 던지지 않는다. */
  async revoke(sid: number): Promise<void> {
    await this.prisma.customerSession.updateMany({
      where: { customerSessionId: sid, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** 회원의 접속을 모두 종료한다. [keepSid] 를 주면 그 기기만 유지한다. */
  async revokeAll(
    client: SessionClient,
    customerId: number,
    keepSid?: number,
  ): Promise<void> {
    await client.customerSession.updateMany({
      where: {
        customerId,
        revokedAt: null,
        ...(keepSid === undefined
          ? {}
          : { customerSessionId: { not: keepSid } }),
      },
      data: { revokedAt: new Date() },
    });
  }
}
