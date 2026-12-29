import { Injectable, UnauthorizedException } from '@nestjs/common';
import { CustomerWithdrawalReason, Prisma } from '@prisma/client';
import { INVALID_SESSION_MESSAGE } from '../../auth-session/auth-session.service';
import { hashPassword, verifyPassword } from '../../auth/password';
import { PrismaService } from '../../prisma/prisma.service';
import { kstToday } from '../../staff-members/kst-date';
import { OrdersService } from '../orders/orders.service';
import { CustomerError } from './customer-rules';
import { CustomerSessionService } from './customer-session.service';
import { CustomerTermsService } from './customer-terms.service';
import type {
  CustomerConsentUpdateDto,
  CustomerWithdrawalDto,
} from './dto/customer-profile.dto';
import type { CustomerConsentsResponseDto } from './dto/customer.response.dto';

/** 이 가운데 하나라도 있으면 탈퇴할 수 없다(MBR-36). 승인 중인 결제는 곧 접수대기 주문이 되므로 함께 막는다. */
const OPEN_ORDER: Prisma.PickupOrderWhereInput[] = [
  { status: { in: ['WAITING_ACCEPTANCE', 'PREPARING', 'READY'] } },
  { refund: { status: { in: ['REQUESTED', 'FAILED'] } } },
  {
    payments: { some: { status: { in: ['APPROVING', 'NET_CANCELING'] } } },
  },
];

/** 로그인한 회원의 비밀번호 변경 · 수신 동의 · 탈퇴(F-MYINFO · F-APPSET · F-WTHDRW). */
@Injectable()
export class CustomerProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: CustomerSessionService,
    private readonly terms: CustomerTermsService,
    private readonly orders: OrdersService,
  ) {}

  async checkPassword(customerId: number, password: string): Promise<string> {
    const { passwordHash } = await this.active(this.prisma, customerId);
    if (!passwordHash || !(await verifyPassword(password, passwordHash)))
      throw new CustomerError('PASSWORD_MISMATCH');
    return passwordHash;
  }

  /** 이 기기만 유지하고 다른 기기는 로그아웃한다(MBR-29 · 31). */
  async changePassword(
    customerId: number,
    sid: number,
    current: string,
    next: string,
  ): Promise<void> {
    const checkedHash = await this.checkPassword(customerId, current);
    const passwordHash = await hashPassword(next);
    await this.prisma.$transaction(async (tx) => {
      // 확인한 비밀번호가 그대로일 때만 바꾼다 — 그 사이 다른 기기가 바꿨거나 탈퇴했으면 0건이다.
      const { count } = await tx.customer.updateMany({
        where: { customerId, passwordHash: checkedHash },
        data: { passwordHash, failedLoginCount: 0, loginLockExpiresAt: null },
      });
      // 회원 행을 기다리는 사이에 이 기기가 로그아웃됐으면 새로 로그인한 접속을 끝내지 않는다.
      await this.requireAliveSession(tx, customerId, sid);
      if (count === 0) throw new CustomerError('PASSWORD_MISMATCH');
      // 바꾸기 전에 받은 인증번호로 다시 바꿀 수 없게 한다.
      await tx.customerPasswordResetCode.updateMany({
        where: { customerId, usedAt: null },
        data: { usedAt: new Date() },
      });
      await this.sessions.revokeAll(tx, customerId, sid);
    });
  }

  async consents(customerId: number): Promise<CustomerConsentsResponseDto> {
    // 동의 상태와 약관 버전을 같은 시점의 값으로 읽는다.
    return this.prisma.$transaction(
      async (tx) => {
        const row = await this.active(tx, customerId);
        return {
          marketingPush: row.marketingPushAgreed === true,
          marketingSms: row.marketingSmsAgreed === true,
          location: row.locationAgreed === true,
          locationChangedAt: row.locationChangedAt,
          locationTermsVersion: row.locationAgreed
            ? await this.terms.agreedVersion(tx, customerId, 'PICKUP_LOCATION')
            : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** 바꾼 일시를 준다(MBR-44). 동의하면 화면에 보인 약관 버전을 함께 저장한다(MBR-46 · 49). */
  async saveConsent(
    customerId: number,
    { consent, agreed, termsVersion }: CustomerConsentUpdateDto,
  ): Promise<Date> {
    const changedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.customer.updateMany({
        where: { customerId, status: 'ACTIVE' },
        data: {
          MARKETING_PUSH: {
            marketingPushAgreed: agreed,
            marketingPushChangedAt: changedAt,
          },
          MARKETING_SMS: {
            marketingSmsAgreed: agreed,
            marketingSmsChangedAt: changedAt,
          },
          LOCATION: { locationAgreed: agreed, locationChangedAt: changedAt },
        }[consent],
      });
      if (count === 0) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
      if (agreed)
        await this.terms.agree(
          tx,
          customerId,
          [
            {
              type:
                consent === 'LOCATION' ? 'PICKUP_LOCATION' : 'PICKUP_MARKETING',
              version: termsVersion,
            },
          ],
          changedAt,
        );
    });
    return changedAt;
  }

  /** 개인정보를 바로 삭제하고 모든 기기에서 로그아웃한다(MBR-35 ~ 41). */
  async withdraw(
    customerId: number,
    sid: number,
    { reasons, comment }: CustomerWithdrawalDto,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // 결제창을 연 주문은 버린다 — 탈퇴한 뒤에 결제가 승인되지 않게. 탈퇴할 수 없으면 함께 되돌려진다.
      await this.orders.abandonAllPending(tx, customerId);
      // 주문 잠금 → 회원 행 순서다. 주문 생성이 주문 잠금 뒤에 회원을 확인해도 교착이 없다.
      await tx.$queryRaw`SELECT 1 FROM customers WHERE customer_id = ${customerId} FOR UPDATE`;
      await this.active(tx, customerId);
      // 회원 행을 기다리는 사이에 다른 기기가 비밀번호를 바꿔 이 접속을 끝냈을 수 있다.
      await this.requireAliveSession(tx, customerId, sid);
      if (
        (await tx.pickupOrder.count({
          where: { customerId, OR: OPEN_ORDER },
        })) > 0
      )
        throw new CustomerError('ORDER_IN_PROGRESS');
      const now = new Date();
      await tx.customer.update({
        where: { customerId },
        data: {
          status: 'WITHDRAWN',
          withdrawnAt: now,
          withdrawalReasons: [
            ...reasons,
            ...(comment ? [CustomerWithdrawalReason.DIRECT_INPUT] : []),
          ],
          email: null,
          passwordHash: null,
          name: null,
          phone: null,
          ci: null,
          failedLoginCount: 0,
          loginLockExpiresAt: null,
          lastLoginAt: null,
          marketingPushAgreed: null,
          marketingPushChangedAt: null,
          marketingSmsAgreed: null,
          marketingSmsChangedAt: null,
          locationAgreed: null,
          locationChangedAt: null,
        },
      });
      // 재발송 횟수는 이메일로 세므로 줄은 유지하고 회원과의 연결만 끊는다. 하루 뒤 삭제된다.
      await tx.customerPasswordResetCode.updateMany({
        where: { customerId },
        data: { customerId: null, usedAt: now },
      });
      // 접속은 인증번호 다음에 잠근다 — 비밀번호 변경 · 삭제 배치와 순서가 같아야 교착이 없다.
      await tx.customerSession.deleteMany({ where: { customerId } });
      // 위치 동의 기록은 탈퇴하면 지체 없이 파기한다(MBR-37).
      await tx.customerTermsAgreement.deleteMany({
        where: {
          customerId,
          termsVersion: { termsTypeCode: 'PICKUP_LOCATION' },
        },
      });
      await tx.pickupStoreFavorite.deleteMany({ where: { customerId } });
      await tx.pickupCart.deleteMany({ where: { customerId } });
      await tx.pickupRecentRequestNote.deleteMany({ where: { customerId } });
      if (comment)
        await tx.customerWithdrawalComment.create({
          data: { comment, writtenOn: kstToday(now) },
        });
    });
  }

  /** 가드가 접속을 확인한 뒤 끝났거나 만료됐을 수 있다. */
  private async requireAliveSession(
    tx: Prisma.TransactionClient,
    customerId: number,
    sid: number,
  ): Promise<void> {
    const alive = await tx.customerSession.count({
      where: {
        customerSessionId: sid,
        customerId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (alive === 0) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
  }

  /** 가드가 접속을 확인한 뒤 탈퇴했을 수 있다. */
  private async active(
    client: Pick<Prisma.TransactionClient, 'customer'>,
    customerId: number,
  ) {
    const row = await client.customer.findFirst({
      where: { customerId, status: 'ACTIVE' },
    });
    if (!row) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    return row;
  }
}
