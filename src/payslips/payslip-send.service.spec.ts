import {
  BadGatewayException,
  ConflictException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { OPTIONAL_MAIL_SERVICE } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { PayslipListService } from './payslip-list.service';
import { PayslipSendService } from './payslip-send.service';
import { HQ_SHARING_CONSENTED } from '../admin-scope/hq-sharing';
import { MyPayslipsService } from './my-payslips.service';
import * as pdf from './payslip-pdf';
import { payslipInsurance, payslipInsuranceMany } from './payslip-insurance';
import { sendGroups, sendTogetherCount } from './payslip-split';

// 4대보험 가입 여부를 어느 계약에서 세는지는 payslip-insurance.spec 이 본다. 여기서는 기본으로 둘 다 가입(줄이 모두 보이는 예전
// 동작)이고, 미가입은 그 시험에서 바꾼다(WHALEERP-756)
jest.mock('./payslip-insurance', () => ({
  ...jest.requireActual<object>('./payslip-insurance'),
  payslipInsurance: jest.fn(),
  payslipInsuranceMany: jest.fn(),
}));
const BOTH_INSURED = {
  isHealthPensionInsured: true,
  isEmploymentInjuryInsured: true,
};
const insuranceOne = payslipInsurance as jest.Mock;
const insuranceMany = payslipInsuranceMany as jest.Mock;
// 같은 달 묶음(PAY-25) — 기본은 묶음이 없는(나누지 않은 달) 것처럼 빈 목록. 묶음 판정은 그 시험에서 바꾼다
// 같은 달 묶음 읽기(sendGroups — 성공한 이메일 발송만 읽는 조건)와 처음 보냄 · 덜 확정 판정은 payslip-split.spec 이 본다(PAY-25)
jest.mock('./payslip-split', () => ({
  ...jest.requireActual<object>('./payslip-split'),
  sendGroups: jest.fn(),
}));
const groups = sendGroups as jest.Mock;
beforeEach(() => {
  groups.mockReset().mockResolvedValue([]);
  insuranceOne.mockReset().mockResolvedValue(BOTH_INSURED);
  insuranceMany.mockReset().mockResolvedValue(() => BOTH_INSURED);
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const UPDATED = '2026-10-19T01:00:00.000Z';

const row = (over: object = {}) => ({
  payslipId: 40,
  status: 'CONFIRMED',
  updatedAt: new Date(UPDATED),
  storeId: 5,
  staffMemberId: 30,
  periodStartDate: d('2026-07-01'),
  periodEndDate: d('2026-07-31'),
  employmentType: 'PART_TIME',
  staffMember: {
    name: '유하람',
    account: {
      email: 'haram@example.com',
      status: 'JOINED',
      isHqSharingConsented: false,
    },
  },
  payslipDispatches: [],
  ...over,
});

/** 첨부 PDF 를 그릴 때 읽는 행(my-payslips DETAIL_SELECT 모양) */
const pdfRow = (over: object = {}) => ({
  payslipId: 40,
  storeId: 5,
  periodStartDate: d('2026-07-01'),
  periodEndDate: d('2026-07-31'),
  employmentType: 'PART_TIME',
  status: 'CONFIRMED',
  grossPayAmount: 1_000_000,
  totalDeductionAmount: 33_000,
  netPayAmount: 967_000,
  createdAt: d('2026-08-01'),
  payslipLogs: [],
  isWithholdingApplied: true,
  isPremiumApplied: true,
  staffMember: { name: '유하람' },
  payslipItems: [
    {
      payslipItemId: 1,
      itemCategory: 'EARNING',
      itemName: '기본급',
      isTaxFree: false,
      calculatedAmount: 1_000_000,
      adjustedAmount: null,
      isEntered: true,
      payslipItemMaster: { itemCode: 'BASE_PAY' },
    },
    {
      payslipItemId: 2,
      itemCategory: 'WITHHOLDING',
      itemName: '사업소득세(3%)',
      isTaxFree: false,
      calculatedAmount: 30_000,
      adjustedAmount: null,
      isEntered: true,
      payslipItemMaster: { itemCode: 'BUSINESS_INCOME_TAX' },
    },
  ],
  payslipWorkDays: [],
  payslipWorkWeeks: [],
  ...over,
});

describe('PayslipSendService', () => {
  let service: PayslipSendService;
  let scope: { getManageableStores: jest.Mock };
  let detail: { findOne: jest.Mock };
  let mail: { send: jest.Mock } | null;
  let appUrl: string | undefined;
  let prisma: {
    $transaction: jest.Mock;
    payslip: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      findFirstOrThrow: jest.Mock;
      updateMany: jest.Mock;
    };
    payslipDispatch: { create: jest.Mock };
    payslipLog: { create: jest.Mock };
    store: { findMany: jest.Mock };
    account: { findUnique: jest.Mock };
  };

  const build = async () => {
    const module = await Test.createTestingModule({
      providers: [
        PayslipSendService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: scope },
        { provide: PayslipListService, useValue: detail },
        { provide: OPTIONAL_MAIL_SERVICE, useValue: mail },
        { provide: ConfigService, useValue: { get: () => appUrl } },
      ],
    }).compile();
    service = module.get(PayslipSendService);
  };

  beforeEach(async () => {
    scope = {
      getManageableStores: jest.fn().mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeTypeCode: 'DIRECT' },
          { storeId: 6, storeTypeCode: 'FRANCHISE' },
        ],
      }),
    };
    detail = { findOne: jest.fn().mockResolvedValue({ payslipId: 40 }) };
    mail = { send: jest.fn().mockResolvedValue({ messageId: 'm1' }) };
    appUrl = 'https://staff.example.com/ignored-path';
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      payslip: {
        findFirst: jest.fn().mockResolvedValue(row()),
        findMany: jest.fn().mockResolvedValue([row()]),
        findFirstOrThrow: jest.fn().mockResolvedValue(pdfRow()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      payslipDispatch: { create: jest.fn().mockResolvedValue({}) },
      payslipLog: { create: jest.fn().mockResolvedValue({}) },
      // 보내기 직전에 다시 읽는 계정 — 기본은 읽어 둔 것과 같다
      account: {
        findUnique: jest.fn().mockResolvedValue({
          accountId: 1,
          email: 'haram@example.com',
          status: 'JOINED',
        }),
      },
      store: {
        findMany: jest.fn().mockResolvedValue([
          { storeId: 5, name: '모리커피 연남점' },
          { storeId: 6, name: '모리커피 청담점' },
        ]),
      },
    };
    await build();
  });

  type Args = { where: Record<string, unknown>; data: Record<string, unknown> };
  const call = (mock: jest.Mock, i = 0) =>
    (mock.mock.calls as unknown[][])[i][0] as Args;
  // 가드가 정한 대상 BP — 보낸 · 바꾼 뒤 상세도 이 BP 로 다시 읽는다(WHALEERP-637)
  const bp = { bpCodeId: 2, isPlatformCaller: false };
  const send = () => service.send(9, 40, { updatedAt: UPDATED }, bp);

  describe('send (발송)', () => {
    it('관리 범위 밖 · 가려지는 명세서는 404', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(send()).rejects.toBeInstanceOf(NotFoundException);
      prisma.payslip.findFirst.mockResolvedValue(row({ storeId: 6 }));
      await expect(send()).rejects.toBeInstanceOf(NotFoundException);
      expect(mail!.send).not.toHaveBeenCalled();
    });

    it('확정이 아니면 409 PAYSLIP_STATUS_CONFLICT, 읽은 뒤 바뀌었으면 409 PAYSLIP_STALE — 보내지 않는다', async () => {
      prisma.payslip.findFirst.mockResolvedValue(row({ status: 'SENT' }));
      await expect(send()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STATUS_CONFLICT' },
      });
      prisma.payslip.findFirst.mockResolvedValue(
        row({ updatedAt: new Date('2026-10-19T02:00:00.000Z') }),
      );
      await expect(send()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STALE' },
      });
      expect(mail!.send).not.toHaveBeenCalled();
    });

    it('메일 설정 · 직원 앱 주소가 없으면 503, 쓰지 않는다', async () => {
      mail = null;
      await build();
      await expect(send()).rejects.toBeInstanceOf(ServiceUnavailableException);
      mail = { send: jest.fn() };
      appUrl = undefined;
      await build();
      await expect(send()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('직원 앱 계정이 없거나 탈퇴했으면 422 NO_EMAIL', async () => {
      for (const account of [null, { email: 'a@b.c', status: 'WITHDRAWN' }]) {
        prisma.payslip.findFirst.mockResolvedValue(
          row({ staffMember: { ...row().staffMember, account } }),
        );
        prisma.account.findUnique.mockResolvedValue(account);
        await expect(send()).rejects.toMatchObject({
          response: { code: 'NO_EMAIL' },
        });
      }
      expect(mail!.send).not.toHaveBeenCalled();
    });

    it('받는 주소는 보내기 직전에 다시 읽는다 — 그사이 이메일을 바꿨으면 새 주소로, 탈퇴했으면 보내지 않는다(PR #312)', async () => {
      prisma.account.findUnique.mockResolvedValueOnce({
        accountId: 1,
        email: 'new@example.com',
        status: 'JOINED',
      });
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect((mail!.send.mock.calls[0] as [{ to: string }])[0].to).toBe(
        'new@example.com',
      );
      mail!.send.mockClear();
      prisma.payslip.updateMany.mockClear();
      prisma.account.findUnique.mockResolvedValueOnce({
        accountId: 1,
        email: 'haram@example.com',
        status: 'WITHDRAWN',
      });
      await expect(send()).rejects.toMatchObject({
        response: { code: 'NO_EMAIL' },
      });
      expect(mail!.send).not.toHaveBeenCalled();
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('읽은 상태 · updatedAt 으로 먼저 잡고 메일을 보낸 뒤, 발송 완료 · 발송 이력(성공) · 처리 이력(발송)', async () => {
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
      const claim = call(prisma.payslip.updateMany, 0);
      const claimedAt = claim.data.updatedAt as Date;
      expect(claimedAt).toBeInstanceOf(Date);
      // 발송 중 표시가 비었거나 5분 넘게 묵은 것만 잡고, 잡으면서 채운다 — 잡은 뒤에 새로 읽은 요청이 다시 잡지 못하게
      expect(claim.where).toEqual({
        payslipId: 40,
        status: 'CONFIRMED',
        updatedAt: {
          gte: new Date(UPDATED),
          lt: new Date(new Date(UPDATED).getTime() + 1),
        },
        OR: [
          { sendingStartedAt: null },
          {
            sendingStartedAt: {
              lt: new Date(claimedAt.getTime() - 5 * 60_000),
            },
          },
        ],
      });
      expect(claim.data.sendingStartedAt).toBe(claimedAt);
      expect(mail!.send).toHaveBeenCalledWith({
        templateCode: 'EMAIL_PAYSLIP_SENT',
        to: 'haram@example.com',
        variables: {
          직원이름: '유하람',
          근무지: '모리커피 연남점',
          급여월: '7월',
          링크: 'https://staff.example.com/pay/40',
        },
        sentBy: 9,
        attachments: [
          {
            filename: '급여명세서_2026-07_유하람.pdf',
            content: expect.any(Buffer) as Buffer,
            contentType: 'application/pdf',
          },
        ],
      });
      // 잡을 때 쓴 updatedAt 그대로일 때만 옮긴다 — 그사이 다시 확정된 명세서를 발송 완료로 만들지 않게
      expect(call(prisma.payslip.updateMany, 1)).toEqual({
        where: {
          payslipId: 40,
          status: { in: ['CONFIRMED', 'SENT'] },
          updatedAt: call(prisma.payslip.updateMany, 0).data.updatedAt,
        },
        data: { status: 'SENT', sendingStartedAt: null },
      });
      expect(call(prisma.payslipDispatch.create)).toEqual({
        data: {
          payslipId: 40,
          channel: 'EMAIL',
          status: 'SUCCEEDED',
          sentBy: 9,
        },
      });
      expect(call(prisma.payslipLog.create)).toEqual({
        data: {
          payslipId: 40,
          logType: 'SEND',
          fromStatus: 'CONFIRMED',
          toStatus: 'SENT',
          summary: '발송 · 이메일',
          // 발송 시각은 잡은 시각(첨부 PDF 의 발송일과 같다)
          changedAt: call(prisma.payslip.updateMany, 0).data.updatedAt,
          changedBy: 9,
        },
      });
    });

    it('첨부 PDF 의 4대보험 줄도 직원 앱과 같이 가입 여부대로 — 그 명세서의 직원 레코드 · 급여 기간으로 센다(WHALEERP-756)', async () => {
      insuranceOne.mockResolvedValue({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: true,
      });
      const model = jest.spyOn(pdf, 'payslipPdfModel');
      await send();
      expect(model.mock.calls[0][0]).toMatchObject({
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: true,
      });
      expect(insuranceOne).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ payslipId: 40 }),
      );
      model.mockRestore();
    });

    it('가산을 끈 명세서면 첨부 PDF 칸에 isPremiumApplied false 를 넘긴다 — 잡은 행의 값(PAY-05, WHALEERP-813)', async () => {
      prisma.payslip.findFirstOrThrow.mockResolvedValue(
        pdfRow({ isPremiumApplied: false }),
      );
      const model = jest.spyOn(pdf, 'payslipPdfModel');
      await send();
      expect(model.mock.calls[0][0]).toMatchObject({ isPremiumApplied: false });
      expect(
        (model.mock.results[0].value as pdf.PayslipPdfModel).earningsNote,
      ).toBe(pdf.PREMIUM_OFF_NOTE);
      model.mockRestore();
    });

    it('주 줄 있는 파트타이머 명세서면 첨부 PDF 에 넘긴 칸에 일자별 근무 내역 줄이 담긴다(WHALEERP-794)', async () => {
      prisma.payslip.findFirstOrThrow.mockResolvedValue(
        pdfRow({
          // 7/6(월) 5시간 한 줄
          payslipWorkDays: [
            {
              workDate: new Date('2026-07-06T00:00:00.000Z'),
              workedMinutes: 300,
              overtimeMinutes: 0,
              hourlyWage: 10_030,
              baseAmount: 50_150,
              overtimeAmount: 0,
              amount: 50_150,
            },
          ],
          payslipWorkWeeks: [
            {
              weekStartDate: new Date('2026-07-06T00:00:00.000Z'),
              workedMinutes: 300,
              priorMonthOvertimeMinutes: 0,
              priorMonthOvertimeHourlyWage: null,
              priorMonthOvertimeAmount: 0,
              weeklyHolidayStatus: 'UNDER_15_HOURS',
              priorMonthWorkedMinutes: 0,
              weeklyHolidayBaseMinutes: 0,
              weeklyHolidayHourlyWage: null,
              weeklyHolidayAmount: 0,
            },
          ],
        }),
      );
      const render = jest.spyOn(pdf, 'renderPayslipPdf');
      await send();
      expect(
        render.mock.calls[0][0].workBreakdown!.rows.map((r) => [
          r.label,
          r.amount,
        ]),
      ).toEqual([
        ['7/6 – 7/12', ''],
        ['7/6 (월)', '50,150원'],
        ['주간 소계', '50,150원'],
        ['주휴 수당', '0원'],
        ['주간 소계(주휴 포함)', '50,150원'],
        ['급여 소계', '50,150원'],
      ]);
      render.mockRestore();
    });

    it('첨부 PDF 는 이 발송이 끝난 뒤 직원 앱 내보내기(GET /me/payslips/:id/pdf)가 주는 것과 같은 칸이다', async () => {
      const model = jest.spyOn(pdf, 'payslipPdfModel');
      await send();
      const attached = (
        mail!.send.mock.calls[0] as [{ attachments: { content: Buffer }[] }]
      )[0].attachments[0];
      expect(attached.content.subarray(0, 5).toString()).toBe('%PDF-');
      // 보낸 뒤의 행(발송 완료 · 잡은 시각의 SEND 이력)을 직원 앱 쪽 document 로 읽어 같은 칸이 나오는지 본다
      const claimedAt = call(prisma.payslip.updateMany, 0).data
        .updatedAt as Date;
      // 잡은 그대로의 행만 읽는다 — 그사이 확정 취소 · 수정된 값을 붙이지 않게
      expect(call(prisma.payslip.findFirstOrThrow)).toMatchObject({
        where: {
          payslipId: 40,
          updatedAt: claimedAt,
          sendingStartedAt: claimedAt,
        },
      });
      // 처리 이력의 발송 시각도 잡은 시각이라 첨부 PDF 와 앱 PDF 의 발송일이 같다
      expect(call(prisma.payslipLog.create).data).toMatchObject({
        changedAt: claimedAt,
      });
      const app = new MyPayslipsService({
        payslip: {
          findFirst: jest.fn().mockResolvedValue(
            pdfRow({
              status: 'SENT',
              payslipLogs: [
                { payslipLogId: 7, logType: 'SEND', changedAt: claimedAt },
              ],
            }),
          ),
        },
        store: prisma.store,
      } as unknown as PrismaService);
      const found = await app.document(1, 40, new Date('2026-08-10'));
      expect(model.mock.results[0].value).toEqual(
        pdf.payslipPdfModel(found!.detail, found!.staffName),
      );
      expect(model.mock.results[0].value).toMatchObject({
        net: '967,000원',
        info: expect.arrayContaining([['직원', '유하람']]) as unknown,
      });
      model.mockRestore();
    });

    it('PDF 를 만들지 못하면 첨부 없이 보내고 처리 이력 문구에 실패 사유를 남긴다 — 발송은 그대로 성공', async () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      // 금액이 없는 행은 생성기가 거절한다(검토 중 명세서를 0원으로 그리지 않게)
      prisma.payslip.findFirstOrThrow.mockResolvedValue(
        pdfRow({ netPayAmount: null }),
      );
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect(mail!.send).toHaveBeenCalledTimes(1);
      expect((mail!.send.mock.calls as unknown[][])[0][0]).not.toHaveProperty(
        'attachments',
      );
      expect(call(prisma.payslipDispatch.create).data).toMatchObject({
        status: 'SUCCEEDED',
      });
      expect(call(prisma.payslipLog.create).data).toMatchObject({
        toStatus: 'SENT',
        summary: '발송 · 이메일 · 명세서 PDF 첨부 실패',
      });
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('payslip PDF NOT ATTACHED payslip=40'),
      );

      // 읽기 자체가 실패해도 같다
      mail!.send.mockClear();
      prisma.payslip.findFirstOrThrow.mockRejectedValue(new Error('db down'));
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect((mail!.send.mock.calls as unknown[][])[0][0]).not.toHaveProperty(
        'attachments',
      );
      expect(call(prisma.payslipLog.create, 1).data.summary).toBe(
        '발송 · 이메일 · 명세서 PDF 첨부 실패',
      );
      error.mockRestore();
    });

    it('전에 보낸 적이 있으면(확정 취소 뒤 다시 확정) 재발송 템플릿 · 「재발송」', async () => {
      prisma.payslip.findFirst.mockResolvedValue(
        row({ payslipDispatches: [{ payslipDispatchId: 1 }] }),
      );
      await send();
      expect(mail!.send).toHaveBeenCalledWith(
        expect.objectContaining({ templateCode: 'EMAIL_PAYSLIP_RESENT' }),
      );
      expect(call(prisma.payslipLog.create).data.summary).toBe(
        '재발송 · 이메일',
      );
    });

    it('그사이 다른 요청이 잡았으면 보내지 않고 409', async () => {
      prisma.payslip.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(send()).rejects.toBeInstanceOf(ConflictException);
      expect(mail!.send).not.toHaveBeenCalled();
    });

    it('메일이 실패하면 발송 이력(실패)만 남기고 확정 그대로 — 502 SEND_FAILED', async () => {
      mail!.send.mockRejectedValue(new Error('smtp'));
      await expect(send()).rejects.toBeInstanceOf(BadGatewayException);
      expect(call(prisma.payslipDispatch.create)).toEqual({
        data: { payslipId: 40, channel: 'EMAIL', status: 'FAILED', sentBy: 9 },
      });
      expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(2);
      expect(prisma.payslipLog.create).not.toHaveBeenCalled();
    });

    it('메일이 실패하면 잡을 때 바꾼 updatedAt 을 되돌린다 — 같은 화면에서 다시 보내도 409 가 아니다', async () => {
      mail!.send.mockRejectedValue(new Error('smtp'));
      await expect(send()).rejects.toBeInstanceOf(BadGatewayException);
      const claimedAt = call(prisma.payslip.updateMany, 0).data.updatedAt;
      expect(call(prisma.payslip.updateMany, 1)).toEqual({
        where: { payslipId: 40, updatedAt: claimedAt },
        data: { updatedAt: new Date(UPDATED), sendingStartedAt: null },
      });
    });

    it('메일이 나간 뒤 기록이 실패해도 「보내지 않음」으로 돌리지 않는다 — 다시 누르면 두 번 간다', async () => {
      prisma.$transaction.mockRejectedValueOnce(new Error('db'));
      await expect(send()).resolves.toBeDefined();
      expect(mail!.send).toHaveBeenCalledTimes(1);
      expect(prisma.payslipDispatch.create).not.toHaveBeenCalled();
    });

    it('메일이 실패했는데 그사이 명세서가 바뀌었으면 updatedAt 은 두고 발송 중 표시만 비운다', async () => {
      mail!.send.mockRejectedValue(new Error('smtp'));
      prisma.payslip.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      await expect(send()).rejects.toBeInstanceOf(BadGatewayException);
      const claimedAt = call(prisma.payslip.updateMany, 0).data.updatedAt;
      expect(call(prisma.payslip.updateMany, 2)).toEqual({
        where: { payslipId: 40, sendingStartedAt: claimedAt },
        data: { sendingStartedAt: null },
      });
    });

    it('보낸 뒤 그사이 확정이 취소됐거나 취소 뒤 다시 확정됐으면(updatedAt 이 바뀜) 상태는 두고 이력만 남긴다', async () => {
      prisma.payslip.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      await send();
      expect(call(prisma.payslipLog.create).data).toMatchObject({
        fromStatus: null,
        toStatus: null,
      });
      // 메일은 갔는데 앱에는 발송 완료가 아닌 경우를 로그로 찾을 수 있게
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('status not moved'),
      );
      warn.mockRestore();
      // 상태는 두어도 발송 중 표시는 비운다 — 남으면 5분 동안 아무도 보내지 못한다
      expect(call(prisma.payslip.updateMany, 2)).toEqual({
        where: {
          payslipId: 40,
          sendingStartedAt: call(prisma.payslip.updateMany, 0).data.updatedAt,
        },
        data: { sendingStartedAt: null },
      });
    });
  });

  describe('고용 형태가 바뀌어 나눈 달의 묶음 발송(PAY-25, WHALEERP-821)', () => {
    // 이 장(40, 정직원 12/7 ~ 12/31)과 같은 달 파트타이머 장(39, 12/1 ~ 12/6)
    const split = {
      periodStartDate: d('2026-12-07'),
      periodEndDate: d('2026-12-31'),
      employmentType: 'FULL_TIME',
    };
    const sheet = (over: object) => ({
      payslipId: 40,
      staffMemberId: 30,
      status: 'CONFIRMED',
      ...split,
      payslipDispatches: [],
      ...over,
    });
    const sibling = (over: object = {}) =>
      sheet({
        payslipId: 39,
        periodStartDate: d('2026-12-01'),
        periodEndDate: d('2026-12-06'),
        employmentType: 'PART_TIME',
        ...over,
      });
    beforeEach(() => prisma.payslip.findFirst.mockResolvedValue(row(split)));

    it('처음 보내는데 같은 달 다른 장이 확정 전이면 422 SPLIT_SIBLING_NOT_CONFIRMED · payslipIds — 보내지 않는다', async () => {
      groups.mockResolvedValue([sibling({ status: 'REVIEWING' }), sheet({})]);
      await expect(send()).rejects.toMatchObject({
        response: {
          code: 'SPLIT_SIBLING_NOT_CONFIRMED',
          message:
            '같은 달 파트타이머 명세서(12/1 ~ 12/6)를 먼저 확정해 주세요.',
          payslipIds: [39],
        },
      });
      expect(groups).toHaveBeenCalledWith(prisma, [30], '2026-12');
      expect(mail!.send).not.toHaveBeenCalled();
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('처음 보낼 때 모두 확정이면 확정인 장을 모두 함께 보낸다 — 급여월은 장 이름, 응답은 이 장', async () => {
      groups.mockResolvedValue([sibling(), sheet({})]);
      // 상세 sendTogetherCount(PAY-25, 결정 기록 18)는 같은 데이터로 2 — 메일 두 통과 같다
      expect(sendTogetherCount([sibling(), sheet({})] as never, 40)).toBe(2);
      prisma.payslip.findMany.mockResolvedValue([
        row({
          payslipId: 39,
          periodStartDate: d('2026-12-01'),
          periodEndDate: d('2026-12-06'),
          employmentType: 'PART_TIME',
        }),
      ]);
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect(call(prisma.payslip.findMany).where).toEqual({
        payslipId: { in: [39] },
        status: 'CONFIRMED',
      });
      const months = (
        mail!.send.mock.calls as [{ variables: { 급여월: string } }][]
      ).map(([m]) => m.variables.급여월);
      expect(months).toEqual([
        '12월 · 정직원(12/7 ~ 12/31)',
        '12월 · 파트타이머(12/1 ~ 12/6)',
      ]);
      expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
    });

    it('이 장 메일이 실패하면 함께 보내는 장은 보내지 않는다 — 502 SEND_FAILED, 메일은 이 장 한 번(리뷰)', async () => {
      groups.mockResolvedValue([sibling(), sheet({})]);
      prisma.payslip.findMany.mockResolvedValue([
        row({
          payslipId: 39,
          periodStartDate: d('2026-12-01'),
          periodEndDate: d('2026-12-06'),
          employmentType: 'PART_TIME',
        }),
      ]);
      mail!.send.mockRejectedValue(new Error('smtp'));
      await expect(send()).rejects.toMatchObject({
        response: { code: 'SEND_FAILED' },
      });
      expect(mail!.send).toHaveBeenCalledTimes(1);
      expect(
        (mail!.send.mock.calls as [{ variables: { 급여월: string } }][])[0][0]
          .variables.급여월,
      ).toBe('12월 · 정직원(12/7 ~ 12/31)');
      // 함께 잡은 장(39)은 메일 없이 표시를 푼다(바로 확정 취소할 수 있게, 결정 기록 11)
      const of39 = (
        prisma.payslip.updateMany.mock.calls as [
          {
            where: { payslipId: number };
            data: { sendingStartedAt?: Date | null };
          },
        ][]
      )
        .filter(([a]) => a.where.payslipId === 39)
        .map(([a]) => a.data.sendingStartedAt);
      expect(of39).toEqual([expect.any(Date), null]);
    });

    describe('처음 보냄은 첫 메일 전에 함께 보낼 장을 모두 잡는다(결정 기록 11)', () => {
      const partRow = () =>
        row({
          payslipId: 39,
          periodStartDate: d('2026-12-01'),
          periodEndDate: d('2026-12-06'),
          employmentType: 'PART_TIME',
        });
      const calls = () =>
        (
          prisma.payslip.updateMany.mock.calls as [
            {
              where: { payslipId: number };
              data: { sendingStartedAt?: Date | null };
            },
          ][]
        ).map(([a]) => [a.where.payslipId, a.data.sendingStartedAt]);
      beforeEach(() => {
        groups.mockResolvedValue([sibling(), sheet({})]);
        prisma.payslip.findMany.mockResolvedValue([partRow()]);
      });

      it('잡기 실패(그사이 확정 취소 · 수정) — 메일 0통 · 409 PAYSLIP_STALE · 먼저 잡은 장 표시를 푼다, id 오름차순으로 잡는다', async () => {
        prisma.payslip.updateMany
          .mockResolvedValueOnce({ count: 1 }) // 39
          .mockResolvedValueOnce({ count: 0 }); // 40 — 못 잡음
        await expect(send()).rejects.toMatchObject({
          response: { code: 'PAYSLIP_STALE' },
        });
        expect(mail!.send).not.toHaveBeenCalled();
        expect(calls()).toEqual([
          [39, expect.any(Date)],
          [40, expect.any(Date)],
          [39, null],
        ]);
      });

      it('잡은 뒤 다시 읽은 묶음에 확정 안 된 장이 생겼으면 모두 풀고 422 SPLIT_SIBLING_NOT_CONFIRMED · 메일 0통', async () => {
        groups
          .mockResolvedValueOnce([sibling(), sheet({})])
          .mockResolvedValueOnce([sibling({ status: 'REVIEWING' }), sheet({})]);
        await expect(send()).rejects.toMatchObject({
          response: { code: 'SPLIT_SIBLING_NOT_CONFIRMED', payslipIds: [39] },
        });
        expect(mail!.send).not.toHaveBeenCalled();
        expect(calls().filter(([, at]) => at === null)).toEqual([
          [39, null],
          [40, null],
        ]);
      });

      it('일괄 발송 — 못 잡은 묶음은 장마다 failed CONFLICT · 메일 0통', async () => {
        prisma.payslip.findMany.mockResolvedValue([
          partRow(),
          row({ ...split, payslipId: 40 }),
        ]);
        prisma.payslip.updateMany
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 });
        const result = await service.sendMany(9, { month: '2026-12' });
        expect(result).toEqual({
          sent: [],
          failed: [39, 40].map((payslipId): unknown =>
            expect.objectContaining({ payslipId, reason: 'CONFLICT' }),
          ),
        });
        expect(mail!.send).not.toHaveBeenCalled();
      });

      it('일괄 발송 — 잡았으면 장마다 보낸다', async () => {
        prisma.payslip.findMany.mockResolvedValue([
          partRow(),
          row({ ...split, payslipId: 40 }),
        ]);
        const result = await service.sendMany(9, { month: '2026-12' });
        expect(result!.sent.map((x) => x.payslipId)).toEqual([39, 40]);
        expect(mail!.send).toHaveBeenCalledTimes(2);
      });

      describe('함께 보낼 확정 장이 대상에서 빠졌어도 대상 장만 바로 보내지 않고 잡기 · 다시 보기를 거친다(2026-12-15)', () => {
        beforeEach(() => prisma.payslip.findMany.mockResolvedValue([]));

        it('다시 읽은 묶음에 확정 안 된 장이 있으면 대상 장을 풀고 422 SPLIT_SIBLING_NOT_CONFIRMED · 메일 0통', async () => {
          groups
            .mockResolvedValueOnce([sibling(), sheet({})])
            .mockResolvedValueOnce([
              sibling({ status: 'REVIEWING' }),
              sheet({}),
            ]);
          await expect(send()).rejects.toMatchObject({
            response: {
              code: 'SPLIT_SIBLING_NOT_CONFIRMED',
              payslipIds: [39],
            },
          });
          expect(mail!.send).not.toHaveBeenCalled();
          expect(calls()).toEqual([
            [40, expect.any(Date)],
            [40, null],
          ]);
        });

        it('다시 읽은 묶음의 확정 장이 잡은 장과 다르면 대상 장을 풀고 409 PAYSLIP_STALE · 메일 0통', async () => {
          // together 를 읽을 때는 39 가 확정에서 빠졌다가(findMany 빈 목록) claimGroup 다시 읽기에서 다시 CONFIRMED — 확정 취소 뒤 곧바로 재확정
          groups
            .mockResolvedValueOnce([sibling(), sheet({})])
            .mockResolvedValueOnce([sibling(), sheet({})]);
          await expect(send()).rejects.toMatchObject({
            response: { code: 'PAYSLIP_STALE' },
          });
          expect(mail!.send).not.toHaveBeenCalled();
          expect(calls()).toEqual([
            [40, expect.any(Date)],
            [40, null],
          ]);
        });

        it('다시 읽은 묶음에서 빠진 장이 그사이 발송 완료면 대상 장만 보낸다 — 응답은 이 장 · 메일 1통', async () => {
          groups
            .mockResolvedValueOnce([sibling(), sheet({})])
            .mockResolvedValueOnce([
              sibling({ status: 'SENT', payslipDispatches: [{}] }),
              sheet({}),
            ]);
          await expect(send()).resolves.toEqual({ payslipId: 40 });
          expect(mail!.send).toHaveBeenCalledTimes(1);
          expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
        });

        it('잡은 뒤 묶음 다시 읽기가 예외면 잡은 장을 풀고 예외를 그대로 던진다 · 메일 0통', async () => {
          const boom = new Error('db');
          groups
            .mockResolvedValueOnce([sibling(), sheet({})])
            .mockRejectedValueOnce(boom);
          await expect(send()).rejects.toBe(boom);
          expect(mail!.send).not.toHaveBeenCalled();
          expect(calls()).toEqual([
            [40, expect.any(Date)],
            [40, null],
          ]);
        });

        it('일괄 발송 — 처음 읽은 대상에 함께 보낼 확정 장이 없어도 묶음을 잡아 보고, 다르면 failed CONFLICT · 메일 0통', async () => {
          prisma.payslip.findMany.mockResolvedValue([
            row({ ...split, payslipId: 40 }),
          ]);
          const result = await service.sendMany(9, { month: '2026-12' });
          expect(result).toEqual({
            sent: [],
            failed: [
              expect.objectContaining({ payslipId: 40, reason: 'CONFLICT' }),
            ],
          });
          expect(mail!.send).not.toHaveBeenCalled();
          expect(calls()).toEqual([
            [40, expect.any(Date)],
            [40, null],
          ]);
        });
      });

      it('일괄 발송 — 처음 읽은 대상의 두 장 중 하나가 묶음을 읽을 때 발송 완료면 따로 보낸다: 확정 장은 sent, 그 장은 잡기가 상태 조건으로 막혀 failed CONFLICT · 메일 1통', async () => {
        groups.mockResolvedValue([
          sibling(),
          sheet({ status: 'SENT', payslipDispatches: [{}] }),
        ]);
        prisma.payslip.findMany.mockResolvedValue([
          partRow(),
          row({ ...split, payslipId: 40 }),
        ]);
        // 40 은 그사이 발송 완료 — 확정(CONFIRMED)을 조건으로 잡으면 0건
        prisma.payslip.updateMany.mockImplementation(
          ({ where }: { where: { payslipId: number; status?: string } }) =>
            Promise.resolve({
              count:
                where.payslipId === 40 && where.status === 'CONFIRMED' ? 0 : 1,
            }),
        );
        const result = await service.sendMany(9, { month: '2026-12' });
        expect(result).toEqual({
          sent: [expect.objectContaining({ payslipId: 39 })],
          failed: [
            expect.objectContaining({ payslipId: 40, reason: 'CONFLICT' }),
          ],
        });
        expect(mail!.send).toHaveBeenCalledTimes(1);
        expect(
          (prisma.payslip.updateMany.mock.calls as [Args][])
            .map(([a]) => a.where)
            .filter((w) => w.payslipId === 40),
        ).toEqual([expect.objectContaining({ status: 'CONFIRMED' })]);
      });
    });

    describe('함께 보내는 장이 실패하면(리뷰)', () => {
      const partSheet = () =>
        row({
          payslipId: 39,
          periodStartDate: d('2026-12-01'),
          periodEndDate: d('2026-12-06'),
          employmentType: 'PART_TIME',
        });
      const dispatches = () =>
        (
          prisma.payslipDispatch.create.mock.calls as [
            { data: { payslipId: number; status: string } },
          ][]
        ).map(([a]) => [a.data.payslipId, a.data.status]);
      const statusMoves = () =>
        (
          prisma.payslip.updateMany.mock.calls as [
            { where: { payslipId: number }; data: { status?: string } },
          ][]
        )
          .filter(([a]) => a.data.status === 'SENT')
          .map(([a]) => a.where.payslipId);
      beforeEach(() => {
        groups.mockResolvedValue([sibling(), sheet({})]);
        prisma.payslip.findMany.mockResolvedValue([partSheet()]);
      });

      it('메일 실패 — 대상 장은 발송 완료 · 응답은 대상 장, 함께 보낸 장은 확정 그대로 · 발송 이력 실패 · 경고 로그', async () => {
        const warn = jest
          .spyOn(Logger.prototype, 'warn')
          .mockImplementation(() => undefined);
        jest
          .spyOn(Logger.prototype, 'error')
          .mockImplementation(() => undefined);
        mail!.send
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error('smtp'));
        await expect(send()).resolves.toEqual({ payslipId: 40 });
        expect(statusMoves()).toEqual([40]);
        expect(dispatches()).toEqual([
          [40, 'SUCCEEDED'],
          [39, 'FAILED'],
        ]);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('payslip sibling NOT SENT payslip=39'),
        );
      });

      it('예외(읽기 실패 등)여도 500 이 아니다 — 대상 장 결과로 답하고 함께 보낸 장은 발송 이력 실패 · 오류 로그', async () => {
        const error = jest
          .spyOn(Logger.prototype, 'error')
          .mockImplementation(() => undefined);
        // 함께 보내는 장(두 번째 보내기)에서 예상 못 한 예외
        type Inner = { sendClaimed: (...a: unknown[]) => Promise<unknown> };
        const inner = service as unknown as Inner;
        const original = inner.sendClaimed;
        const real = (...a: unknown[]): Promise<unknown> =>
          Reflect.apply(original, service, a);
        jest
          .spyOn(inner, 'sendClaimed')
          .mockImplementationOnce(real)
          .mockRejectedValueOnce(new Error('db down'));
        await expect(send()).resolves.toEqual({ payslipId: 40 });
        expect(dispatches()).toEqual([
          [40, 'SUCCEEDED'],
          [39, 'FAILED'],
        ]);
        expect(error).toHaveBeenCalledWith(
          expect.stringContaining('payslip sibling NOT SENT payslip=39'),
        );
      });

      it('다시 그 장(39)을 보내면 그 장만 — 대상 장은 이미 발송 완료라 함께 보내지 않는다', async () => {
        prisma.payslip.findFirst.mockResolvedValue(partSheet());
        groups.mockResolvedValue([
          sibling(),
          sheet({
            status: 'SENT',
            payslipDispatches: [{ payslipDispatchId: 1 }],
          }),
        ]);
        await expect(
          service.send(9, 39, { updatedAt: UPDATED }, bp),
        ).resolves.toEqual({ payslipId: 40 });
        expect(prisma.payslip.findMany).not.toHaveBeenCalled();
        expect(mail!.send).toHaveBeenCalledTimes(1);
        expect(dispatches()).toEqual([[39, 'SUCCEEDED']]);
      });
    });

    it('모든 장을 한 번 이상 보냈으면(확정 취소 뒤 다시 확정) 이 장만 보낸다 — 다른 장 상태는 보지 않는다', async () => {
      const sentOnce = { payslipDispatches: [{ payslipDispatchId: 1 }] };
      const group = [
        sibling({ status: 'REVIEWING', ...sentOnce }),
        sheet(sentOnce),
      ];
      groups.mockResolvedValue(group);
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
      expect(mail!.send).toHaveBeenCalledTimes(1);
      // 상세 sendTogetherCount(PAY-25, 결정 기록 18)도 같은 데이터로 이 장 1 — 메일 한 통과 같다
      expect(sendTogetherCount(group as never, 40)).toBe(1);
    });

    it('보낸 두 장을 확정 취소 → 다시 확정하면 [발송]은 이 장만 — 상세 sendTogetherCount 도 같은 데이터로 1(결정 기록 18, 재영님 시나리오)', async () => {
      const sentOnce = { payslipDispatches: [{ payslipDispatchId: 1 }] };
      const group = [sibling(sentOnce), sheet(sentOnce)];
      groups.mockResolvedValue(group);
      await expect(send()).resolves.toEqual({ payslipId: 40 });
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
      expect(mail!.send).toHaveBeenCalledTimes(1);
      expect(sendTogetherCount(group as never, 40)).toBe(1);
      expect(sendTogetherCount(group as never, 39)).toBe(1);
    });

    it('일괄 발송 — 덜 확정된 묶음의 확정 장은 장마다 실패 사유 SPLIT_SIBLING_NOT_CONFIRMED 로 남고 보내지 않는다', async () => {
      prisma.payslip.findMany.mockResolvedValue([row(split)]);
      groups.mockResolvedValue([
        sibling({ status: 'DRAFTING' }),
        sheet({}),
        // 다른 직원 묶음은 섞이지 않는다
        sheet({ payslipId: 50, staffMemberId: 31 }),
      ]);
      expect(await service.sendMany(9, { month: '2026-12' })).toEqual({
        sent: [],
        failed: [
          {
            payslipId: 40,
            staffName: '유하람',
            reason: 'SPLIT_SIBLING_NOT_CONFIRMED',
            message:
              '같은 달 파트타이머 명세서(12/1 ~ 12/6)를 먼저 확정해 주세요.',
          },
        ],
      });
      expect(mail!.send).not.toHaveBeenCalled();
    });
  });

  describe('resend (재발송)', () => {
    const resend = () => service.resend(9, 40, { updatedAt: UPDATED }, bp);

    it('발송 완료만 — 재발송 템플릿, 상태는 그대로라 처리 이력의 상태 칸은 비운다', async () => {
      prisma.payslip.findFirst.mockResolvedValue(row({ status: 'SENT' }));
      await expect(resend()).resolves.toEqual({ payslipId: 40 });
      expect(detail.findOne).toHaveBeenLastCalledWith(9, 40, bp);
      expect(call(prisma.payslip.updateMany, 0).where).toMatchObject({
        status: 'SENT',
      });
      expect(mail!.send).toHaveBeenCalledWith(
        expect.objectContaining({ templateCode: 'EMAIL_PAYSLIP_RESENT' }),
      );
      expect(call(prisma.payslipLog.create).data).toMatchObject({
        logType: 'SEND',
        fromStatus: null,
        toStatus: null,
        summary: '재발송 · 이메일',
      });
    });

    it('다시 보내면 잡은 뒤 읽은 지금 값으로 PDF 를 그려 붙인다(이전 발송 값이 아니라)', async () => {
      const model = jest.spyOn(pdf, 'payslipPdfModel');
      prisma.payslip.findFirst.mockResolvedValue(row({ status: 'SENT' }));
      prisma.payslip.findFirstOrThrow.mockResolvedValue(
        pdfRow({
          status: 'SENT',
          netPayAmount: 1_067_000,
          payslipLogs: [
            {
              payslipLogId: 3,
              logType: 'SEND',
              changedAt: new Date('2026-08-01T00:00:00.000Z'),
            },
          ],
        }),
      );
      await resend();
      const attached = (
        mail!.send.mock.calls[0] as [
          { templateCode: string; attachments: { filename: string }[] },
        ]
      )[0];
      expect(attached.templateCode).toBe('EMAIL_PAYSLIP_RESENT');
      expect(attached.attachments[0].filename).toBe(
        '급여명세서_2026-07_유하람.pdf',
      );
      // 잡은 뒤에 읽는다 — 그 사이 고친 값이 아니라 잡은(보내는) 값
      expect(
        prisma.payslip.findFirstOrThrow.mock.invocationCallOrder[0],
      ).toBeGreaterThan(prisma.payslip.updateMany.mock.invocationCallOrder[0]);
      const claimedAt = call(prisma.payslip.updateMany, 0).data
        .updatedAt as Date;
      const drawn = model.mock.results[0].value as pdf.PayslipPdfModel;
      expect(drawn.net).toBe('1,067,000원');
      // 발송일은 이번 발송(잡은 시각) — 지난 발송일이 아니다
      expect(drawn.info).toContainEqual([
        '발송일',
        `${claimedAt.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' })}`,
      ]);
      model.mockRestore();
    });

    it('확정 · 검토 중이면 409', async () => {
      await expect(resend()).rejects.toMatchObject({
        response: { code: 'PAYSLIP_STATUS_CONFLICT' },
      });
    });
  });

  describe('sendMany (확정 N건 발송)', () => {
    it('관리자 계정을 쓸 수 없으면 null', async () => {
      scope.getManageableStores.mockResolvedValue(null);
      expect(await service.sendMany(9, { month: '2026-07' })).toBeNull();
    });

    it('그 달 · 고른 점포 · 직원명의 확정 명세서를 보내고, 일부가 실패해도 보낸 것은 그대로 — 실패 대상을 알린다', async () => {
      prisma.payslip.findMany.mockResolvedValue([
        row(),
        row({
          payslipId: 41,
          staffMember: {
            name: '하준서',
            account: null,
          },
        }),
        row({
          payslipId: 42,
          staffMember: { ...row().staffMember, name: '최다온' },
        }),
        row({
          payslipId: 43,
          storeId: 6,
          staffMember: { ...row().staffMember, name: '숨김' },
        }),
      ]);
      mail!.send
        .mockResolvedValueOnce({ messageId: 'm1' })
        .mockRejectedValueOnce(new Error('smtp'));
      expect(
        await service.sendMany(9, { month: '2026-07', storeIds: [5, 6, 99] }),
      ).toEqual({
        sent: [{ payslipId: 40, staffName: '유하람' }],
        failed: [
          {
            payslipId: 41,
            staffName: '하준서',
            reason: 'NO_EMAIL',
            message: '직원 앱 계정이 없어(가입 전 · 탈퇴) 보낼 곳이 없습니다.',
          },
          {
            payslipId: 42,
            staffName: '최다온',
            reason: 'MAIL_FAILED',
            message:
              '메일을 보내지 못했습니다. 발송 이력을 확인한 뒤 다시 보내 주세요.',
          },
          {
            payslipId: null,
            staffName: null,
            reason: 'MASKED',
            message: '본사 제공 동의가 없는 직원이라 보낼 수 없습니다.',
          },
        ],
      });
      expect(call(prisma.payslip.findMany).where).toEqual({
        AND: [
          { storeId: { in: [5, 6] } },
          { periodStartDate: { gte: d('2026-07-01'), lt: d('2026-08-01') } },
          { status: 'CONFIRMED' },
        ],
      });
    });

    it('직원명으로 거르면 가린 직원 명세서는 대상에서 뺀다(목록과 같다)', async () => {
      await service.sendMany(9, { month: '2026-07', staffName: '유_' });
      expect(call(prisma.payslip.findMany).where).toEqual({
        AND: [
          {
            OR: [
              { storeId: { in: [5] } },
              {
                storeId: { in: [6] },
                staffMember: {
                  account: HQ_SHARING_CONSENTED.account,
                },
              },
            ],
          },
          { periodStartDate: { gte: d('2026-07-01'), lt: d('2026-08-01') } },
          { status: 'CONFIRMED' },
          { staffMember: { name: { contains: '유\\_', mode: 'insensitive' } } },
        ],
      });
    });

    it('직원명으로 거르면 폐점한 가맹 점포의 명세서는 동의한 직원 것도 대상에서 뺀다(ATT-30 v227)', async () => {
      scope.getManageableStores.mockResolvedValue({
        roleTypeCode: 'BM',
        stores: [
          { storeId: 5, storeTypeCode: 'DIRECT', storeStatusCode: 'OPERATING' },
          {
            storeId: 6,
            storeTypeCode: 'FRANCHISE',
            storeStatusCode: 'OPERATING',
          },
          { storeId: 7, storeTypeCode: 'FRANCHISE', storeStatusCode: 'CLOSED' },
        ],
      });
      await service.sendMany(9, { month: '2026-07', staffName: '유_' });
      expect(call(prisma.payslip.findMany).where).toEqual({
        AND: [
          {
            OR: [
              { storeId: { in: [5] } },
              {
                storeId: { in: [6] },
                staffMember: {
                  account: HQ_SHARING_CONSENTED.account,
                },
              },
            ],
          },
          { periodStartDate: { gte: d('2026-07-01'), lt: d('2026-08-01') } },
          { status: 'CONFIRMED' },
          { staffMember: { name: { contains: '유\\_', mode: 'insensitive' } } },
        ],
      });
    });

    it('메일 설정이 없으면 쓰지 않고 모두 실패로 알린다', async () => {
      mail = null;
      await build();
      const result = await service.sendMany(9, { month: '2026-07' });
      expect(result!.failed).toEqual([
        expect.objectContaining({
          payslipId: 40,
          reason: 'MAIL_NOT_CONFIGURED',
        }),
      ]);
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });
  });
});
