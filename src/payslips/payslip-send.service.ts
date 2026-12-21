import {
  BadGatewayException,
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PayslipStatus, Prisma } from '@prisma/client';
import {
  AdminScopeService,
  consentOpensStore,
  hidesPersonalData,
} from '../admin-scope/admin-scope.service';
import {
  HQ_SHARING_CONSENTED,
  HQ_SHARING_SELECT,
  hqSharingConsentedOf,
} from '../admin-scope/hq-sharing';
import { readStaffAppUrl } from '../auth/staff-app-url';
import { noticeStaff } from '../notifications/staff-notice';
import { containsText } from '../common/contains-text';
import { errorKind } from '../common/error-kind';
import { isSameMillisecond, sameMillisecond } from '../common/updated-at';
import { isProduction } from '../config/profile';
import {
  OPTIONAL_MAIL_SERVICE,
  type OptionalMailService,
} from '../mail/mail.module';
import {
  isMailTransportError,
  type MailAttachment,
} from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { PayslipStatusChangeDto } from './dto/payslip-edit.dto';
import { SendPayslipsDto } from './dto/payslip-send.dto';
import {
  PayslipSendFailure,
  PayslipSendResultDto,
} from './dto/payslip-send.response.dto';
import { PayslipDetailResponseDto } from './dto/payslip.response.dto';
import { stale, statusConflict } from './payslip-edit.service';
import { PayslipListService } from './payslip-list.service';
import { PAYSLIP_NOT_FOUND_MESSAGE } from './payslip-menu';
import { DETAIL_SELECT, toSummary } from './my-payslips.service';
import { payslipInsurance } from './payslip-insurance';
import {
  payslipPdfFileName,
  payslipPdfModel,
  renderPayslipPdf,
} from './payslip-pdf';
import {
  dateOnly,
  monthRange,
  pickedStores,
  SENDING_STALE_MS,
  storeNames,
  publicHolidaysOf,
  workBreakdownOf,
} from './payslip-shared';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { targetStores } from '../admin-scope/target-stores';
import { PAYSLIP_BP_NOT_CHOSEN } from './payslip-target-bp';
import {
  isFirstSend,
  payMonthLabel,
  type SendGroupSheet,
  sendGroups,
  sendTogether,
  siblingNotConfirmedMessage,
  unconfirmedSiblings,
} from './payslip-split';

/** 직원 앱의 명세서 상세 경로(직원 근무 앱 `/pay/[payslipId]`). */
const STAFF_APP_PAYSLIP_PATH = '/pay/';

const TARGET_SELECT = {
  payslipId: true,
  status: true,
  updatedAt: true,
  storeId: true,
  staffMemberId: true,
  periodStartDate: true,
  periodEndDate: true,
  employmentType: true,
  staffMember: {
    select: {
      name: true,
      account: {
        select: {
          accountId: true,
          email: true,
          status: true,
          ...HQ_SHARING_SELECT.account.select,
        },
      },
    },
  },
  // 전에 이메일로 보낸 적이 있으면(확정 취소 뒤 다시 확정) 재발송 템플릿이다
  payslipDispatches: {
    where: { channel: 'EMAIL', status: 'SUCCEEDED' },
    take: 1,
    select: { payslipDispatchId: true },
  },
} satisfies Prisma.PayslipSelect;
type Target = Prisma.PayslipGetPayload<{ select: typeof TARGET_SELECT }>;

const FAILURE_MESSAGE: Record<PayslipSendFailure, string> = {
  MAIL_NOT_CONFIGURED: '메일 설정(MAIL_*)이 없어 보낼 수 없습니다.',
  APP_URL_NOT_CONFIGURED:
    '직원 앱 주소(STAFF_APP_URL)가 없어 보낼 수 없습니다.',
  NO_EMAIL: '직원 앱 계정이 없어(가입 전 · 탈퇴) 보낼 곳이 없습니다.',
  CONFLICT:
    '그사이 다른 관리자가 이 급여명세서를 고쳤거나 보내고 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  // SMTP 시간 초과면 메일이 나갔을 수도 있어 「이력부터 확인」을 앞세운다
  MAIL_FAILED:
    '메일을 보내지 못했습니다. 발송 이력을 확인한 뒤 다시 보내 주세요.',
  MASKED: '본사 제공 동의가 없는 직원이라 보낼 수 없습니다.',
  // 실제 문장은 덜 확정된 장의 형태 · 기간으로 만든다(siblingNotConfirmedMessage)
  SPLIT_SIBLING_NOT_CONFIRMED: '같은 달 명세서를 먼저 확정해 주세요.',
};

type Delivery = { ok: true } | { ok: false; reason: PayslipSendFailure };

/** 단건 발송 실패 → 응답 예외 */
function sendFailure(reason: PayslipSendFailure) {
  const body = (status: HttpStatus, error: string) => ({
    statusCode: status,
    error,
    code: reason,
    message: FAILURE_MESSAGE[reason],
  });
  switch (reason) {
    case 'MAIL_NOT_CONFIGURED':
    case 'APP_URL_NOT_CONFIGURED':
      return new ServiceUnavailableException(
        body(HttpStatus.SERVICE_UNAVAILABLE, 'Service Unavailable'),
      );
    case 'NO_EMAIL':
      return new UnprocessableEntityException(
        body(HttpStatus.UNPROCESSABLE_ENTITY, 'Unprocessable Entity'),
      );
    case 'CONFLICT':
      // 단건은 읽은 값이 같아도 다른 요청이 보내는 중이면 여기로 온다 — 「고쳤습니다」만으로는 설명이 안 된다
      return new ConflictException({
        ...body(HttpStatus.CONFLICT, 'Conflict'),
        code: 'PAYSLIP_STALE',
      });
    default:
      return new BadGatewayException({
        ...body(HttpStatus.BAD_GATEWAY, 'Bad Gateway'),
        code: 'SEND_FAILED',
      });
  }
}

/**
 * 급여명세서 발송 · 재발송 (WHALEERP-231). 확정한 명세서를 직원 앱 계정의 이메일로 보낸다(EMAIL_PAYSLIP_SENT, 전에 보낸 적이
 * 있으면 EMAIL_PAYSLIP_RESENT) — 메일의 버튼은 직원 앱 명세서 상세(`/pay/{id}`)로 가고, 그 명세서 PDF(직원 앱 내보내기와 같은 것)를
 * 첨부한다(PAY-08, WHALEERP-766 — PDF 를 만들지 못하면 첨부 없이 보내고 처리 이력 문구에 사유를 남긴다). 발송 완료로 옮기면서 직원 알림(알림함 줄과
 * 앱 푸시 발송 대기, PUSH_PAYSLIP_SENT · RESENT, #259)도 만든다 — 실제 앱 푸시는 아직 없다(기기 토큰 · FCM, #261 · #321).
 * 급여 지급은 하지 않는다.
 *
 * 한 장을 보내는 순서: 읽은 상태 · updatedAt 을 조건으로, 발송 중 표시(sendingStartedAt)가 빈 것만 표시를 채워 잡는다
 * (같은 명세서를 두 요청이 함께 보내지 않게 — 잡은 뒤에 새로 읽은 요청도 표시 때문에 잡지 못한다) →
 * 트랜잭션 밖에서 메일(되돌릴 수 없어 커밋 뒤에 보낸다, mail.md) → 성공이면 발송 완료 · 발송 이력(성공) · 처리 이력(발송),
 * 실패면 발송 이력(실패)만 — 상태는 확정 그대로라 다시 보낼 수 있다. 메일이 나갔는데 그사이 확정이 취소됐거나 취소 뒤
 * 다시 확정됐으면(잡은 updatedAt 이 바뀜) 상태는 두고 이력만 남긴다. 어느 쪽이든 끝나면 발송 중 표시를 비운다 — 단 메일은
 * 나갔는데 기록 쓰기가 실패하면 비우지 않는다(메일이 간 줄 모르고 바로 다시 보내지 않게, 5분 뒤 풀린다).
 */
@Injectable()
export class PayslipSendService {
  private readonly logger = new Logger(PayslipSendService.name);
  private readonly appUrl: string | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: AdminScopeService,
    private readonly detail: PayslipListService,
    @Inject(OPTIONAL_MAIL_SERVICE) private readonly mail: OptionalMailService,
    config: ConfigService,
  ) {
    this.appUrl = readStaffAppUrl(
      config.get<string>('STAFF_APP_URL'),
      isProduction(),
    );
  }

  /** 발송 — 확정만. */
  send(
    adminAccountId: number,
    payslipId: number,
    dto: PayslipStatusChangeDto,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    return this.sendOne(adminAccountId, payslipId, dto, 'CONFIRMED', bp);
  }

  /** 재발송 — 발송 완료만. 재발송 템플릿(문구는 처음 발송과 같다, 쟁점 NOTI-6 · #605). */
  resend(
    adminAccountId: number,
    payslipId: number,
    dto: PayslipStatusChangeDto,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    return this.sendOne(adminAccountId, payslipId, dto, 'SENT', bp);
  }

  /**
   * 그 달 확정 명세서 일괄 발송(목록 「확정 N건 발송」). 점포 · 직원명은 목록과 같은 조건이다. 한 장씩 보내 일부가 실패해도
   * 보낸 것은 그대로이고, 실패한 것은 이유와 함께 failed 에 담는다. 본사 역할에게 가려지는 명세서는 보내지 않고 이름 없이
   * MASKED 로 센다(목록의 확정 건수에 들어 있어서). 관리자 계정이 사용 중이 아니면 null(403).
   */
  async sendMany(
    adminAccountId: number,
    dto: SendPayslipsDto,
    bp?: TargetBpContext,
  ): Promise<PayslipSendResultDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    if (!manageable) return null;
    const result: PayslipSendResultDto = { sent: [], failed: [] };
    const stores = await pickedStores(
      this.prisma,
      manageable.stores,
      dto.storeIds,
      dto.storeTypes,
    );
    if (stores.length === 0) return result;

    const storeById = new Map(stores.map((s) => [s.storeId, s]));
    const hidden = (storeId: number, consented: boolean) =>
      hidesPersonalData(
        manageable.roleTypeCode,
        storeById.get(storeId),
        consented,
      );
    const ids = (list: typeof stores) => list.map((s) => s.storeId);
    const open = stores.filter((s) => !hidden(s.storeId, false));
    // 동의한 직원만 보이는 점포 — 폐점한 가맹 점포는 동의해도 가려 어느 갈래에도 들지 않는다
    const masking = stores.filter((s) =>
      consentOpensStore(manageable.roleTypeCode, s),
    );
    const name = dto.staffName
      ? { staffMember: { name: containsText(dto.staffName) } }
      : null;
    // 직원명으로 거르면 가린 직원은 목록 · 건수에서 빠진다 — 같은 대상을 보낸다
    const scopeWhere: Prisma.PayslipWhereInput =
      name && open.length < stores.length
        ? {
            OR: [
              { storeId: { in: ids(open) } },
              {
                storeId: { in: ids(masking) },
                staffMember: HQ_SHARING_CONSENTED,
              },
            ],
          }
        : { storeId: { in: ids(stores) } };
    const rows = await this.prisma.payslip.findMany({
      where: {
        AND: [
          scopeWhere,
          { periodStartDate: monthRange(dto.month) },
          { status: 'CONFIRMED' },
          ...(name ? [name] : []),
        ],
      },
      orderBy: [{ staffMember: { name: 'asc' } }, { payslipId: 'asc' }],
      select: TARGET_SELECT,
    });
    if (rows.length === 0) return result;

    const names = await storeNames(
      this.prisma,
      rows.map((r) => r.storeId),
    );
    // 같은 달 묶음(PAY-25) — 처음 보내는데 덜 확정된 묶음의 확정 장은 보내지 않는다
    const groups = await sendGroups(
      this.prisma,
      [...new Set(rows.map((r) => r.staffMemberId))],
      dto.month,
    );
    const masked: PayslipSendResultDto['failed'] = [];
    const done = new Set<number>();
    const record = (r: Target, delivery: Delivery) => {
      if (delivery.ok)
        result.sent.push({
          payslipId: r.payslipId,
          staffName: r.staffMember.name,
        });
      else
        result.failed.push({
          payslipId: r.payslipId,
          staffName: r.staffMember.name,
          reason: delivery.reason,
          message: FAILURE_MESSAGE[delivery.reason],
        });
    };
    for (const r of rows) {
      if (done.has(r.payslipId)) continue;
      if (hidden(r.storeId, hqSharingConsentedOf(r.staffMember))) {
        masked.push({
          payslipId: null,
          staffName: null,
          reason: 'MASKED',
          message: FAILURE_MESSAGE.MASKED,
        });
        continue;
      }
      const pending = unconfirmedSiblings(
        groups.filter((g) => g.staffMemberId === r.staffMemberId),
      );
      if (pending.length > 0) {
        result.failed.push({
          payslipId: r.payslipId,
          staffName: r.staffMember.name,
          reason: 'SPLIT_SIBLING_NOT_CONFIRMED',
          message: siblingNotConfirmedMessage(pending),
        });
        continue;
      }
      // 처음 보내는 묶음에 확정 장이 둘 이상이면 첫 메일 전에 모두 잡고 다시 본다(결정 기록 11) — 못 잡으면 그 묶음 장은 모두 CONFLICT,
      // 메일 0통. 잡았으면 payslipId 순으로 장마다 보낸다(장마다 성공 · 실패). 처음 읽은 대상에 그 확정 장이 없어도(그사이 확정 등)
      // 대상 장만 보내지 않고 같은 잡기 · 다시 보기를 거친다 — 집합이 달라 CONFLICT
      const group = groups.filter((g) => g.staffMemberId === r.staffMemberId);
      const together =
        isFirstSend(group) &&
        group.filter((g) => g.status === 'CONFIRMED').length >= 2;
      if (!together) {
        record(r, await this.deliver(adminAccountId, r, names(r.storeId)));
        continue;
      }
      const sheets = rows.filter(
        (x) =>
          x.staffMemberId === r.staffMemberId &&
          !hidden(x.storeId, hqSharingConsentedOf(x.staffMember)),
      );
      for (const x of sheets) done.add(x.payslipId);
      const ready = await this.recipient(r);
      if (!ready.ok) {
        for (const x of sheets) record(x, ready);
        continue;
      }
      const held = await this.claimGroup(sheets, r.staffMemberId, dto.month);
      if (!held.ok) {
        for (const x of sheets) record(x, { ok: false, reason: 'CONFLICT' });
        continue;
      }
      for (const c of held.claimed)
        record(
          c.t,
          await this.sendClaimed(
            adminAccountId,
            c.t,
            names(c.t.storeId),
            ready.account,
            c.at,
          ),
        );
    }
    result.failed.push(...masked);
    return result;
  }

  private async sendOne(
    adminAccountId: number,
    payslipId: number,
    dto: PayslipStatusChangeDto,
    from: PayslipStatus,
    bp?: TargetBpContext,
  ): Promise<PayslipDetailResponseDto | null> {
    const manageable = await targetStores(
      this.scope,
      this.prisma,
      adminAccountId,
      bp,
      PAYSLIP_BP_NOT_CHOSEN,
    );
    const target =
      manageable &&
      (await this.prisma.payslip.findFirst({
        where: {
          payslipId,
          storeId: { in: manageable.stores.map((s) => s.storeId) },
        },
        select: TARGET_SELECT,
      }));
    if (
      !manageable ||
      !target ||
      hidesPersonalData(
        manageable.roleTypeCode,
        manageable.stores.find((s) => s.storeId === target.storeId),
        hqSharingConsentedOf(target.staffMember),
      )
    )
      throw new NotFoundException(PAYSLIP_NOT_FOUND_MESSAGE);
    if (target.status !== from) throw statusConflict(target.status);
    if (!isSameMillisecond(target.updatedAt, dto.updatedAt)) throw stale();

    // 처음 보냄이면 같은 달 장이 모두 확정 · 발송이어야 하고 확정 장을 함께 보낸다(PAY-25). 다시 보내기 · 모든 장을 보낸 뒤는 이 장만
    let otherIds: number[] = [];
    let together: Target[] = [];
    if (from === 'CONFIRMED') {
      const group = await sendGroups(
        this.prisma,
        [target.staffMemberId],
        dateOnly(target.periodStartDate).slice(0, 7),
      );
      // 함께 보낼 장 — 상세 sendTogetherCount 와 같은 함수(PAY-25, 결정 기록 18)
      const decided = sendTogether(group, target.payslipId);
      const { pending } = decided;
      if (pending.length > 0)
        throw new UnprocessableEntityException({
          statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
          error: 'Unprocessable Entity',
          code: 'SPLIT_SIBLING_NOT_CONFIRMED',
          message: siblingNotConfirmedMessage(pending),
          payslipIds: pending.map((g) => g.payslipId),
        });
      otherIds = decided.otherIds;
      if (otherIds.length > 0)
        together = await this.prisma.payslip.findMany({
          where: { payslipId: { in: otherIds }, status: 'CONFIRMED' },
          orderBy: [{ periodStartDate: 'asc' }, { payslipId: 'asc' }],
          select: TARGET_SELECT,
        });
    }

    const names = await storeNames(this.prisma, [target.storeId]);
    if (otherIds.length === 0) {
      const delivery = await this.deliver(
        adminAccountId,
        target,
        names(target.storeId),
      );
      if (!delivery.ok) throw sendFailure(delivery.reason);
      return this.detail.findOne(adminAccountId, payslipId, bp);
    }
    // 처음 보냄 · 함께 보낼 장이 있다고 봤으면 다시 읽어 빠졌어도 단독 발송하지 않고 첫 메일 전에 모두 잡고 묶음을 다시 본다(결정 기록 11)
    // — 못 잡으면 아무것도 보내지 않는다. 다시 읽은 묶음에 확정 안 된 장이 있으면 422, 확정 장 집합이 잡은 장과 다르면 409,
    // 빠진 장이 그사이 발송 완료였으면 대상 장만 보낸다
    const ready = await this.recipient(target);
    if (!ready.ok) throw sendFailure(ready.reason);
    const held = await this.claimGroup(
      [target, ...together],
      target.staffMemberId,
      dateOnly(target.periodStartDate).slice(0, 7),
    );
    if (!held.ok) {
      if (held.pending)
        throw new UnprocessableEntityException({
          statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
          error: 'Unprocessable Entity',
          code: 'SPLIT_SIBLING_NOT_CONFIRMED',
          message: siblingNotConfirmedMessage(held.pending),
          payslipIds: held.pending.map((g) => g.payslipId),
        });
      throw sendFailure('CONFLICT');
    }
    const mine = held.claimed.find((c) => c.t.payslipId === target.payslipId)!;
    const rest = held.claimed.filter((c) => c !== mine);
    const delivery = await this.sendClaimed(
      adminAccountId,
      target,
      names(target.storeId),
      ready.account,
      mine.at,
    );
    // 이 장이 실패하면 함께 잡은 장도 풀고 보내지 않는다(모두 확정 그대로 — 고친 뒤 이 장 [발송]으로 다시 함께 보낸다)
    if (!delivery.ok) {
      await this.releaseAll(rest);
      throw sendFailure(delivery.reason);
    }
    // 함께 보내는 장이 실패하면 그 장은 확정 그대로 · 발송 이력 실패로 남고 응답은 이 장의 결과다(그 장의 [발송]으로 다시 보낸다)
    for (const c of rest)
      await this.deliverTogether(
        adminAccountId,
        c.t,
        names(c.t.storeId),
        ready.account,
        c.at,
      );
    return this.detail.findOne(adminAccountId, payslipId, bp);
  }

  /**
   * 함께 보내는 장 하나(PAY-25) — 이미 잡은 장을 보낸다. 결과를 버리지 않는다: 실패(ok:false)나 예외면 payslipId · 사유를 로그와 발송
   * 이력(실패)에 남기고 던지지 않는다 — 대상 장은 이미 보냈으니 응답은 대상 장 결과다. 그 장은 확정 그대로라 그 장 [발송]으로 다시
   * 보낸다(그때는 그 장만). 메일 실패(MAIL_FAILED)는 sendClaimed 가 이미 표시를 풀고 실패 이력을 남겼다.
   */
  private async deliverTogether(
    adminAccountId: number,
    t: Target,
    storeName: string,
    account: { accountId: number; email: string },
    claimedAt: Date,
  ): Promise<void> {
    const at = `payslip=${t.payslipId}`;
    let reason: string;
    try {
      const result = await this.sendClaimed(
        adminAccountId,
        t,
        storeName,
        account,
        claimedAt,
      );
      if (result.ok) return;
      reason = result.reason;
      this.logger.warn(`payslip sibling NOT SENT ${at} reason=${reason}`);
      if (reason === 'MAIL_FAILED') return;
    } catch (e) {
      reason = errorKind(e);
      this.logger.error(
        `payslip sibling NOT SENT ${at} ${reason}: ${e instanceof Error ? e.message : String(e)}`,
      );
      await this.release(t, claimedAt).catch((releaseError: unknown) =>
        this.logger.error(
          `payslip claim not released ${at} ${errorKind(releaseError)}`,
        ),
      );
    }
    await this.prisma.payslipDispatch
      .create({
        data: {
          payslipId: t.payslipId,
          channel: 'EMAIL',
          status: 'FAILED',
          sentBy: adminAccountId,
        },
      })
      .catch((logError: unknown) =>
        this.logger.error(
          `payslip dispatch FAILED row not written ${at} ${errorKind(logError)}`,
        ),
      );
  }

  /**
   * 같은 달 묶음의 보낼 장을 payslipId 오름차순으로 모두 잡고 묶음을 다시 읽는다(결정 기록 11). 하나라도 못 잡거나(그사이 확정 취소 ·
   * 수정 · 다른 요청이 보내는 중) 다시 읽은 묶음에 확정 안 된 장이 생겼거나 확정 장 집합이 잡은 장과 다르면 잡은 것을 모두 풀고 실패 —
   * 확정 안 된 장이 생긴 경우만 `pending` 을 싣는다
   */
  private async claimGroup(
    sheets: readonly Target[],
    staffMemberId: number,
    month: string,
  ): Promise<
    | { ok: true; claimed: { t: Target; at: Date }[] }
    | { ok: false; pending: SendGroupSheet[] | null }
  > {
    const claimed: { t: Target; at: Date }[] = [];
    let group: SendGroupSheet[];
    try {
      for (const t of [...sheets].sort((a, b) => a.payslipId - b.payslipId)) {
        const at = await this.claim(t);
        if (!at) {
          await this.releaseAll(claimed);
          return { ok: false, pending: null };
        }
        claimed.push({ t, at });
      }
      group = await sendGroups(this.prisma, [staffMemberId], month);
    } catch (e) {
      // 잡기 · 다시 읽기가 예외면 잡은 장 표시를 풀고 그대로 던진다(5분 자동 해제까지 다시 보내기가 막히지 않게)
      await this.releaseAll(claimed);
      throw e;
    }
    const pending = unconfirmedSiblings(group);
    const confirmed = group
      .filter((g) => g.status === 'CONFIRMED')
      .map((g) => g.payslipId)
      .sort((a, b) => a - b);
    const ids = claimed.map((c) => c.t.payslipId);
    if (pending.length > 0 || confirmed.join() !== ids.join()) {
      await this.releaseAll(claimed);
      return { ok: false, pending: pending.length > 0 ? pending : null };
    }
    return { ok: true, claimed };
  }

  /** 잡은 장들의 발송 중 표시를 푼다 — 하나가 실패해도 나머지는 푼다 */
  private async releaseAll(claimed: readonly { t: Target; at: Date }[]) {
    for (const c of claimed)
      await this.release(c.t, c.at).catch((e: unknown) =>
        this.logger.error(
          `payslip claim not released payslip=${c.t.payslipId} ${errorKind(e)}`,
        ),
      );
  }

  /** 한 장 보내기 — 받는 곳 확인 → 잡기 → 보내기. 설정 · 받는 곳이 없으면 쓰지 않고 실패. 그 밖은 클래스 주석의 순서. */
  private async deliver(
    adminAccountId: number,
    t: Target,
    storeName: string,
  ): Promise<Delivery> {
    const ready = await this.recipient(t);
    if (!ready.ok) return ready;
    const claimedAt = await this.claim(t);
    if (!claimedAt) return { ok: false, reason: 'CONFLICT' };
    return this.sendClaimed(
      adminAccountId,
      t,
      storeName,
      ready.account,
      claimedAt,
    );
  }

  /** 보낼 수 있는가 — 메일 · 앱 주소 설정과 받는 계정(보내기 직전에 다시 읽는다) */
  private async recipient(
    t: Target,
  ): Promise<
    | { ok: true; account: { accountId: number; email: string } }
    | { ok: false; reason: PayslipSendFailure }
  > {
    if (!this.mail) return { ok: false, reason: 'MAIL_NOT_CONFIGURED' };
    if (!this.appUrl) return { ok: false, reason: 'APP_URL_NOT_CONFIGURED' };
    // 받는 주소는 이 장을 보내기 직전에 다시 읽는다 — 일괄 발송은 대상을 처음에 한꺼번에 읽어, 그사이 직원이 이메일을 바꾸거나
    // 탈퇴하면 예전 주소로 금액이 담긴 PDF 가 갈 수 있다(첨부는 로그인 없이 열린다, PR #312 pr-agent)
    const account = t.staffMember.account
      ? await this.prisma.account.findUnique({
          where: { accountId: t.staffMember.account.accountId },
          select: { accountId: true, email: true, status: true },
        })
      : null;
    // 탈퇴한 계정은 이메일이 비어 있다(WHALEERP-770) — 보낼 곳이 없다
    if (!account?.email || account.status === 'WITHDRAWN')
      return { ok: false, reason: 'NO_EMAIL' };
    return {
      ok: true,
      account: { accountId: account.accountId, email: account.email },
    };
  }

  /**
   * 잡기 — 발송 중 표시(sendingStartedAt)를 채운다. updatedAt 만 바꾸면 잡은 뒤에 새로 읽은 요청(다시 누름 · 다른 관리자)이 같은 값으로
   * 다시 잡아 메일이 두 통 간다. 표시가 남은 명세서는 잡지 못한다 — 끝내지 못하고 끊긴 것은 SENDING_STALE_MS 뒤에 풀린다. 못 잡으면 null
   */
  private async claim(t: Target): Promise<Date | null> {
    const claimedAt = new Date();
    const { count } = await this.prisma.payslip.updateMany({
      where: {
        payslipId: t.payslipId,
        status: t.status,
        updatedAt: sameMillisecond(t.updatedAt.toISOString()),
        OR: [
          { sendingStartedAt: null },
          {
            sendingStartedAt: {
              lt: new Date(claimedAt.getTime() - SENDING_STALE_MS),
            },
          },
        ],
      },
      data: { updatedAt: claimedAt, sendingStartedAt: claimedAt },
    });
    return count === 0 ? null : claimedAt;
  }

  /** 잡은 장 보내기 — PDF 첨부 · 메일 · 발송 완료(실패면 표시를 풀고 발송 이력 실패) */
  private async sendClaimed(
    adminAccountId: number,
    t: Target,
    storeName: string,
    account: { accountId: number; email: string },
    claimedAt: Date,
  ): Promise<Delivery> {
    if (!this.mail || !this.appUrl) {
      await this.release(t, claimedAt);
      return { ok: false, reason: 'MAIL_NOT_CONFIGURED' };
    }
    const again = t.status === 'SENT' || t.payslipDispatches.length > 0;
    const at = `payslip=${t.payslipId}`;
    // 명세서 PDF 첨부(PAY-08). 만들지 못하면 첨부 없이 보내고 처리 이력 문구에 「명세서 PDF 첨부 실패」를 남긴다 — 발송을 막지
    // 않는다. 오류 원문(서버 경로 등이 들어갈 수 있다)은 관리자 화면에 보이는 처리 이력이 아니라 서버 로그에만 둔다
    let attachment: MailAttachment | null = null;
    let pdfFailed = false;
    try {
      attachment = await this.pdfAttachment(t.payslipId, storeName, claimedAt);
    } catch (e) {
      this.logger.error(
        `payslip PDF NOT ATTACHED ${at} ${errorKind(e)}: ${e instanceof Error ? e.message : String(e)}`,
      );
      pdfFailed = true;
    }
    try {
      await this.mail.send({
        templateCode: again ? 'EMAIL_PAYSLIP_RESENT' : 'EMAIL_PAYSLIP_SENT',
        to: account.email,
        variables: {
          직원이름: t.staffMember.name,
          근무지: storeName,
          // 문구의 달은 급여 기간 시작 달이다(NTF-20). 나눈 장은 장 이름(PAY-25)
          급여월: payMonthLabel(t),
          링크: new URL(
            `${STAFF_APP_PAYSLIP_PATH}${t.payslipId}`,
            this.appUrl,
          ).toString(),
        },
        sentBy: adminAccountId,
        ...(attachment ? { attachments: [attachment] } : {}),
      });
    } catch (e) {
      // SMTP 단계 실패와 보내기 전에 막힌 실패(템플릿 꺼짐 · 주소 형식 등 — 다시 눌러도 풀리지 않는다)를 로그에서 가른다
      if (isMailTransportError(e))
        this.logger.warn(`payslip mail FAILED(SMTP) ${at} ${errorKind(e)}`);
      else
        this.logger.error(
          `payslip mail NOT SENT(template · address) ${at} ${errorKind(e)}`,
        );
      // 잡을 때 바꾼 updatedAt 을 되돌리고 발송 중 표시를 비운다 — 그대로 두면 화면이 가진 값이 낡아 다시 보내기가 늘
      // 409 PAYSLIP_STALE 이 된다. 그사이 다른 요청이 고쳤으면(updatedAt 이 claimedAt 이 아니면) 표시만 비운다.
      await this.release(t, claimedAt).catch((releaseError: unknown) =>
        this.logger.error(
          `payslip claim not released ${at} ${errorKind(releaseError)}`,
        ),
      );
      await this.prisma.payslipDispatch
        .create({
          data: {
            payslipId: t.payslipId,
            channel: 'EMAIL',
            status: 'FAILED',
            sentBy: adminAccountId,
          },
        })
        .catch((logError: unknown) =>
          this.logger.error(
            `payslip dispatch FAILED row not written ${at} ${errorKind(logError)}`,
          ),
        );
      return { ok: false, reason: 'MAIL_FAILED' };
    }

    // 메일은 나갔다 — 여기서 실패해도 「보내지 않음」으로 돌리지 않고 남긴다(다시 누르면 두 번 간다)
    try {
      await this.prisma.$transaction(async (tx) => {
        // 잡은 그대로일 때만 옮긴다. 그사이 확정 취소 · 수정 · 다시 확정이 있었으면 updatedAt 이 바뀌어 0건 —
        // 보낸 메일과 다른 값이 직원 앱에 발송 완료로 보이지 않게 상태는 두고 이력만 남긴다.
        const { count: moved } = await tx.payslip.updateMany({
          where: {
            payslipId: t.payslipId,
            status: { in: ['CONFIRMED', 'SENT'] },
            updatedAt: claimedAt,
          },
          data: { status: 'SENT', sendingStartedAt: null },
        });
        if (moved === 0) {
          this.logger.warn(
            `payslip mail SENT but status not moved (changed while sending) ${at}`,
          );
          await tx.payslip.updateMany({
            where: { payslipId: t.payslipId, sendingStartedAt: claimedAt },
            data: { sendingStartedAt: null },
          });
        }
        await tx.payslipDispatch.create({
          data: {
            payslipId: t.payslipId,
            channel: 'EMAIL',
            status: 'SUCCEEDED',
            sentBy: adminAccountId,
          },
        });
        const changed = moved > 0 && t.status === 'CONFIRMED';
        await tx.payslipLog.create({
          data: {
            payslipId: t.payslipId,
            logType: 'SEND',
            fromStatus: changed ? 'CONFIRMED' : null,
            toStatus: changed ? 'SENT' : null,
            summary:
              `${again ? '재발송' : '발송'} · 이메일` +
              (pdfFailed ? ' · 명세서 PDF 첨부 실패' : ''),
            // 발송 시각은 잡은 시각 — 첨부 PDF 의 발송일과 직원 앱에서 내려받는 PDF 의 발송일(이 이력)이 같아야 한다.
            // 기록 시각으로 두면 메일이 한국 자정을 넘겨 끝날 때 하루가 어긋난다(PR #312 pr-agent)
            changedAt: claimedAt,
            changedBy: adminAccountId,
          },
        });
        // 직원 알림(#259) — 알림함 줄과 앱 푸시 발송 대기. 상태가 발송 완료로 옮겨졌을 때만이다(그사이 바뀐 명세서를 가리키지
        // 않게). 다시 보내도 처음 발송과 같은 문구다(NOTI-6). 퇴직한 직원도 받는다(NOTI-5)
        if (moved > 0)
          await noticeStaff(tx, this.logger, {
            templateCode: again ? 'PUSH_PAYSLIP_RESENT' : 'PUSH_PAYSLIP_SENT',
            accountId: account.accountId,
            relatedType: 'PAYSLIP',
            relatedId: t.payslipId,
            variables: {
              급여월: payMonthLabel(t),
              근무지: storeName,
            },
          });
      });
    } catch (e) {
      // 발송 중 표시는 비우지 않는다 — 메일이 간 명세서를 바로 다시 보내지 않게 SENDING_STALE_MS 동안 막아 둔다
      this.logger.error(
        `payslip mail SENT but records not written ${at} ${errorKind(e)}`,
      );
    }
    return { ok: true };
  }

  /**
   * 메일에 붙일 명세서 PDF — 직원 앱 내보내기(GET /me/payslips/:id/pdf)와 같은 생성기 · 같은 파일 이름. 잡은 뒤에 읽어 보내는 값과 같고,
   * 이 발송이 끝나면 직원 앱에서 내려받는 PDF 와 같게 발송 완료 · 발송일(잡은 시각)을 넣어 그린다.
   */
  private async pdfAttachment(
    payslipId: number,
    storeName: string,
    sentAt: Date,
  ): Promise<MailAttachment> {
    // 이 발송이 잡은 그대로의 행만 읽는다 — 잡은 뒤 확정 취소 · 수정이 있었으면 그 값을 「발송 완료」 PDF 로 메일에 붙이지
    // 않게(메일은 되돌릴 수 없다). 없으면 던져 첨부 없이 보내고 처리 이력에 「명세서 PDF 첨부 실패」가 남는다(PR #312 pr-agent)
    const row = await this.prisma.payslip.findFirstOrThrow({
      where: { payslipId, updatedAt: sentAt, sendingStartedAt: sentAt },
      select: DETAIL_SELECT,
    });
    const sent = {
      ...row,
      status: 'SENT' as const,
      payslipLogs: [
        { payslipLogId: 0, logType: 'SEND' as const, changedAt: sentAt },
        ...row.payslipLogs,
      ],
    };
    const items = row.payslipItems.map(({ payslipItemMaster, ...item }) => ({
      ...item,
      itemCode: payslipItemMaster.itemCode,
    }));
    const detail = {
      ...toSummary(sent, storeName),
      isWithholdingApplied: row.isWithholdingApplied,
      // 잡은 행의 값 — 가산을 끈 명세서면 지급 아래 안내 문장(PAY-05, WHALEERP-813)
      isPremiumApplied: row.isPremiumApplied,
      // 직원 앱 상세 · 내보내기와 같은 4대보험 줄(WHALEERP-756)
      ...(await payslipInsurance(this.prisma, row)),
      items,
      // 일자별 근무 내역(WHALEERP-794) — 발송 완료로 그리므로 직원 앱 PDF 와 같이 싣는다. 비고의 공휴일도 같다(WHALEERP-825)
      workBreakdown: workBreakdownOf(row, items, {
        hidden: false,
        holidays: (await publicHolidaysOf(this.prisma, [row]))(row),
      }),
    };
    const staffName = row.staffMember.name;
    return {
      filename: payslipPdfFileName(detail, staffName).name,
      content: await renderPayslipPdf(payslipPdfModel(detail, staffName)),
      contentType: 'application/pdf',
    };
  }

  /** 메일이 나가지 않았을 때 잡기를 푼다 — 잡은 그대로면 updatedAt 도 되돌리고, 그사이 바뀌었으면 발송 중 표시만 비운다. */
  private async release(t: Target, claimedAt: Date): Promise<void> {
    const { count } = await this.prisma.payslip.updateMany({
      where: { payslipId: t.payslipId, updatedAt: claimedAt },
      data: { updatedAt: t.updatedAt, sendingStartedAt: null },
    });
    if (count === 0)
      await this.prisma.payslip.updateMany({
        where: { payslipId: t.payslipId, sendingStartedAt: claimedAt },
        data: { sendingStartedAt: null },
      });
  }
}
