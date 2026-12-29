import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AdminAuthService,
  INACTIVE_MESSAGE,
  LOCKED_MESSAGE,
} from '../../auth/admin-auth.service';
import { AdminScopeService } from '../../admin-scope/admin-scope.service';
import { JwtPayload, type PosUser } from '../../auth/auth.types';
import { errorKind } from '../../common/error-kind';
import { PrismaService } from '../../prisma/prisma.service';
import { retryOnDeadlock } from '../../store-closings/store-closings.service';
import { closeDeviceOnLogout, endCurrentRun } from '../devices/device-runs';
import { lockStoreSetting } from '../lock-store-setting';
import { posError, sessionExpired } from '../pos-error';
import { PosJwtService } from '../session/pos-jwt.service';
import { PosSessionService } from '../session/pos-session.service';
import { toKstIso } from '../to-kst-iso';
import { PosErpLoginDto, PosTossLoginDto } from './dto/pos-login.dto';
import {
  PosSessionAccountDto,
  PosTossMerchantDto,
  PosSessionResponseDto,
} from './dto/pos-session.response.dto';

const ACCESS_TTL_SECONDS = 15 * 60;

const STORE_SELECT = {
  storeId: true,
  storeCode: true,
  name: true,
  isDeleted: true,
  storeStatusCode: true,
  bpCodeId: true,
} as const;

type PosStore = {
  storeId: number;
  storeCode: string;
  name: string;
  bpCodeId: number;
};

/** 점포코드(ST000001) — 앞뒤 공백과 대소문자는 가리지 않는다. */
const normalizeStoreCode = (code: string) => code.trim().toUpperCase();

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

const tossMerchantLinked = () =>
  posError(
    HttpStatus.CONFLICT,
    'TOSS_MERCHANT_LINKED',
    '이 토스 가맹점은 다른 점포와 연결되어 있습니다. 연결된 점포로 로그인해 주세요.',
  );

const tossMerchantHasSales = () =>
  posError(
    HttpStatus.CONFLICT,
    'TOSS_MERCHANT_HAS_SALES',
    '이 토스 가맹점은 매출이 있어 점포를 변경할 수 없습니다. 연결된 점포로 로그인해 주세요.',
  );

const businessNumberMismatch = () =>
  posError(
    HttpStatus.FORBIDDEN,
    'BUSINESS_NUMBER_MISMATCH',
    '토스 가맹점의 사업자등록번호와 같은 점포가 없습니다. 점포의 사업자정보를 확인해 주세요.',
  );

const storeSelectionRequired = (stores: PosStore[]) =>
  posError(
    HttpStatus.CONFLICT,
    'STORE_SELECTION_REQUIRED',
    '사업자등록번호가 같은 점포가 여러 개입니다. 점포를 선택해 주세요.',
    {
      stores: stores.map((s) => ({
        storeCode: s.storeCode,
        storeName: s.name,
      })),
    },
  );

/** 웨일ERP 계정 로그인에서 점포를 정하는 방법과, 접속을 만들기 직전(잠금 안)에 할 일. */
type ErpLoginPlan = {
  /** 관리하는 점포를 정한다. 정하지 못하면 던진다 */
  resolveStore: (adminAccountId: number) => Promise<PosStore>;
  /** 점포 행을 잠근 뒤 부른다. 오류를 돌려주면 접속을 만들지 않고 그 오류다 */
  beforeIssue?: (
    tx: Prisma.TransactionClient,
    store: PosStore,
    adminAccountId: number,
  ) => Promise<HttpException | null>;
  /** 토스 POS 플러그인 접속이면 그 가맹점 — 마지막 사용 + 30일 */
  tossMerchantId?: string;
};

type ErpCredentials = Pick<
  PosErpLoginDto,
  'loginId' | 'password' | 'deviceUid' | 'deviceName'
>;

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
    return this.loginErp(dto, clientAddress, {
      resolveStore: (adminAccountId) =>
        this.managedStoreByCode(dto.storeCode, adminAccountId),
    });
  }

  /**
   * 토스 POS 플러그인 로그인 — 웨일ERP 계정 판정은 erpLogin 과 같다. 점포는 (1) 이 토스 가맹점이 이미 연결된 점포,
   * (2) 보낸 점포코드, (3) 토스 사업자등록번호와 같은 관리 점포 순서로 정한다. 새로 연결할 때는 점포의 사업자등록번호가
   * 토스 것과 같아야 한다. 접속을 만드는 트랜잭션에서 연결을 기록한다(가맹점 하나는 점포 하나). 연결된 가맹점에 다른
   * 점포코드를 보내면 점포 변경이다 — 첫 매출 전, 같은 BP 이고 연결 때와 같은 사업자등록번호인 점포로만 옮긴다.
   */
  async tossLogin(
    dto: PosTossLoginDto,
    clientAddress: string | null,
  ): Promise<PosSessionResponseDto> {
    const businessNumber = dto.tossBusinessNumber.replace(/-/g, '');
    const { tossMerchantId } = dto;
    // null 은 보내지 않은 것과 같다 — @IsOptional 이 null 을 그대로 넘긴다.
    const storeCode = dto.storeCode ?? undefined;
    /**
     * 점포 변경으로 정한 옛 점포 — resolveStore 가 잠그기 전에 읽은 연결이다. 잠근 뒤 연결이 이 점포가 아니면(처음 연결하려던
     * 사이 다른 요청이 먼저 연결했거나, 그 사이 옮겨졌으면) 옮기지 않는다. 점포 변경 검사는 이 연결로만 했기 때문이다.
     */
    let relinkFrom: number | null = null;
    /** 같은 번호의 점포코드 점포 — 새 연결 · 점포 변경 */
    const storeByCode = async (storeCode: string, adminAccountId: number) => {
      const store = await this.managedStoreByCode(storeCode, adminAccountId);
      const profile = await this.prisma.storeBusinessProfile.findUnique({
        where: { storeId: store.storeId },
        select: { bizRegistrationNumber: true },
      });
      if (profile?.bizRegistrationNumber !== businessNumber)
        throw businessNumberMismatch();
      return store;
    };
    return this.loginErp(dto, clientAddress, {
      tossMerchantId,
      resolveStore: async (adminAccountId) => {
        relinkFrom = null;
        const link = await this.prisma.posTossMerchant.findUnique({
          where: { tossMerchantId },
          select: { storeId: true, firstSaleAt: true, businessNumber: true },
        });
        if (link) {
          // 삭제된 점포도 읽는다 — 점포 변경에서 BP 를 비교해야 해서다. 그 점포로의 로그인은 assertManaged 가 막는다.
          const store = await this.prisma.store.findUnique({
            where: { storeId: link.storeId },
            select: STORE_SELECT,
          });
          if (
            storeCode === undefined ||
            normalizeStoreCode(storeCode) === store?.storeCode
          )
            return this.assertManaged(
              store?.isDeleted ? null : store,
              adminAccountId,
            );
          // 점포 변경 — 번호는 요청 값이 아니라 연결 때의 값과 맞춘다. 남의 가맹점 ID 에 자기 점포 번호를 보내 가져가지 못하게.
          if (businessNumber !== link.businessNumber)
            throw businessNumberMismatch();
          const next = await storeByCode(storeCode, adminAccountId);
          if (!store || next.bpCodeId !== store.bpCodeId)
            throw tossMerchantLinked();
          // 옛 점포도 관리해야 한다 — 같은 BP 라도 관리하지 않는 점포의 연결을 가져가 그 접속을 끊지 못하게(PR #409 리뷰).
          // 삭제 · 폐점된 옛 점포는 관리 범위에서 빠지므로 보지 않는다.
          if (
            !store.isDeleted &&
            store.storeStatusCode !== 'CLOSED' &&
            !(await this.scope.canManageStore(adminAccountId, store.storeId))
          )
            throw tossMerchantLinked();
          if (link.firstSaleAt) throw tossMerchantHasSales();
          relinkFrom = link.storeId;
          return next;
        }
        if (storeCode !== undefined)
          return storeByCode(storeCode, adminAccountId);
        const manageable = await this.scope.getManageableStores(adminAccountId);
        const openIds = (manageable?.stores ?? [])
          .filter((s) => s.storeStatusCode !== 'CLOSED')
          .map((s) => s.storeId);
        const candidates = await this.prisma.store.findMany({
          where: {
            storeId: { in: openIds },
            isDeleted: false,
            businessProfile: { bizRegistrationNumber: businessNumber },
          },
          select: STORE_SELECT,
          orderBy: { storeId: 'asc' },
        });
        if (candidates.length === 0) throw businessNumberMismatch();
        if (candidates.length > 1) throw storeSelectionRequired(candidates);
        return candidates[0];
      },
      // 기본키라 먼저 들어온 연결이 이긴다. 이긴 연결이 다른 점포면 점포 변경(점포코드를 보냈을 때)이거나 거부다.
      beforeIssue: async (tx, store, adminAccountId) => {
        await tx.posTossMerchant.createMany({
          data: [
            {
              tossMerchantId,
              storeId: store.storeId,
              businessNumber,
              merchantName: dto.tossMerchantName ?? '',
              linkedBy: adminAccountId,
            },
          ],
          skipDuplicates: true,
        });
        // 잠가 읽는다 — 점포 변경 · 매출 보고 · 이 가맹점의 다른 로그인이 이 행에서 줄을 선다. 잠그지 않으면 변경이 커밋되기
        // 전에 옛 점포로 만든 접속이 아래 종료를 피한다.
        const [link] = await tx.$queryRaw<
          { storeId: number; firstSaleAt: Date | null }[]
        >`SELECT store_id AS "storeId", first_sale_at AS "firstSaleAt" FROM pos_toss_merchants WHERE toss_merchant_id = ${tossMerchantId} FOR UPDATE`;
        // 그 사이 행이 삭제됐으면 다시 시도하게 한다.
        if (!link) return tossMerchantLinked();
        if (link.storeId === store.storeId) return null;
        // 옮기는 것은 resolveStore 가 점포 변경 검사를 마친 그 연결일 때뿐이다.
        if (relinkFrom === null || link.storeId !== relinkFrom)
          return tossMerchantLinked();
        if (link.firstSaleAt) return tossMerchantHasSales();
        await tx.posTossMerchant.updateMany({
          where: { tossMerchantId, storeId: link.storeId, firstSaleAt: null },
          data: {
            storeId: store.storeId,
            linkedBy: adminAccountId,
            linkedAt: new Date(),
            // 보내지 않으면 저장된 상호를 유지한다.
            // null 도 보내지 않은 것과 같다 — @IsOptional 이 null 을 그대로 넘기고 칸은 NOT NULL 이다.
            ...(dto.tossMerchantName != null
              ? { merchantName: dto.tossMerchantName }
              : {}),
          },
        });
        // 옛 점포로 열린 이 가맹점의 접속은 끝낸다.
        await tx.posSession.updateMany({
          where: { tossMerchantId, revokedAt: null },
          data: {
            revokedAt: new Date(),
            revokeReason: 'TOSS_MERCHANT_RELINKED',
          },
        });
        return null;
      },
    });
  }

  /** 점포코드의 점포 — 없거나 폐점이거나 관리하지 않으면 STORE_NOT_MANAGED */
  private async managedStoreByCode(
    storeCode: string,
    adminAccountId: number,
  ): Promise<PosStore> {
    const store = await this.prisma.store.findFirst({
      where: { storeCode: normalizeStoreCode(storeCode), isDeleted: false },
      select: STORE_SELECT,
    });
    return this.assertManaged(store, adminAccountId);
  }

  // 폐점 점포도 관리할 수 없는 점포와 같게 답한다.
  private async assertManaged<
    T extends { storeId: number; storeStatusCode: string },
  >(store: T | null, adminAccountId: number): Promise<T> {
    if (
      !store ||
      store.storeStatusCode === 'CLOSED' ||
      !(await this.scope.canManageStore(adminAccountId, store.storeId))
    )
      throw storeNotManaged();
    return store;
  }

  private async loginErp(
    dto: ErpCredentials,
    clientAddress: string | null,
    plan: ErpLoginPlan,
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
    const store = await plan.resolveStore(adminAccountId);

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
      const refused =
        plan.beforeIssue && (await plan.beforeIssue(tx, store, adminAccountId));
      if (refused) return { kind: 'refused' as const, error: refused };
      if (current.failedLoginCount > 0 || current.lockExpiresAt !== null)
        await tx.adminAccount.update({
          where: { adminAccountId },
          data: {
            failedLoginCount: 0,
            lockExpiresAt: null,
            updatedAt: current.updatedAt, // 로그인은 계정 수정이 아니다
          },
        });
      // 토스 POS 플러그인은 매장 PC 가 아니다 — 연결 신호를 보내지 않고 주문받기에 관여하지 않는다. PC 로 등록하면 그 로그아웃이
      // 켜진 PC 가 없다고 보고 점포의 주문받기를 끈다(PR #409 리뷰). PC 행이 없으면 로그아웃의 PC 종료도 아무것도 하지 않는다.
      if (!plan.tossMerchantId) {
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
      }
      const session = await this.sessions.issue(tx, {
        storeId: store.storeId,
        deviceUid: dto.deviceUid,
        accountKind: 'ERP',
        adminAccountId,
        tossMerchantId: plan.tossMerchantId ?? null,
      });
      await this.adminAuth.record(adminAccountId, clientAddress, null, tx);
      return { kind: 'issued' as const, session };
    };
    const outcome = await retryOnDeadlock(
      () => this.prisma.$transaction(login),
      `POS 로그인 관리자 ${adminAccountId}`,
    ).catch((error: unknown) => {
      // retryOnDeadlock 의 409(두 번 교착) · 503(시간 초과)만 폐점 문구라 로그인 것으로 바꾼다. 다른 오류는 그대로다.
      if (
        error instanceof ConflictException ||
        error instanceof ServiceUnavailableException
      )
        throw loginBusy();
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
    if (outcome.kind === 'refused') throw outcome.error;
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
      plan.tossMerchantId
        ? {
            tossMerchantId: plan.tossMerchantId,
            hasSales: Boolean(
              (
                await this.prisma.posTossMerchant.findUnique({
                  where: { tossMerchantId: plan.tossMerchantId },
                  select: { firstSaleAt: true },
                })
              )?.firstSaleAt,
            ),
          }
        : null,
    );
  }

  /** 접근 토큰을 새로 낸다. 점포와(웨일ERP 계정이면) 계정 · 관리 점포를 다시 확인하고, 어긋나면 접속을 끝낸다. */
  async refresh(refreshToken: string): Promise<PosSessionResponseDto> {
    const session = await this.sessions.find(refreshToken);
    const {
      posSessionId,
      storeId,
      accountKind,
      adminAccountId,
      tossMerchantId,
    } = session;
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
    // 토스 플러그인 접속 — 가맹점이 다른 점포로 옮겨졌으면 끝낸다.
    let tossMerchant: PosTossMerchantDto | null = null;
    if (tossMerchantId !== null) {
      const link = await this.prisma.posTossMerchant.findUnique({
        where: { tossMerchantId },
        select: { storeId: true, firstSaleAt: true },
      });
      if (link?.storeId !== storeId) {
        await this.sessions.revoke(posSessionId, 'TOSS_MERCHANT_RELINKED');
        throw sessionExpired();
      }
      tossMerchant = { tossMerchantId, hasSales: link.firstSaleAt !== null };
    }
    const expiresAt = await this.sessions.extend(posSessionId, {
      accountKind,
      tossMerchantId,
    });
    return this.respond(
      store,
      account,
      posSessionId,
      null,
      expiresAt,
      tossMerchant,
    );
  }

  /**
   * 로그아웃 — 이 접속을 끝내고, 같은 트랜잭션에서 이 PC 의 종료를 기록한다. 그 트랜잭션이 실패해도 접속은 끝낸다 —
   * 이때 PC 는 닫히지 않고 신호가 끊긴 것과 같아진다.
   */
  async logout(user: PosUser): Promise<void> {
    const { storeId, sid } = user;
    // 토스 POS 플러그인은 매장 PC 가 아니다(PC 행을 만들지 않는다) — 기기 ID 가 매장 PC 와 겹쳐도 그 PC 를 닫지 않게 접속만 끝낸다.
    if (user.type === 'toss') return this.sessions.revoke(sid, 'LOGOUT');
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
    tossMerchant: PosTossMerchantDto | null,
  ): Promise<PosSessionResponseDto> {
    const accountKind = account ? 'ERP' : 'STORE';
    const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS;
    const claims: JwtPayload & { jti: string; exp: number } = {
      sub: store.storeId,
      // 토스 POS 플러그인 접속은 종류가 따로다 — `@UserTypes` 에 toss 가 있는 경로(메뉴 · 매출 보고 · 로그아웃)만 연다.
      type: tossMerchant ? 'toss' : 'store',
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
      tossMerchant,
      // shortcut: 구독 판정 전(작업 순서 3)이라 늘 무기한, 파일럿 전에 3팀 구독 서비스로 교체
      subscription: {
        endDate: null,
        lastUsableAt: null,
        renewalNoticeDays: null,
      },
    };
  }
}
