import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AccountLoginFailureReason,
  Prisma,
  StaffAppPlatform,
} from '@prisma/client';
import { hashToken } from '../auth/password';
import { PrismaService } from '../prisma/prisma.service';

/** 마지막 사용으로부터 접속 상태를 유지하는 기간. 지나면 다시 로그인한다. */
export const SESSION_LIFETIME_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 자동 로그인을 끄고 로그인한 접속의 기간 — 마지막 사용 후 7일 (2026-10-20 노영주). 켜면 `SESSION_LIFETIME_DAYS` 다. */
export const SHORT_SESSION_LIFETIME_DAYS = 7;

/** 지금부터 그 접속의 만료 시각. 갱신도 발급과 같은 길이로 민다 — 끈 접속이 갱신으로 30일이 되지 않게 */
function expiresAtFrom(now: Date, isRemembered: boolean): Date {
  const days = isRemembered
    ? SESSION_LIFETIME_DAYS
    : SHORT_SESSION_LIFETIME_DAYS;
  return new Date(now.getTime() + days * DAY_MS);
}

/** 갱신·접속 확인 실패의 공통 메시지. 원인별로 다르게 답하지 않는다. */
export const INVALID_SESSION_MESSAGE = '만료되었거나 종료된 접속입니다.';

/** 같은 기기에 나중에 로그인한 접속이 있어 토큰을 등록하지 않을 때의 메시지. */
export const DEVICE_TAKEN_MESSAGE =
  '이 기기에 나중에 로그인한 접속이 있어 앱 푸시를 등록할 수 없습니다.';

/**
 * 앱 푸시 토큰을 비우는 값. 접속을 끝내는 곳은 모두 revokedAt 과 함께 쓴다 — 빠뜨리면 CHECK
 * `auth_sessions_push_token_not_revoked` 가 거부한다.
 */
const NO_PUSH = { pushToken: null, pushPlatform: null } as const;

type SessionClient = Pick<
  Prisma.TransactionClient,
  'authSession' | '$executeRaw'
>;

/** 같은 기기의 로그인과 앱 푸시 토큰 등록을 한 줄로 세운다. 트랜잭션이 끝날 때 풀린다. */
const lockDevice = (client: SessionClient, deviceIdentifier: string) =>
  client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`auth_sessions:device:${deviceIdentifier}`}))`;

export interface IssueAuthSessionInput {
  accountId: number;
  /** 기기를 구분하는 값. 없으면 기기 단위로 접속 상태를 정리할 수 없다. */
  deviceIdentifier?: string;
  /** 자동 로그인. 빠지면 켠 것(30일)이다 — 지금까지의 호출자와 같게. */
  isRemembered?: boolean;
}

export interface IssuedAuthSession {
  authSessionId: number;
  /** 원문은 이 응답에만 있다. DB 에는 해시만 남는다. */
  refreshToken: string;
  expiresAt: Date;
}

export interface ValidAuthSession {
  authSessionId: number;
  accountId: number;
  deviceIdentifier: string | null;
  expiresAt: Date;
}

export interface LoginAttemptInput {
  /** 없는 이메일이나 탈퇴한 계정으로 시도했으면 비운다. */
  accountId?: number;
  email: string;
  isSucceeded: boolean;
  failureReason?: AccountLoginFailureReason;
}

@Injectable()
export class AuthSessionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 새 접속 상태를 만든다. 같은 기기의 이전 접속 종료와 새 접속 생성은 한
   * 트랜잭션이다. 로그인 성공 처리(실패 횟수 초기화·이력)와 함께 묶어야 하면
   * 그 트랜잭션의 클라이언트를 넘긴다.
   */
  issue(
    input: IssueAuthSessionInput,
    client?: SessionClient,
  ): Promise<IssuedAuthSession> {
    if (client) return this.issueWith(client, input);
    return this.prisma.$transaction((tx) => this.issueWith(tx, input));
  }

  private async issueWith(
    client: SessionClient,
    input: IssueAuthSessionInput,
  ): Promise<IssuedAuthSession> {
    const now = new Date();
    const deviceIdentifier = input.deviceIdentifier ?? null;

    // 한 기기 한 행. 같은 기기로 다시 로그인하면 그 기기의 이전 접속 상태만
    // 종료한다. 계정 전체를 종료하면 한 기기에서 로그인할 때 다른 기기가
    // 로그아웃되어 여러 기기를 쓸 수 없다. 기기를 구분할 수 없으면 어느 것이
    // 같은 기기인지 알 수 없으므로 종료하지 않는다.
    if (deviceIdentifier !== null) {
      await lockDevice(client, deviceIdentifier);
      await client.authSession.updateMany({
        where: {
          accountId: input.accountId,
          deviceIdentifier,
          revokedAt: null,
        },
        data: { revokedAt: now, ...NO_PUSH },
      });
      // 같은 기기에 다른 사람이 로그아웃 없이 남긴 접속이 있으면 그 토큰만 비운다. 새 사람이 토큰을 등록하기 전에도 앞 사람의
      // 알림이 이 기기로 가지 않게 한다. 앞 사람의 접속은 끊지 않는다.
      await client.authSession.updateMany({
        where: { deviceIdentifier, pushToken: { not: null } },
        data: NO_PUSH,
      });
    }

    const refreshToken = randomBytes(32).toString('base64url');
    const isRemembered = input.isRemembered ?? true;
    const expiresAt = expiresAtFrom(now, isRemembered);
    const { authSessionId } = await client.authSession.create({
      data: {
        accountId: input.accountId,
        deviceIdentifier,
        refreshTokenHash: hashToken(refreshToken),
        expiresAt,
        isRemembered,
      },
    });

    return { authSessionId, refreshToken, expiresAt };
  }

  /**
   * 받은 갱신 토큰이 살아 있는 접속 상태를 가리키는지 확인하고, 살아 있으면
   * 마지막 사용 시각을 지금으로 갱신해 만료를 지금부터 30일(자동 로그인을 껐으면 7일) 뒤로 민다.
   * 클라이언트는 401 을 받으면 로그인 화면으로 보낸다.
   *
   * 없는 토큰·만료·종료·탈퇴한 계정을 같은 메시지로 답한다. 구분해 주면
   * 토큰이 한때 유효했는지를 밖에서 알아낼 수 있다.
   */
  async validate(refreshToken: string): Promise<ValidAuthSession> {
    const now = new Date();
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: hashToken(refreshToken) },
      include: { account: { select: { status: true } } },
    });
    // 만료 시각과 같은 순간도 만료다. 만료 시각은 "이때부터 못 쓴다"는 뜻이라,
    // 그 순간을 유효로 두면 접속이 만료 시각 이후까지 살아남는다.
    // 탈퇴한 계정의 접속은 남아 있어도 쓰지 못한다. 로그인에서 탈퇴를 없는
    // 계정으로 다루는 것과 같은 규칙이다.
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= now.getTime() ||
      session.account.status === 'WITHDRAWN'
    )
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);

    // 읽은 뒤 쓰는 사이에 로그아웃되거나 만료될 수 있으므로, 살아 있다는
    // 조건을 갱신에 다시 건다. 조건이 안 맞으면 종료된 접속 상태를 되살리지
    // 않고 거부한다.
    const expiresAt = expiresAtFrom(now, session.isRemembered);
    const { count } = await this.prisma.authSession.updateMany({
      where: {
        authSessionId: session.authSessionId,
        revokedAt: null,
        expiresAt: { gt: now },
        account: { status: { not: 'WITHDRAWN' } },
      },
      data: { lastUsedAt: now, expiresAt },
    });
    if (count === 0) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);

    return {
      authSessionId: session.authSessionId,
      accountId: session.accountId,
      deviceIdentifier: session.deviceIdentifier,
      expiresAt,
    };
  }

  /**
   * 액세스 토큰이 가리키는 접속 상태가 지금 살아 있는지. 요청마다 가드가 부른다.
   * 읽기만 한다 — 마지막 사용 시각과 만료는 갱신(`validate`)에서만 민다. 요청마다
   * 쓰면 모든 API 호출이 쓰기가 되고, 15분짜리 액세스 토큰 단위로도 "마지막
   * 사용" 기준은 충분하다.
   *
   * 접속 ID 만이 아니라 계정도 조건에 건다. 토큰의 주체와 접속 상태의 주인이
   * 다르면 다른 사람의 접속 상태로 통과하는 일이 없어야 한다. 탈퇴한 계정이면
   * 접속 상태가 남아 있어도 거부한다.
   */
  async isActive(authSessionId: number, accountId: number): Promise<boolean> {
    const alive = await this.prisma.authSession.count({
      where: {
        authSessionId,
        accountId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        account: { status: { not: 'WITHDRAWN' } },
      },
    });
    return alive > 0;
  }

  /**
   * 이 접속에 앱 푸시 토큰을 잇는다(WHALEERP-321). 토큰 하나는 접속 하나에만 있다 — 다른 접속에 있던 같은 토큰은 비운다.
   * 기기 식별자가 달라져도(앱 재설치 등) 한 기기에 두 사람의 알림이 가지 않는다.
   *
   * 같은 기기에 더 나중 로그인이 있으면 409 다. 앞 사람의 접속은 살아 있어, 늦게 도착한 등록이 새 사람의 토큰을 가져가면
   * 앞 사람의 급여 · 근무 알림이 새 사람의 휴대전화에 뜬다. 새 사람이 로그아웃했어도 앞 접속으로 돌려주지 않는다.
   */
  async setPushToken(
    authSessionId: number,
    accountId: number,
    token: string,
    platform: StaffAppPlatform,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // 잠그는 순서는 기기 → 토큰 → 행이다. 로그인은 기기 → 행이라 서로 엇갈리지 않는다.
      const session = await tx.authSession.findUnique({
        where: { authSessionId },
        select: { deviceIdentifier: true },
      });
      const deviceIdentifier = session?.deviceIdentifier ?? null;
      if (deviceIdentifier !== null) {
        await lockDevice(tx, deviceIdentifier);
        const later = await tx.authSession.count({
          where: { deviceIdentifier, authSessionId: { gt: authSessionId } },
        });
        if (later > 0) throw new ConflictException(DEVICE_TAKEN_MESSAGE);
      }
      // 같은 토큰을 동시에 등록하면 서로의 행을 못 보고 고유 인덱스에서 하나가 500 이 된다. 토큰마다 차례를 세운다.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`auth_sessions:push:${token}`}))`;
      // 두 접속이 서로의 토큰을 동시에 등록하면 상대 행과 내 행을 반대 순서로 잡아 교착한다. 접속 번호 순서로 먼저 잡는다.
      await tx.$executeRaw`SELECT 1 FROM auth_sessions WHERE auth_session_id = ${authSessionId} OR push_token = ${token} ORDER BY auth_session_id FOR UPDATE`;
      await tx.authSession.updateMany({
        where: { pushToken: token, authSessionId: { not: authSessionId } },
        data: NO_PUSH,
      });
      // 가드가 확인한 뒤 로그아웃됐을 수 있어 살아 있다는 조건을 다시 건다.
      const { count } = await tx.authSession.updateMany({
        where: {
          authSessionId,
          accountId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          account: { status: { not: 'WITHDRAWN' } },
        },
        data: { pushToken: token, pushPlatform: platform },
      });
      if (count === 0) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    });
  }

  /**
   * 이 계정에 앱 푸시를 보낼 기기들. 만료된 접속은 끝난 것이 아니라 토큰이 있어 만료도 함께 본다. 보내기 직전에 부른다 — 그사이
   * 로그아웃했거나 다른 사람이 로그인했으면 빠진다.
   */
  async pushTokensOf(
    accountId: number,
  ): Promise<{ authSessionId: number; pushToken: string }[]> {
    const sessions = await this.prisma.authSession.findMany({
      where: {
        accountId,
        pushToken: { not: null },
        revokedAt: null,
        expiresAt: { gt: new Date() },
        account: { status: { not: 'WITHDRAWN' } },
      },
      select: { authSessionId: true, pushToken: true },
    });
    return sessions.map(({ authSessionId, pushToken }) => ({
      authSessionId,
      pushToken: pushToken!,
    }));
  }

  /** Firebase 가 없는 토큰이라고 답했다. 보내는 사이 새 토큰을 등록했으면 그것은 그대로 둔다. */
  async clearPushToken(
    authSessionId: number,
    pushToken: string,
  ): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { authSessionId, pushToken },
      data: NO_PUSH,
    });
  }

  /**
   * 접속 상태 하나를 종료한다. 로그아웃이 부른다 — 그 기기의 접속만 끊고 다른
   * 기기는 그대로 둔다. 이미 종료됐거나 없어도 던지지 않는다. 로그아웃은 다시
   * 불러도 같은 결과여야 하고, 같은 요청이 겹쳐 와도 하나가 500 이 되면 안 된다.
   */
  async revoke(authSessionId: number): Promise<void> {
    // undefined 가 오면 Prisma 는 그 조건을 빼 버려 모든 계정의 접속이 끊긴다.
    // 타입이 막아 주지 못하는 호출(단언·any)까지 여기서 막는다.
    if (!Number.isInteger(authSessionId))
      throw new Error(`접속 ID 가 정수가 아니다: ${String(authSessionId)}`);
    await this.prisma.authSession.updateMany({
      where: { authSessionId, revokedAt: null },
      data: { revokedAt: new Date(), ...NO_PUSH },
    });
  }

  /**
   * 그 계정의 살아 있는 접속 상태를 기기와 상관없이 모두 종료한다. 비밀번호가
   * 새로 정해졌을 때 쓴다. 다른 기기가 옛 비밀번호로 얻은 접속을 계속 들고
   * 있으면 재설정이 의미가 없다. 종료한 수를 돌려준다.
   *
   * `keepSessionId` 를 주면 그 접속만 남긴다 — 본인이 내 정보에서 비밀번호를 바꾼 기기다(WHALEERP-192).
   */
  async revokeAll(
    accountId: number,
    // 비밀번호 변경처럼 다른 쓰기와 한 트랜잭션이어야 할 때 그 트랜잭션의 클라이언트를 넘긴다.
    // 따로 쓰면 비밀번호만 바뀌고 접속은 남는 순간이 생긴다.
    client: SessionClient = this.prisma,
    keepSessionId?: number,
  ): Promise<number> {
    // revoke 와 같은 이유다. undefined 면 조건이 빠져 모든 계정의 접속이 끊긴다.
    if (!Number.isInteger(accountId))
      throw new Error(`계정 ID 가 정수가 아니다: ${String(accountId)}`);
    // 남길 접속이 정수가 아니면 { not: NaN } 같은 조건이 되어 이 기기까지 끊거나 Prisma 가 던진다 — 먼저 막는다.
    if (keepSessionId !== undefined && !Number.isInteger(keepSessionId))
      throw new Error(
        `남길 접속 ID 가 정수가 아니다: ${String(keepSessionId)}`,
      );
    const { count } = await client.authSession.updateMany({
      where: {
        accountId,
        revokedAt: null,
        ...(keepSessionId === undefined
          ? {}
          : { authSessionId: { not: keepSessionId } }),
      },
      data: { revokedAt: new Date(), ...NO_PUSH },
    });
    return count;
  }

  async recordLoginAttempt(
    input: LoginAttemptInput,
    // 로그인 성공 처리와 한 트랜잭션이어야 할 때 그 클라이언트를 넘긴다.
    client: Pick<Prisma.TransactionClient, 'loginHistory'> = this.prisma,
  ): Promise<void> {
    await client.loginHistory.create({
      data: {
        accountId: input.accountId ?? null,
        email: input.email,
        isSucceeded: input.isSucceeded,
        failureReason: input.failureReason ?? null,
      },
    });
  }
}
