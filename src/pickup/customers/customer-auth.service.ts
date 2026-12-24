import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { INVALID_SESSION_MESSAGE } from '../../auth-session/auth-session.service';
import {
  CLEARED_ATTEMPT_STATE,
  isLocked,
  registerFailure,
} from '../../auth/attempt-lock';
import type { JwtPayload } from '../../auth/auth.types';
import { readJwtSecret } from '../../auth/jwt-secret';
import {
  dummyPasswordHash,
  hashPassword,
  verifyPassword,
} from '../../auth/password';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CustomerError,
  customerKeyOf,
  maskCustomerEmail,
} from './customer-rules';
import {
  CustomerSessionService,
  IssuedCustomerSession,
} from './customer-session.service';
import { CustomerTermsService } from './customer-terms.service';
import type {
  CustomerEmailFindDto,
  CustomerLoginDto,
  CustomerSignupDto,
} from './dto/customer-auth.dto';
import type {
  CustomerAccessTokenResponseDto,
  CustomerLoginResponseDto,
  CustomerResponseDto,
} from './dto/customer.response.dto';

const ACCESS_TTL = '15m';

export const CUSTOMER_SELECT = {
  customerId: true,
  customerCode: true,
  email: true,
  name: true,
  phone: true,
} as const;

type CustomerRow = Prisma.CustomerGetPayload<{
  select: typeof CUSTOMER_SELECT;
}>;

/** 고객 앱 로그인 · 가입 · 아이디 찾기(F-LGNAUT · F-SIGNUP · F-FNDACC). */
@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: CustomerSessionService,
    private readonly terms: CustomerTermsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async login(dto: CustomerLoginDto): Promise<CustomerLoginResponseDto> {
    // 탈퇴한 회원은 이메일이 null 이라 없는 회원과 같은 답을 받는다(MBR-22).
    const found = await this.prisma.customer.findUnique({
      where: { email: dto.email },
      select: { customerId: true, passwordHash: true },
    });
    // 없는 회원도 같은 시간을 쓴다 — 걸린 시간으로 가입 여부를 알 수 없게.
    const matched = await verifyPassword(
      dto.password,
      found?.passwordHash ?? (await dummyPasswordHash()),
    );
    if (!found) throw new CustomerError('LOGIN_FAILED');

    // 실패 횟수를 되돌리지 않으려고 트랜잭션 안에서는 던지지 않고 결과만 준다.
    const outcome = await this.prisma.$transaction(async (tx) => {
      const { customerId } = found;
      // 회원 행을 잠가 동시에 틀린 시도가 같은 횟수를 읽지 않게 한다.
      await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${customerId} FOR UPDATE`;
      const now = new Date();
      const row = await tx.customer.findUniqueOrThrow({
        where: { customerId },
      });
      // 확인하는 사이에 탈퇴했거나 비밀번호가 바뀌었으면 확인한 결과를 쓰지 않는다.
      if (row.passwordHash !== found.passwordHash) return 'LOGIN_FAILED';
      const state = {
        failedCount: row.failedLoginCount,
        lockExpiresAt: row.loginLockExpiresAt,
      };
      const locked = isLocked(state, now);
      const succeeded = matched && !locked;
      await tx.customerLoginHistory.create({
        data: { customerId, isSucceeded: succeeded },
      });
      // 잠긴 동안의 시도는 세지 않는다 — 남의 잠금을 끝없이 미룰 수 없게.
      if (locked) return 'LOGIN_LOCKED';
      const next = succeeded
        ? CLEARED_ATTEMPT_STATE
        : registerFailure(state, now);
      await tx.customer.update({
        where: { customerId },
        data: {
          failedLoginCount: next.failedCount,
          loginLockExpiresAt: next.lockExpiresAt,
          ...(succeeded ? { lastLoginAt: now } : {}),
        },
      });
      if (!succeeded)
        return next.lockExpiresAt ? 'LOGIN_LOCKED' : 'LOGIN_FAILED';
      const session = await this.sessions.issue(tx, {
        customerId,
        deviceIdentifier: dto.deviceIdentifier,
        isRemembered: dto.rememberMe,
      });
      return { row, session };
    });
    if (typeof outcome === 'string') throw new CustomerError(outcome);
    return this.loginResponse(outcome.row, outcome.session);
  }

  async refresh(refreshToken: string): Promise<CustomerAccessTokenResponseDto> {
    const { customerId, sid, expiresAt } =
      await this.sessions.validate(refreshToken);
    return {
      accessToken: await this.sign(customerId, sid),
      refreshTokenExpiresAt: expiresAt,
    };
  }

  async me(customerId: number): Promise<CustomerResponseDto> {
    const row = await this.prisma.customer.findFirst({
      where: { customerId, status: 'ACTIVE' },
      select: CUSTOMER_SELECT,
    });
    if (!row) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    return customerResponse(row);
  }

  logout(sid: number): Promise<void> {
    return this.sessions.revoke(sid);
  }

  async isEmailAvailable(email: string): Promise<boolean> {
    return (await this.prisma.customer.count({ where: { email } })) === 0;
  }

  /** 가입하고 바로 로그인한다(MBR-17). 본인인증 전이라 CI 는 비운다(MBR-10). */
  async signUp(dto: CustomerSignupDto): Promise<CustomerLoginResponseDto> {
    const passwordHash = await hashPassword(dto.password);
    const now = new Date();
    const { termsVersions: shown } = dto;
    try {
      const { row, session } = await this.prisma.$transaction(async (tx) => {
        const row = await tx.customer.create({
          data: {
            email: dto.email,
            passwordHash,
            name: dto.name,
            phone: dto.phone,
            joinedAt: now,
            lastLoginAt: now,
            marketingPushAgreed: dto.marketingPushAgreed,
            marketingPushChangedAt: now,
            marketingSmsAgreed: dto.marketingSmsAgreed,
            marketingSmsChangedAt: now,
            locationAgreed: false,
          },
          select: CUSTOMER_SELECT,
        });
        const { customerId } = row;
        await this.terms.agree(
          tx,
          customerId,
          [
            { type: 'PICKUP_SERVICE', version: shown.service },
            { type: 'PICKUP_PRIVACY', version: shown.privacy },
            { type: 'PICKUP_THIRD_PARTY', version: shown.thirdParty },
            ...(dto.marketingPushAgreed || dto.marketingSmsAgreed
              ? [
                  {
                    type: 'PICKUP_MARKETING' as const,
                    version: shown.marketing,
                  },
                ]
              : []),
          ],
          now,
        );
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
      return await this.loginResponse(row, session);
    } catch (e) {
      // 가입 때 겹칠 수 있는 고유키는 이메일뿐이다(CI 는 비어 있고 회원코드는 순번이다).
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new CustomerError('EMAIL_TAKEN');
      throw e;
    }
  }

  /** 이름과 휴대폰번호로 가린 이메일을 찾는다. 연속 5회 틀리면 그 번호를 5분 동안 막는다(MBR-24 · 25). */
  async findEmail(dto: CustomerEmailFindDto): Promise<string> {
    const phoneKey = customerKeyOf(
      readJwtSecret(this.config.get<string>('JWT_SECRET')),
      'email-find',
      dto.phone,
    );
    const outcome = await this.prisma.$transaction(async (tx) => {
      // 잠글 회원 행이 없을 수 있어 번호 값으로 잠근다.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${phoneKey}, 0))`;
      const now = new Date();
      const attempt = await tx.customerEmailFindAttempt.findUnique({
        where: { phoneKey },
      });
      const state = attempt ?? CLEARED_ATTEMPT_STATE;
      if (isLocked(state, now)) return { error: 'FIND_LOCKED' } as const;
      const found = await tx.customer.findFirst({
        where: { name: dto.name, phone: dto.phone, status: 'ACTIVE' },
        orderBy: { customerId: 'desc' },
        select: { email: true },
      });
      if (found?.email) {
        await tx.customerEmailFindAttempt.deleteMany({ where: { phoneKey } });
        return { email: found.email };
      }
      const next = { ...registerFailure(state, now), updatedAt: now };
      await tx.customerEmailFindAttempt.upsert({
        where: { phoneKey },
        create: { phoneKey, ...next },
        update: next,
      });
      return {
        error: next.lockExpiresAt ? 'FIND_LOCKED' : 'MEMBER_NOT_FOUND',
      } as const;
    });
    if (outcome.error) throw new CustomerError(outcome.error);
    return maskCustomerEmail(outcome.email);
  }

  async loginResponse(
    row: CustomerRow,
    session: IssuedCustomerSession,
  ): Promise<CustomerLoginResponseDto> {
    return {
      accessToken: await this.sign(row.customerId, session.customerSessionId),
      refreshToken: session.refreshToken,
      refreshTokenExpiresAt: session.expiresAt,
      customer: customerResponse(row),
    };
  }

  private sign(customerId: number, sid: number): Promise<string> {
    const claims: JwtPayload = {
      sub: customerId,
      type: 'customer',
      typ: 'access',
      sid,
    };
    return this.jwt.signAsync(claims, { expiresIn: ACCESS_TTL });
  }
}

function customerResponse(row: CustomerRow): CustomerResponseDto {
  const { email, name, phone } = row;
  // 탈퇴한 회원만 비어 있다(customers_status_check). 확인한 뒤 탈퇴한 경우다.
  if (email === null || name === null || phone === null)
    throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
  return {
    customerId: row.customerId,
    customerCode: row.customerCode,
    email,
    name,
    phone,
  };
}
