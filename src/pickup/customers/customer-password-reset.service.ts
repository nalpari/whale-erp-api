import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { MAX_FAILED_ATTEMPTS } from '../../auth/attempt-lock';
import { readJwtSecret } from '../../auth/jwt-secret';
import { hashPassword, verifyPassword } from '../../auth/password';
import { PrismaService } from '../../prisma/prisma.service';
import { CUSTOMER_SELECT, CustomerAuthService } from './customer-auth.service';
import {
  CustomerError,
  CustomerErrorCode,
  customerKeyOf,
  generateResetCode,
} from './customer-rules';
import { CustomerSessionService } from './customer-session.service';
import type { CustomerPasswordResetDto } from './dto/customer-auth.dto';
import type { CustomerLoginResponseDto } from './dto/customer.response.dto';
import { RESET_CODE_SENDER } from './reset-code.sender';
import type { ResetCodeSender } from './reset-code.sender';

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const RESEND_INTERVAL_MS = 60 * 1000;
export const CODE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_CODES_PER_WINDOW = 10;

type Rejected = { error: CustomerErrorCode };

/**
 * 비밀번호 찾기(MBR-26 ~ 29). 가입하지 않은 이메일도 인증번호를 만들어 저장하고 보내지만 않는다 — 재발송 제한 · 틀린 횟수 ·
 * 만료의 답이 가입한 이메일과 같아 가입 여부를 알 수 없다.
 */
@Injectable()
export class CustomerPasswordResetService {
  private readonly logger = new Logger(CustomerPasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: CustomerSessionService,
    private readonly auth: CustomerAuthService,
    private readonly config: ConfigService,
    @Inject(RESET_CODE_SENDER) private readonly send: ResetCodeSender,
  ) {}

  async sendCode(email: string): Promise<void> {
    if (!this.send)
      throw new ServiceUnavailableException(
        '지금은 인증번호를 보낼 수 없습니다. 잠시 뒤에 다시 시도하세요.',
      );
    const emailKey = this.keyOf(email);
    const code = generateResetCode();
    const codeHash = await hashPassword(code);
    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, emailKey);
      const now = new Date();
      const recent = await tx.customerPasswordResetCode.findMany({
        where: {
          emailKey,
          issuedAt: { gt: new Date(now.getTime() - CODE_WINDOW_MS) },
        },
        orderBy: { issuedAt: 'desc' },
        select: { issuedAt: true },
      });
      if (recent.length >= MAX_CODES_PER_WINDOW)
        return { error: 'CODE_DAILY_LIMIT' } as const;
      if (
        recent.length > 0 &&
        now.getTime() - recent[0].issuedAt.getTime() < RESEND_INTERVAL_MS
      )
        return { error: 'CODE_TOO_SOON' } as const;
      // 탈퇴 · 비밀번호 변경과 같은 순서(회원 → 인증번호)로 잠근다. 탈퇴를 기다렸으면 이메일이 비어 회원이 아닌 것으로 나온다.
      const [customer = null] = await tx.$queryRaw<{ customer_id: number }[]>`
        SELECT customer_id FROM customers WHERE email = ${email} FOR SHARE`;
      // 새로 보내면 앞 번호는 무효다.
      await tx.customerPasswordResetCode.updateMany({
        where: { emailKey, usedAt: null },
        data: { usedAt: now },
      });
      await tx.customerPasswordResetCode.create({
        data: {
          emailKey,
          customerId: customer?.customer_id,
          codeHash,
          issuedAt: now,
          expiresAt: new Date(now.getTime() + CODE_LIFETIME_MS),
        },
      });
      return { isMember: customer !== null };
    });
    if ('error' in outcome && outcome.error)
      throw new CustomerError(outcome.error);
    // 메일을 기다리지 않는다 — 기다리면 가입한 이메일만 답이 늦어진다.
    if (outcome.isMember)
      this.send(email, code).catch((e: unknown) =>
        this.logger.error(
          '비밀번호 찾기 인증번호 발송 실패',
          // 메일 서버의 답에 주소가 있을 수 있어 메시지는 적지 않는다.
          e instanceof Error ? e.name : typeof e,
        ),
      );
  }

  async verify(email: string, code: string): Promise<void> {
    const outcome = await this.prisma.$transaction((tx) =>
      this.check(tx, email, code),
    );
    if ('error' in outcome) throw new CustomerError(outcome.error);
  }

  /** 인증번호를 다시 확인하고 비밀번호를 바꾼다. 모든 기기를 로그아웃하고 이 기기만 로그인한다(MBR-29). */
  async reset(
    dto: CustomerPasswordResetDto,
  ): Promise<CustomerLoginResponseDto> {
    const passwordHash = await hashPassword(dto.password);
    const outcome = await this.prisma.$transaction(async (tx) => {
      const checked = await this.check(tx, dto.email, dto.code);
      if ('error' in checked) return checked;
      const { customerId } = checked;
      const now = new Date();
      await tx.customerPasswordResetCode.updateMany({
        where: { emailKey: this.keyOf(dto.email), usedAt: null },
        data: { usedAt: now },
      });
      const row = await tx.customer.update({
        where: { customerId },
        data: {
          passwordHash,
          failedLoginCount: 0,
          loginLockExpiresAt: null,
          lastLoginAt: now,
        },
        select: CUSTOMER_SELECT,
      });
      await this.sessions.revokeAll(tx, customerId);
      await tx.customerLoginHistory.create({
        data: { customerId, isSucceeded: true },
      });
      const session = await this.sessions.issue(tx, {
        customerId,
        deviceIdentifier: dto.deviceIdentifier,
        isRemembered: true,
      });
      return { row, session };
    });
    if ('error' in outcome) throw new CustomerError(outcome.error);
    return this.auth.loginResponse(outcome.row, outcome.session);
  }

  /** 틀린 횟수가 되돌려지지 않게 던지지 않고 결과만 준다. 맞으면 회원 행도 잠근다. */
  private async check(
    tx: Prisma.TransactionClient,
    email: string,
    code: string,
  ): Promise<Rejected | { customerId: number }> {
    const emailKey = this.keyOf(email);
    await this.lock(tx, emailKey);
    const row = await tx.customerPasswordResetCode.findFirst({
      where: { emailKey, usedAt: null },
      orderBy: { issuedAt: 'desc' },
    });
    if (!row || row.expiresAt <= new Date()) return { error: 'CODE_EXPIRED' };
    if (row.attemptCount >= MAX_FAILED_ATTEMPTS)
      return { error: 'CODE_LOCKED' };
    if ((await verifyPassword(code, row.codeHash)) && row.customerId !== null) {
      // 발송한 뒤 탈퇴했으면 이메일이 비어 맞지 않는다. 같은 이메일로 다시 가입한 회원도 다른 회원이다.
      const [alive] = await tx.$queryRaw<{ customer_id: number }[]>`
        SELECT customer_id FROM customers
        WHERE customer_id = ${row.customerId} AND email = ${email} FOR UPDATE`;
      // 회원 행을 기다리는 사이에 만료됐거나, 내 정보에서 비밀번호를 바꿔 무효가 됐을 수 있다.
      const usable = await tx.customerPasswordResetCode.count({
        where: {
          customerPasswordResetCodeId: row.customerPasswordResetCodeId,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (alive && usable > 0) return { customerId: row.customerId };
      return { error: 'CODE_EXPIRED' };
    }
    await tx.customerPasswordResetCode.update({
      where: { customerPasswordResetCodeId: row.customerPasswordResetCodeId },
      data: { attemptCount: { increment: 1 } },
    });
    return {
      error:
        row.attemptCount + 1 >= MAX_FAILED_ATTEMPTS
          ? 'CODE_LOCKED'
          : 'CODE_MISMATCH',
    };
  }

  private keyOf(email: string): string {
    return customerKeyOf(
      readJwtSecret(this.config.get<string>('JWT_SECRET')),
      'reset-code',
      email,
    );
  }

  private async lock(tx: Prisma.TransactionClient, key: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}
