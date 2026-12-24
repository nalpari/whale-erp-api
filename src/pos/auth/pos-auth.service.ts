import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AdminAuthService,
  INACTIVE_MESSAGE,
  LOCKED_MESSAGE,
} from '../../auth/admin-auth.service';
import { AdminScopeService } from '../../admin-scope/admin-scope.service';
import { JwtPayload, type StoreUser } from '../../auth/auth.types';
import { errorKind } from '../../common/error-kind';
import { PrismaService } from '../../prisma/prisma.service';
import { retryOnDeadlock } from '../../store-closings/store-closings.service';
import { closeDeviceOnLogout, endCurrentRun } from '../devices/device-runs';
import { lockStoreSetting } from '../lock-store-setting';
import { posError, sessionExpired } from '../pos-error';
import { PosJwtService } from '../session/pos-jwt.service';
import { PosSessionService } from '../session/pos-session.service';
import { toKstIso } from '../to-kst-iso';
import { PosErpLoginDto } from './dto/pos-login.dto';
import {
  PosSessionAccountDto,
  PosSessionResponseDto,
} from './dto/pos-session.response.dto';

const ACCESS_TTL_SECONDS = 15 * 60;

const STORE_SELECT = {
  storeId: true,
  storeCode: true,
  name: true,
  isDeleted: true,
  storeStatusCode: true,
} as const;

type PosStore = { storeId: number; storeCode: string; name: string };

const invalidCredentials = () =>
  posError(
    HttpStatus.UNAUTHORIZED,
    'INVALID_CREDENTIALS',
    '! 아이디와 비밀번호가 올바르지 않습니다.',
  );
const locked = (lockExpiresAt: Date) =>
  posError(HttpStatus.TOO_MANY_REQUESTS, 'LOGIN_LOCKED', LOCKED_MESSAGE, {
    lockExpiresAt,
  });
const unavailable = () =>
  posError(HttpStatus.FORBIDDEN, 'ACCOUNT_UNAVAILABLE', INACTIVE_MESSAGE);
const passwordChangeRequired = () =>
  posError(
    HttpStatus.FORBIDDEN,
    'PASSWORD_CHANGE_REQUIRED',
    '웨일ERP에서 비밀번호를 먼저 변경해 주세요',
  );

const loginBusy = () =>
  posError(
    HttpStatus.CONFLICT,
    'LOGIN_BUSY',
    '다른 처리와 겹쳐 로그인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
  );

const storeNotManaged = () =>
  posError(
    HttpStatus.FORBIDDEN,
    'STORE_NOT_MANAGED',
    '이 계정으로 관리할 수 없는 점포입니다.',
  );

@Injectable()
export class PosAuthService {
  private readonly logger = new Logger(PosAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminAuth: AdminAuthService,
    private readonly scope: AdminScopeService,
    private readonly sessions: PosSessionService,
    private readonly jwt: PosJwtService,
  ) {}

  /**
   * 웨일ERP 계정 로그인. 잠금 · 비밀번호 · 계정 상태는 관리자 웹과 같은 판정이고(실패도 같은 칸에 센다), 그 뒤에
   * 강제 변경과 관리하는 점포를 본다. 관리자 웹 세션은 만들지 않는다.
   */
  async erpLogin(
    dto: PosErpLoginDto,
    clientAddress: string | null,
  ): Promise<PosSessionResponseDto> {
    const credential = await this.adminAuth.verifyCredentials(
      dto.loginId,
      dto.password,
      clientAddress,
    );
    if (credential.kind === 'locked') throw locked(credential.lockExpiresAt);
    if (credential.kind === 'invalid') throw invalidCredentials();
    if (credential.kind === 'inactive') throw unavailable();
    const { account, verified } = credential;
    if (verified.kind === 'temporary' || account.isPasswordChangeRequired)
      throw passwordChangeRequired();

    const { adminAccountId } = account;
    const store = await this.prisma.store.findFirst({
      where: {
        storeCode: dto.storeCode.trim().toUpperCase(),
        isDeleted: false,
      },
      select: STORE_SELECT,
    });
    // 폐점 점포도 관리할 수 없는 점포와 같게 답한다.
    if (
      !store ||
      store.storeStatusCode === 'CLOSED' ||
      !(await this.scope.canManageStore(adminAccountId, store.storeId))
    )
      throw storeNotManaged();

    // 교착이면 판정부터 한 번 다시 한다. BP 마스터 탈퇴는 마스터 → 점포 → 하위 관리자 순으로 잠가, 하위 관리자의
    // 로그인(자기 행 → 점포)과 엇갈린다. 두 번 다 교착이면 retryOnDeadlock 의 409 다.
    const login = async (tx: Prisma.TransactionClient) => {
      const confirmed = await this.adminAuth.confirmUnderLock(
        tx,
        account,
        verified,
      );
      if (confirmed.kind !== 'ok') return confirmed;
      const { current } = confirmed;
      if (current.isPasswordChangeRequired)
        return { kind: 'change-required' as const };
      // 폐점 · 삭제와 줄을 세운다. 관리자 행 뒤에 잠근다 — 본인이 탈퇴하는 순서(admin_accounts → stores)와 같다.
      const [row] = await tx.$queryRaw<
        { storeStatusCode: string; isDeleted: boolean }[]
      >`SELECT store_status_code AS "storeStatusCode", is_deleted AS "isDeleted" FROM stores WHERE store_id = ${store.storeId} FOR SHARE`;
      if (row.isDeleted || row.storeStatusCode === 'CLOSED')
        return { kind: 'store-closed' as const };
      if (current.failedLoginCount > 0 || current.lockExpiresAt !== null)
        await tx.adminAccount.update({
          where: { adminAccountId },
          data: {
            failedLoginCount: 0,
            lockExpiresAt: null,
            updatedAt: current.updatedAt, // 로그인은 계정 수정이 아니다
          },
        });
      // 보냈을 때만 고친다 — undefined 면 Prisma 가 저장된 이름을 그대로 둔다.
      const deviceName = dto.deviceName ?? undefined;
      await tx.posDevice.upsert({
        where: {
          storeId_deviceUid: {
            storeId: store.storeId,
            deviceUid: dto.deviceUid,
          },
        },
        create: {
          storeId: store.storeId,
          deviceUid: dto.deviceUid,
          deviceName: deviceName ?? '',
        },
        // deviceUid 를 넣어야 이름이 없을 때도 ON CONFLICT 한 문장이 된다 — 비면 조회 뒤 INSERT 라 동시 첫 로그인이 500 이다.
        update: { deviceUid: dto.deviceUid, deviceName },
      });
      await endCurrentRun(tx, store.storeId, dto.deviceUid);
      const session = await this.sessions.issue(tx, {
        storeId: store.storeId,
        deviceUid: dto.deviceUid,
        accountKind: 'ERP',
        adminAccountId,
      });
      await this.adminAuth.record(adminAccountId, clientAddress, null, tx);
      return { kind: 'issued' as const, session };
    };
    const outcome = await retryOnDeadlock(
      () => this.prisma.$transaction(login),
      `POS 로그인 관리자 ${adminAccountId}`,
    ).catch((error: unknown) => {
      // retryOnDeadlock 의 409(두 번 교착) · 503(시간 초과)은 폐점 문구라 로그인 것으로 바꾼다.
      if (error instanceof HttpException) throw loginBusy();
      throw error;
    });
    // 잠금 뒤 재확인에서 거부한 시도도 관리자 웹 로그인과 같이 남긴다. 강제 변경 403 은 남기지 않는다.
    const rejected = {
      locked: 'LOCKED',
      inactive: 'INACTIVE',
      gone: 'WITHDRAWN',
      stale: 'PASSWORD_MISMATCH',
    } as const;
    if (outcome.kind === 'store-closed') throw storeNotManaged();
    if (outcome.kind !== 'issued' && outcome.kind !== 'change-required')
      await this.adminAuth.record(
        adminAccountId,
        clientAddress,
        rejected[outcome.kind],
      );
    if (outcome.kind === 'locked') throw locked(outcome.lockExpiresAt);
    if (outcome.kind === 'inactive') throw unavailable();
    if (outcome.kind === 'change-required') throw passwordChangeRequired();
    // gone · stale: 확인하는 사이 탈퇴했거나 비밀번호가 바뀌었다.
    if (outcome.kind !== 'issued') throw invalidCredentials();

    const { session } = outcome;
    return this.respond(
      store,
      {
        adminAccountId,
        name: account.name,
        roleTypeCode: account.roleTypeCode,
      },
      session.sessionId,
      session.refreshToken,
      session.expiresAt,
    );
  }

  /** 접근 토큰을 새로 낸다. 점포와(웨일ERP 계정이면) 계정 · 관리 점포를 다시 확인하고, 어긋나면 접속을 끝낸다. */
  async refresh(refreshToken: string): Promise<PosSessionResponseDto> {
    const session = await this.sessions.find(refreshToken);
    const { posSessionId, storeId, accountKind, adminAccountId } = session;
    const store = await this.prisma.store.findUnique({
      where: { storeId },
      select: STORE_SELECT,
    });
    if (!store || store.isDeleted || store.storeStatusCode === 'CLOSED') {
      await this.sessions.revoke(posSessionId, 'STORE_CLOSED');
      throw sessionExpired();
    }
    let account: PosSessionAccountDto | null = null;
    if (adminAccountId !== null) {
      const admin = await this.prisma.adminAccount.findFirst({
        where: {
          adminAccountId,
          isDeleted: false,
          accountStatusCode: 'ACTIVE',
          bpCode: { accountStatusCode: { not: 'WITHDRAWN' } },
        },
        select: {
          name: true,
          roleTypeCode: true,
          isPasswordChangeRequired: true,
        },
      });
      // 끝내는 까닭을 접속에 기록한다. 초기화 · 임시 비밀번호 로그인은 강제 변경 표시로 걸린다.
      const reason = !admin
        ? 'ACCOUNT_UNAVAILABLE'
        : admin.isPasswordChangeRequired
          ? 'PASSWORD_CHANGED'
          : (await this.scope.canManageStore(adminAccountId, storeId))
            ? null
            : 'STORE_NOT_MANAGED';
      if (!admin || reason) {
        await this.sessions.revoke(
          posSessionId,
          reason ?? 'ACCOUNT_UNAVAILABLE',
        );
        throw sessionExpired();
      }
      const { name, roleTypeCode } = admin;
      account = { adminAccountId, name, roleTypeCode };
    }
    const expiresAt = await this.sessions.extend(posSessionId, accountKind);
    return this.respond(store, account, posSessionId, null, expiresAt);
  }

  /**
   * 로그아웃 — 이 접속을 끝내고, 같은 트랜잭션에서 이 PC 의 종료를 기록한다. 그 트랜잭션이 실패해도 접속은 끝낸다 —
   * 이때 PC 는 닫히지 않고 신호가 끊긴 것과 같아진다.
   */
  async logout({ storeId, sid }: StoreUser): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const setting = await lockStoreSetting(tx, storeId);
        await closeDeviceOnLogout(tx, setting, sid);
        await this.sessions.revoke(sid, 'LOGOUT', tx);
      });
    } catch (error) {
      // 오류 문장에는 쿼리에 넣은 값이 섞일 수 있어 호출 위치만 넣는다.
      this.logger.error(
        `로그아웃의 PC 종료 실패 store=${storeId} session=${sid} ${errorKind(error)}`,
        error instanceof Error
          ? error.stack
              ?.split('\n')
              .filter((line) => /^\s+at /.test(line))
              .join('\n')
          : undefined,
      );
      await this.sessions.revoke(sid, 'LOGOUT');
    }
  }

  private async respond(
    store: PosStore,
    account: PosSessionAccountDto | null,
    sessionId: number,
    refreshToken: string | null,
    refreshTokenExpiresAt: Date,
  ): Promise<PosSessionResponseDto> {
    const accountKind = account ? 'ERP' : 'STORE';
    const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS;
    const claims: JwtPayload & { jti: string; exp: number } = {
      sub: store.storeId,
      type: 'store',
      typ: 'access',
      sid: sessionId,
      kind: accountKind,
      ...(account ? { adminAccountId: account.adminAccountId } : {}),
      jti: randomUUID(),
      exp,
    };
    return {
      accountKind,
      store: {
        storeId: store.storeId,
        storeCode: store.storeCode,
        storeName: store.name,
      },
      account,
      accessToken: await this.jwt.signAsync(claims),
      accessTokenExpiresAt: toKstIso(new Date(exp * 1000)),
      refreshToken,
      refreshTokenExpiresAt: toKstIso(refreshTokenExpiresAt),
      // shortcut: 구독 판정 전(작업 순서 3)이라 늘 무기한, 파일럿 전에 3팀 구독 서비스로 교체
      subscription: {
        endDate: null,
        lastUsableAt: null,
        renewalNoticeDays: null,
      },
    };
  }
}
