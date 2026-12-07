import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { AdminSessionService } from '../src/admin-session/admin-session.service';
import { AuthSessionService } from '../src/auth-session/auth-session.service';
import { OPTIONAL_MAIL_SERVICE } from '../src/mail/mail.module';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { addDays, addMonths, kstToday } from '../src/staff-members/kst-date';
import { purgeExpiredWorkSchedules } from '../src/work-schedules/work-schedule-purge';
import { WorkSchedulesService } from '../src/work-schedules/work-schedules.service';
import { HQ_SHARING_CONSENT_VERSION } from '../src/admin-scope/hq-sharing';
import { createBp, deleteBps } from './hq-bp';

// 근무스케줄 등록 · 수정 · 삭제를 실제 DB 로 확인한다(#198) — 겹침 금지 EXCLUDE 와 맞닿는 근무, 자정 넘김, 계약 기간 ·
// 가입 · 퇴직일 · 본사 제공 동의 판정, 변경 이력. 목으로는 쿼리 모양만 보인다.
describe('근무스케줄 (e2e, DB)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  /** 근무스케줄 변경 메일(WHALEERP-639) — 실제 MailService(템플릿 · 발송 이력)에 SMTP 만 바꿔 끼운다 */
  const sendMail = jest.fn().mockResolvedValue({ messageId: 'e2e' });

  let bpCodeId: number;
  let directStoreId: number;
  let franchiseStoreId: number;
  /** 폐점 점포(WHALEERP-614) — 그 describe 가 만든다 */
  let closedStoreId: number | undefined;
  /** 매핑 관리자가 관리하지 않는 점포(#206) — 그 describe 가 만든다 */
  let otherStoreId: number | undefined;
  let bmId: number;
  /** 플랫폼 마스터 — 탭 BP(X-Bp-Code-Id)로 고객 BP 를 고른다 */
  let pmId: number;
  /** 플랫폼 마스터가 고를 다른 고객 BP — 이 BP 를 고르면 테스트 BP 의 점포 · 직원은 범위 밖이다 */
  let otherBpCodeId: number;
  /** 직영 · 가입 완료 · 기간의 정함이 없는 계약, 수요일 09:00-18:00 휴게 12:00-13:00 */
  let directId: number;
  /** 직영 · 같은 사람의 다른 레코드처럼 쓰는 둘째 직원 */
  let direct2Id: number;
  /** 직영 · 종이 계약 체결 완료지만 가입 전 */
  let unjoinedId: number;
  /** 직영 · 계약이 오늘+10 에 끝난다 */
  let endingId: number;
  /** 직영 · 퇴직일 오늘+5 */
  let retiringId: number;
  /** 가맹 · 본사 제공 동의 안 함 */
  let unconsentedId: number;
  /** 직영 · 계약이 체결된 뒤 종료(ENDED, 이력에 SIGNED) */
  let endedAfterSignId: number;
  /** 직영 · 계약이 날인 전에 종료(ENDED, 이력에 SIGNED 없음) */
  let endedBeforeSignId: number;
  /** 직영 · 기간의 정함이 없는 계약을 체결한 뒤 어제 대체로 종료(종료일 비어 있음) */
  let openEndedClosedId: number;
  const staffIds: number[] = [];
  const accountIds: number[] = [];
  const today = kstToday();
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const day = (offset: number) => iso(addDays(today, offset));

  beforeAll(async () => {
    if (process.env.APP_ENV !== 'test' || !process.env.DATABASE_URL)
      throw new Error(
        'APP_ENV=test 와 일회용 DB 의 DATABASE_URL 을 주고 돌린다 — 공용 DB 에서 돌면 안 된다',
      );
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OPTIONAL_MAIL_SERVICE)
      .useFactory({
        inject: [PrismaService],
        factory: (p: PrismaService) =>
          new MailService({ sendMail }, { username: 'e2e@test.invalid' }, p),
      })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const n = randomInt(100_000, 999_999);
    ({ bpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${n}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '근무스케줄 테스트 BP',
      },
    }));
    const store = (offset: number, storeTypeCode: string) =>
      prisma.store.create({
        data: {
          storeCode: `ST${(n + offset) % 1_000_000}`,
          bpCodeId,
          storeTypeCode,
          name: `근무스케줄 ${storeTypeCode}`,
          storeStatusCode: 'OPERATING',
        },
      });
    ({ storeId: directStoreId } = await store(0, 'DIRECT'));
    ({ storeId: franchiseStoreId } = await store(1, 'FRANCHISE'));
    const roleGroup = await prisma.roleGroup.findFirstOrThrow({
      where: { roleCode: 'BM000001' },
    });
    ({ adminAccountId: bmId } = await prisma.adminAccount.create({
      data: {
        loginId: `sched${n}`,
        bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'BM',
        roleGroupId: roleGroup.roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));

    ({ adminAccountId: pmId } = await prisma.adminAccount.create({
      data: {
        loginId: `schedpm${n}`,
        bpCodeId: (
          await prisma.bpCode.findFirstOrThrow({ where: { isPlatform: true } })
        ).bpCodeId,
        passwordHash: '!',
        roleTypeCode: 'PM',
        roleGroupId: (
          await prisma.roleGroup.findFirstOrThrow({
            where: { roleCode: 'PM000001' },
          })
        ).roleGroupId,
        joinPathCode: 'PLATFORM_REGISTERED',
        isAllStores: true,
        accountStatusCode: 'ACTIVE',
      },
    }));
    ({ bpCodeId: otherBpCodeId } = await createBp(prisma, {
      data: {
        bpCode: `BP${(n + 1) % 1_000_000}`,
        isPlatform: false,
        accountStatusCode: 'ACTIVE',
        tradeName: '근무스케줄 테스트 다른 BP',
      },
    }));

    directId = await staff(directStoreId, '직영하나');
    direct2Id = await staff(directStoreId, '직영둘');
    unjoinedId = await staff(directStoreId, '가입전', { joined: false });
    endingId = await staff(directStoreId, '계약끝', { endOffset: 10 });
    retiringId = await staff(directStoreId, '퇴직예정');
    await prisma.staffMember.update({
      where: { staffMemberId: retiringId },
      data: { retiredDate: addDays(today, 5) },
    });
    unconsentedId = await staff(franchiseStoreId, '동의안함');
    // 체결된 뒤 계약 기간이 끝나 종료된 계약(종료일 어제)
    endedAfterSignId = await staff(directStoreId, '체결뒤종료', {
      endOffset: -1,
    });
    endedBeforeSignId = await staff(directStoreId, '날인전종료');
    // 상태만 바꾸고 이력을 손으로 남긴다 — 체결을 거쳤는지는 이력의 SIGNED 로 가른다(PAY-11 v181 A안)
    const end = async (
      staffMemberId: number,
      path: ('PENDING_SIGNATURE' | 'SIGNED' | 'ENDED')[],
      endedAt?: Date,
    ) => {
      const { contractId } = await prisma.contract.findFirstOrThrow({
        where: { staffMemberId },
      });
      await prisma.contract.update({
        where: { contractId },
        data: { status: 'ENDED' },
      });
      await prisma.contractStatusHistory.createMany({
        data: path.map((toStatus) => ({
          contractId,
          toStatus,
          actor: 'ADMIN' as const,
          ...(toStatus === 'ENDED' && endedAt ? { changedAt: endedAt } : {}),
        })),
      });
    };
    await end(endedAfterSignId, ['PENDING_SIGNATURE', 'SIGNED', 'ENDED']);
    await end(endedBeforeSignId, ['PENDING_SIGNATURE', 'ENDED']);
    openEndedClosedId = await staff(directStoreId, '대체로종료');
    // 종료 처리 시각: 어제 한국 23:00 — 그 계약 기간의 끝은 어제다(PAY-11 v182)
    await end(
      openEndedClosedId,
      ['SIGNED', 'ENDED'],
      new Date(addDays(today, -1).getTime() + 14 * 3600_000),
    );
  });

  /** 체결 완료 계약이 있는 직원 레코드. 계약은 오늘−30 부터, 근무일은 수요일 09:00-18:00 휴게 12:00-13:00 */
  async function staff(
    storeId: number,
    name: string,
    { joined = true, endOffset }: { joined?: boolean; endOffset?: number } = {},
  ): Promise<number> {
    const n = randomInt(10_000_000, 99_999_999);
    let accountId: number | null = null;
    if (joined) {
      ({ accountId } = await prisma.account.create({
        data: {
          email: `sched-${n}@test.invalid`,
          passwordHash: '!',
          realName: name,
          birthDate: new Date('1990-01-01'),
          phone: `010${n}`,
          status: 'JOINED',
        },
      }));
      accountIds.push(accountId);
    }
    const { staffMemberId } = await prisma.staffMember.create({
      data: {
        storeId,
        accountId,
        name,
        phone: `010${n}`,
        employmentType: 'PART_TIME',
        jobTitle: '홀',
        joinStatus: joined ? 'JOINED' : 'DRAFT',
      },
    });
    staffIds.push(staffMemberId);
    const t = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
    await prisma.contract.create({
      data: {
        staffMemberId,
        storeId,
        employmentType: 'PART_TIME',
        contractMethod: joined ? 'ELECTRONIC' : 'PAPER',
        startDate: addDays(today, -30),
        endDate: endOffset === undefined ? null : addDays(today, endOffset),
        isHealthPensionInsured: false,
        isEmploymentInjuryInsured: false,
        status: 'SIGNED',
        createdBy: bmId,
        contractWorkDays: {
          create: {
            weekday: 'WED',
            startTime: t('09:00'),
            endTime: t('18:00'),
            breakStartTime: t('12:00'),
            breakEndTime: t('13:00'),
          },
        },
      },
    });
    return staffMemberId;
  }

  afterAll(async () => {
    if (!prisma) return;
    const emails = await prisma.account.findMany({
      where: { accountId: { in: accountIds } },
      select: { email: true },
    });
    await prisma.mailSendLog.deleteMany({
      where: {
        toEmail: { in: emails.flatMap((a) => (a.email ? [a.email] : [])) },
      },
    });
    const schedules = await prisma.workSchedule.findMany({
      where: { staffMemberId: { in: staffIds } },
      select: { workScheduleId: true },
    });
    const ids = schedules.map((s) => s.workScheduleId);
    const notifications = await prisma.notification.findMany({
      where: { relatedType: 'WORK_SCHEDULE', relatedId: { in: ids } },
      select: { notificationId: true },
    });
    const notificationIds = notifications.map((n) => n.notificationId);
    await prisma.notificationDelivery.deleteMany({
      where: {
        notificationRecipient: { notificationId: { in: notificationIds } },
      },
    });
    await prisma.notificationRecipient.deleteMany({
      where: { notificationId: { in: notificationIds } },
    });
    await prisma.notification.deleteMany({
      where: { notificationId: { in: notificationIds } },
    });
    await prisma.notificationPreference.deleteMany({
      where: { accountId: { in: accountIds } },
    });
    await prisma.workScheduleHistory.deleteMany({
      where: { workScheduleId: { in: ids } },
    });
    await prisma.workSchedule.deleteMany({
      where: { workScheduleId: { in: ids } },
    });
    await prisma.contractStatusHistory.deleteMany({
      where: { contract: { staffMemberId: { in: staffIds } } },
    });
    await prisma.contractWorkDay.deleteMany({
      where: { contract: { staffMemberId: { in: staffIds } } },
    });
    await prisma.contract.deleteMany({
      where: { staffMemberId: { in: staffIds } },
    });
    await prisma.staffMember.deleteMany({
      where: { staffMemberId: { in: staffIds } },
    });
    await prisma.account.deleteMany({
      where: { accountId: { in: accountIds } },
    });
    const adminIds = [bmId, pmId].filter((id) => id !== undefined);
    await prisma.adminSession.deleteMany({
      where: { adminAccountId: { in: adminIds } },
    });
    await prisma.adminAccount.deleteMany({
      where: { adminAccountId: { in: adminIds } },
    });
    await prisma.store.deleteMany({
      where: {
        storeId: {
          in: [
            directStoreId,
            franchiseStoreId,
            closedStoreId ?? 0,
            otherStoreId ?? 0,
          ],
        },
      },
    });
    await deleteBps(prisma, {
      where: {
        bpCodeId: { in: [bpCodeId, otherBpCodeId].filter((id) => id) },
      },
    });
    await app.close();
  });

  const adminToken = async (adminAccountId = bmId) =>
    (
      await app.get(AdminSessionService).issue({ adminAccountId }, (sid) =>
        app.get(JwtService).signAsync({
          sub: adminAccountId,
          type: 'admin',
          loginId: `admin${adminAccountId}`,
          typ: 'access',
          sid,
        }),
      )
    ).accessToken;
  const asAdmin = async (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await adminToken()}`);
    return body === undefined ? req : req.send(body);
  };
  const post = (
    staffMemberId: number,
    workDate: string,
    s: string,
    e: string,
    breakMinutes = 0,
  ) =>
    asAdmin('post', '/work-schedules', {
      staffMemberId,
      workDate,
      startTime: s,
      endTime: e,
      breakMinutes,
    });

  it('자정을 넘는 근무를 받고, 근무일은 시작한 날이며, 등록 이력이 남는다', async () => {
    const res = await post(directId, day(1), '22:00', '06:00', 30);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      workDate: day(1),
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 30,
      storeId: directStoreId,
    });
    const body = res.body as {
      workScheduleId: number;
      startAt: string;
      endAt: string;
    };
    expect(
      new Date(body.endAt).getTime() - new Date(body.startAt).getTime(),
    ).toBe(8 * 3600_000);
    const histories = await prisma.workScheduleHistory.findMany({
      where: { workScheduleId: body.workScheduleId },
    });
    expect(histories).toEqual([
      expect.objectContaining({ changeType: 'CREATED', changedBy: bmId }),
    ]);
  });

  it('같은 직원 레코드끼리 겹치면 409, 맞닿는 근무 · 쪼갠 근무 · 다른 직원은 받는다', async () => {
    expect((await post(directId, day(2), '09:00', '13:00')).status).toBe(201);
    const hit = await post(directId, day(2), '12:30', '15:00');
    expect(hit.status).toBe(409);
    expect(hit.body).toMatchObject({ code: 'WORK_SCHEDULE_OVERLAP' });
    expect((await post(directId, day(2), '13:00', '15:00')).status).toBe(201); // 맞닿음
    expect((await post(directId, day(2), '18:00', '22:00')).status).toBe(201); // 쪼갠 근무
    expect((await post(direct2Id, day(2), '09:00', '13:00')).status).toBe(201); // 다른 직원
  });

  it('자정 넘김이 다음 날 근무와 겹치면 409', async () => {
    expect((await post(directId, day(3), '05:00', '09:00')).status).toBe(201);
    const res = await post(directId, day(2), '23:00', '05:30');
    expect(res.status).toBe(409);
  });

  it('DB 겹침 금지 제약이 서버 검사를 건너뛴 저장도 막고, 오류에 제약 이름이 실린다(동시 저장 → 409 판정 근거)', async () => {
    const existing = await prisma.workSchedule.findFirstOrThrow({
      where: { staffMemberId: directId, isDeleted: false },
    });
    await expect(
      prisma.workSchedule.create({
        data: {
          staffMemberId: directId,
          storeId: directStoreId,
          startAt: existing.startAt,
          endAt: existing.endAt,
          createdBy: bmId,
        },
      }),
    ).rejects.toThrow('work_schedules_no_overlap');
  });

  it('30분 단위가 아니거나 24시간짜리 · 휴게가 근무 길이 이상이면 400', async () => {
    expect((await post(directId, day(4), '09:15', '18:00')).status).toBe(400);
    expect((await post(directId, day(4), '09:00', '09:00')).status).toBe(400);
    expect((await post(directId, day(4), '09:00', '10:00', 60)).status).toBe(
      400,
    );
    expect((await post(directId, day(4), '18:00', '24:00')).status).toBe(201);
  });

  it('근무일에 체결 완료 계약이 없으면 400 — 계약 종료일 당일은 받는다', async () => {
    const out = await post(endingId, day(11), '09:00', '18:00');
    expect(out.status).toBe(400);
    expect(out.body).toMatchObject({ code: 'WORK_SCHEDULE_NO_CONTRACT' });
    expect((await post(endingId, day(10), '09:00', '18:00')).status).toBe(201);
    expect((await post(endingId, day(-31), '09:00', '18:00')).status).toBe(400);
  });

  it('체결된 뒤 종료된 계약의 기간은 받고, 날인 전에 종료된 계약은 받지 않는다(PAY-11 v181 A안)', async () => {
    expect(
      (await post(endedAfterSignId, day(-5), '09:00', '18:00')).status,
    ).toBe(201);
    const res = await post(endedBeforeSignId, day(-5), '09:00', '18:00');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'WORK_SCHEDULE_NO_CONTRACT' });
  });

  it('종료일이 빈 계약을 대체로 닫으면 종료 처리한 날까지만 받는다(PAY-11 v182)', async () => {
    expect(
      (await post(openEndedClosedId, day(-1), '09:00', '18:00')).status,
    ).toBe(201);
    const res = await post(openEndedClosedId, day(0), '09:00', '18:00');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'WORK_SCHEDULE_NO_CONTRACT' });
  });

  it('지난 날짜도 계약 기간 안이면 경고 없이 받는다', async () => {
    expect((await post(endingId, day(-10), '09:00', '18:00')).status).toBe(201);
  });

  it('가입 전(종이 계약 체결 완료) 직원은 400', async () => {
    const res = await post(unjoinedId, day(1), '09:00', '18:00');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'WORK_SCHEDULE_NOT_JOINED' });
  });

  it('퇴직일 뒤 날짜는 400, 퇴직일 당일은 받는다(CTR-24)', async () => {
    const res = await post(retiringId, day(6), '09:00', '18:00');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'WORK_SCHEDULE_AFTER_RETIREMENT' });
    expect((await post(retiringId, day(5), '09:00', '18:00')).status).toBe(201);
  });

  it('BP 마스터는 동의 없는 가맹 직원에게 등록하지 못하고, 선택지에도 없다(ATT-30)', async () => {
    expect((await post(unconsentedId, day(1), '09:00', '18:00')).status).toBe(
      400,
    );
    const list = await asAdmin(
      'get',
      `/work-schedules/assignable-staff?storeId=${franchiseStoreId}&workDate=${day(1)}`,
    );
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ items: [] });
  });

  it('선택지는 그 근무일에 받을 수 있는 직원만 — 가입 전 · 계약 끝 · 퇴직일 뒤는 빠진다', async () => {
    const res = await asAdmin(
      'get',
      `/work-schedules/assignable-staff?storeId=${directStoreId}&workDate=${day(20)}`,
    );
    expect(res.status).toBe(200);
    const ids = (res.body as { items: { staffMemberId: number }[] }).items.map(
      (i) => i.staffMemberId,
    );
    expect(ids.sort()).toEqual([directId, direct2Id].sort());
  });

  it('기본값은 그 요일의 계약 근무시간, 휴게는 길이(분) — 계약 근무일이 아니면 빈 값', async () => {
    // 오늘부터 7일 안의 수요일 · 목요일
    const offsetOf = (dow: number) => {
      for (let i = 0; i < 7; i += 1)
        if (addDays(today, i).getUTCDay() === dow) return i;
      return 0;
    };
    const wed = await asAdmin(
      'get',
      `/work-schedules/defaults?staffMemberId=${directId}&workDate=${day(offsetOf(3))}`,
    );
    expect(wed.body).toEqual({
      startTime: '09:00',
      endTime: '18:00',
      breakMinutes: 60,
    });
    const thu = await asAdmin(
      'get',
      `/work-schedules/defaults?staffMemberId=${directId}&workDate=${day(offsetOf(4))}`,
    );
    expect(thu.body).toEqual({
      startTime: null,
      endTime: null,
      breakMinutes: null,
    });
  });

  it('수정은 바뀐 값으로 다시 보고 변경 전후 이력을 남기고, 삭제하면 같은 시간에 다시 넣을 수 있다', async () => {
    const created = await post(direct2Id, day(7), '09:00', '13:00');
    const id = (created.body as { workScheduleId: number }).workScheduleId;

    const moved = await asAdmin('patch', `/work-schedules/${id}`, {
      workDate: day(7),
      startTime: '10:00',
      endTime: '14:00',
      breakMinutes: 0,
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ startTime: '10:00', endTime: '14:00' });

    const removed = await asAdmin('delete', `/work-schedules/${id}`);
    expect(removed.status).toBe(200);
    expect((await asAdmin('delete', `/work-schedules/${id}`)).status).toBe(404);
    // 지운 근무스케줄은 고치지 않는다(잠그고 다시 읽어 404)
    expect(
      (
        await asAdmin('patch', `/work-schedules/${id}`, {
          workDate: day(7),
          startTime: '11:00',
          endTime: '14:00',
          breakMinutes: 0,
        })
      ).status,
    ).toBe(404);
    expect((await post(direct2Id, day(7), '10:00', '14:00')).status).toBe(201);

    const histories = await prisma.workScheduleHistory.findMany({
      where: { workScheduleId: id },
      orderBy: { workScheduleHistoryId: 'asc' },
    });
    expect(histories.map((h) => h.changeType)).toEqual([
      'CREATED',
      'UPDATED',
      'DELETED',
    ]);
    expect(histories[1].beforeValue).toMatchObject({ breakMinutes: 0 });
    expect(histories[2].afterValue).toBeNull();
  });

  // 탭 BP(X-Bp-Code-Id) — 플랫폼 계정은 고른 고객 BP 의 근무스케줄을 다룬다. 헤더가 없으면 /work-schedules 모든 경로가
  // 범위를 보기 전에 400 이다. BP · 가맹 계정은 그대로다.
  it('플랫폼 마스터 — 고른 BP 의 근무스케줄만, 헤더가 없으면 400. BP 계정은 그대로', async () => {
    const as = async (
      sub: number,
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      bp?: number,
      body?: object,
    ) => {
      const req = request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${await adminToken(sub)}`);
      if (bp !== undefined) req.set('X-Bp-Code-Id', String(bp));
      return body === undefined ? req : req.send(body);
    };
    const body = {
      staffMemberId: directId,
      workDate: day(70),
      startTime: '09:00',
      endTime: '10:00',
      breakMinutes: 0,
    };
    const created = await as(pmId, 'post', '/work-schedules', bpCodeId, body);
    expect(created.status).toBe(201);
    const id = (created.body as { workScheduleId: number }).workScheduleId;
    const listPath = `/work-schedules?storeId=${directStoreId}&from=${day(70)}&to=${day(70)}`;
    const list = await as(pmId, 'get', listPath, bpCodeId);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(`"workScheduleId":${id}`);
    for (const path of [
      `/work-schedules/histories?storeId=${directStoreId}`,
      `/work-schedules/assignable-staff?storeId=${directStoreId}&workDate=${day(70)}`,
      `/work-schedules/defaults?staffMemberId=${directId}&workDate=${day(70)}`,
    ])
      expect([path, (await as(pmId, 'get', path, bpCodeId)).status]).toEqual([
        path,
        200,
      ]);

    // 다른 고객 BP 를 고르면 이 BP 의 점포 · 근무스케줄은 범위 밖(404)
    expect((await as(pmId, 'get', listPath, otherBpCodeId)).status).toBe(404);
    expect(
      (await as(pmId, 'delete', `/work-schedules/${id}`, otherBpCodeId)).status,
    ).toBe(404);

    // 헤더 없음 — 열 경로 모두 범위를 보기 전에 400
    const weekStart = day(
      7 - ((new Date(`${day(0)}T00:00:00Z`).getUTCDay() + 6) % 7),
    );
    for (const [method, path, payload] of [
      ['get', listPath],
      ['get', `/work-schedules/histories?storeId=${directStoreId}`],
      [
        'get',
        `/work-schedules/assignable-staff?storeId=${directStoreId}&workDate=${day(70)}`,
      ],
      [
        'get',
        `/work-schedules/defaults?staffMemberId=${directId}&workDate=${day(70)}`,
      ],
      ['post', '/work-schedules', body],
      [
        'post',
        '/work-schedules/bulk',
        {
          workDate: day(71),
          rows: [
            {
              staffMemberId: directId,
              startTime: '09:00',
              endTime: '10:00',
              breakMinutes: 0,
            },
          ],
        },
      ],
      [
        'post',
        '/work-schedules/range',
        {
          fromDate: day(71),
          toDate: day(71),
          rows: [
            {
              staffMemberId: directId,
              weekdays: [0, 1, 2, 3, 4, 5, 6],
              startTime: '09:00',
              endTime: '10:00',
              breakMinutes: 0,
            },
          ],
        },
      ],
      [
        'get',
        `/work-schedules/copy-last-week?storeId=${directStoreId}&weekStart=${weekStart}`,
      ],
      [
        'post',
        '/work-schedules/copy-last-week',
        { storeId: directStoreId, weekStart },
      ],
      [
        'patch',
        `/work-schedules/${id}`,
        {
          workDate: day(70),
          startTime: '09:30',
          endTime: '10:00',
          breakMinutes: 0,
        },
      ],
      ['delete', `/work-schedules/${id}`],
    ] as const) {
      const res = await as(pmId, method, path, undefined, payload);
      expect([
        method,
        path,
        res.status,
        (res.body as { message: unknown }).message,
      ]).toEqual([method, path, 400, '근무스케줄을 볼 BP 를 골라 주세요.']);
    }

    // BP 계정 — 자기 BP 헤더는 헤더 없을 때와 같고, 남의 BP 헤더는 가드의 403
    const own = await as(bmId, 'get', listPath, bpCodeId);
    expect(own.status).toBe(200);
    expect(own.body).toEqual((await as(bmId, 'get', listPath)).body);
    expect((await as(bmId, 'get', listPath, otherBpCodeId)).status).toBe(403);
    expect(
      (await as(pmId, 'delete', `/work-schedules/${id}`, bpCodeId)).status,
    ).toBe(200);
  });

  it('없는 · 범위 밖 근무스케줄과 이상한 ID 는 404', async () => {
    expect(
      (
        await asAdmin('patch', '/work-schedules/2147483647', {
          workDate: day(1),
          startTime: '09:00',
          endTime: '10:00',
          breakMinutes: 0,
        })
      ).status,
    ).toBe(404);
    expect((await asAdmin('delete', '/work-schedules/abc')).status).toBe(404);
  });

  describe('일괄 등록 POST /work-schedules/bulk (#199)', () => {
    it('규칙에 걸린 줄만 실패로 돌려주고 나머지는 저장하며, 바뀐 직원마다 알림 하나', async () => {
      const res = await asAdmin('post', '/work-schedules/bulk', {
        workDate: day(50),
        rows: [
          {
            staffMemberId: directId,
            startTime: '09:00',
            endTime: '13:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: unjoinedId,
            startTime: '09:00',
            endTime: '13:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: directId,
            startTime: '17:00',
            endTime: '21:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: directId,
            startTime: '12:00',
            endTime: '14:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: direct2Id,
            startTime: '10:00',
            endTime: '15:00',
            breakMinutes: 30,
          },
        ],
      });
      expect(res.status).toBe(201);
      const body = res.body as {
        created: { workScheduleId: number; staffMemberId: number }[];
        failed: { index: number; statusCode: number; code: string | null }[];
      };
      expect(body.created.map((c) => c.staffMemberId)).toEqual([
        directId,
        directId,
        direct2Id,
      ]);
      expect(body.failed).toEqual([
        expect.objectContaining({
          index: 1,
          statusCode: 400,
          code: 'WORK_SCHEDULE_NOT_JOINED',
        }),
        expect.objectContaining({
          index: 3,
          statusCode: 409,
          code: 'WORK_SCHEDULE_OVERLAP',
        }),
      ]);
      const notices = await prisma.notification.findMany({
        where: {
          relatedType: 'WORK_SCHEDULE',
          relatedId: { in: body.created.map((c) => c.workScheduleId) },
        },
        orderBy: { notificationId: 'asc' },
      });
      // 직영하나 2줄 → 알림 하나에 묶음, 직영둘 → 하나
      expect(notices).toHaveLength(2);
      expect(notices[0].body).toMatch(/09:00~13:00 추가, .*17:00~21:00 추가\n/);
    });

    it('줄 형식이 틀리면 요청 전체가 400 이고 아무 줄도 저장하지 않는다', async () => {
      const before = await prisma.workSchedule.count({
        where: { staffMemberId: directId },
      });
      const res = await asAdmin('post', '/work-schedules/bulk', {
        workDate: day(51),
        rows: [
          {
            staffMemberId: directId,
            startTime: '09:00',
            endTime: '13:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: directId,
            startTime: '09:15',
            endTime: '13:00',
            breakMinutes: 0,
          },
        ],
      });
      expect(res.status).toBe(400);
      expect(
        await prisma.workSchedule.count({ where: { staffMemberId: directId } }),
      ).toBe(before);
      expect(
        (
          await asAdmin('post', '/work-schedules/bulk', {
            workDate: day(51),
            rows: [],
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('기간 등록 POST /work-schedules/range (WHALEERP-730)', () => {
    const line = (
      staffMemberId: number,
      weekdays: number[] = [0, 1, 2, 3, 4, 5, 6],
    ) => ({
      staffMemberId,
      weekdays,
      startTime: '09:00',
      endTime: '13:00',
      breakMinutes: 0,
    });

    it('고른 요일의 날마다 저장하고 넣을 수 없는 날은 근무일과 함께 건너뛰며, 알림은 직원마다 하나로 기간 · 건수를 묶는다', async () => {
      // day(88) ~ day(94) 가운데 day(88) · day(90) 의 요일만 — 다른 시험이 쓰지 않는 날(지난 주 복사는 mondayOffset 60~66 기준
      // 원본 · 넣을 주 · 둘째 주(+14 ~ +20)로 day 53 ~ 86 까지 닿고, day 84 · 100 은 다른 시험이 쓴다)
      const weekdays = [88, 90].map((n) => addDays(today, n).getUTCDay());
      const res = await asAdmin('post', '/work-schedules/range', {
        fromDate: day(88),
        toDate: day(94),
        rows: [line(directId, weekdays), line(unjoinedId, weekdays)],
      });
      expect(res.status).toBe(201);
      const body = res.body as {
        created: {
          workScheduleId: number;
          staffMemberId: number;
          workDate: string;
        }[];
        failed: {
          index: number;
          workDate: string;
          staffMemberId: number;
          code: string | null;
        }[];
      };
      expect(body.created.map((c) => [c.staffMemberId, c.workDate])).toEqual([
        [directId, day(88)],
        [directId, day(90)],
      ]);
      expect(
        body.failed.map((f) => [f.index, f.workDate, f.staffMemberId, f.code]),
      ).toEqual([
        [1, day(88), unjoinedId, 'WORK_SCHEDULE_NOT_JOINED'],
        [1, day(90), unjoinedId, 'WORK_SCHEDULE_NOT_JOINED'],
      ]);
      const notices = await prisma.notification.findMany({
        where: {
          relatedType: 'WORK_SCHEDULE',
          relatedId: { in: body.created.map((c) => c.workScheduleId) },
        },
      });
      expect(notices).toHaveLength(1);
      expect(notices[0].body).toMatch(/~.* 근무 2건 추가/);
    });

    it('종료일이 앞서거나 92일을 넘거나 고른 요일의 날이 없거나 줄의 구간 · 날이 맞지 않으면 400 이고 아무것도 저장하지 않는다', async () => {
      const before = await prisma.workSchedule.count({
        where: { staffMemberId: directId },
      });
      const weekdayOf59 = addDays(today, 59).getUTCDay();
      for (const payload of [
        { fromDate: day(59), toDate: day(58), rows: [line(directId)] },
        { fromDate: day(59), toDate: day(151), rows: [line(directId, [1])] },
        {
          fromDate: day(59),
          toDate: day(59),
          rows: [line(directId, [(weekdayOf59 + 1) % 7])],
        },
        { fromDate: day(59), toDate: day(60), rows: [line(directId, [])] },
        // 줄의 구간이 기간 밖 · 같은 직원의 줄끼리 같은 날(WHALEERP-787)
        {
          fromDate: day(59),
          toDate: day(60),
          rows: [{ ...line(directId), toDate: day(61) }],
        },
        {
          fromDate: day(59),
          toDate: day(60),
          rows: [line(directId), { ...line(directId), fromDate: day(60) }],
        },
        // 다른 줄은 날이 있어도 한 줄이라도 날이 없으면 그 줄만 빠지지 않고 400
        {
          fromDate: day(59),
          toDate: day(60),
          rows: [
            { ...line(directId), toDate: day(59) },
            {
              ...line(directId, [(weekdayOf59 + 2) % 7]),
              fromDate: day(60),
            },
          ],
        },
      ])
        expect(
          (await asAdmin('post', '/work-schedules/range', payload)).status,
        ).toBe(400);
      expect(
        await prisma.workSchedule.count({ where: { staffMemberId: directId } }),
      ).toBe(before);
    });
  });

  describe('기간 수정 · 삭제 /work-schedules/:id/range (WHALEERP-791)', () => {
    // 이 묶음만 쓰는 직원 — 다른 시험의 날짜와 겹치지 않게
    let rangeId: number;
    /** 500건 초과 시험용 */
    let manyId: number;
    const b = 200;
    const w = () => addDays(today, b).getUTCDay();
    const ids: Record<string, number> = {};
    const add = async (key: string, offset: number, s: string, e: string) => {
      const res = await post(rangeId, day(offset), s, e);
      expect(res.status).toBe(201);
      ids[key] = (res.body as { workScheduleId: number }).workScheduleId;
    };
    const q = (from: number, to: number, weekdays: number[]) =>
      `fromDate=${day(from)}&toDate=${day(to)}&weekdays=${weekdays.join(',')}`;

    beforeAll(async () => {
      // 계약을 b 부터로 미룬다 — 오늘 근처를 보는 조회 시험의 행에 끼지 않게
      const later = (staffMemberId: number) =>
        prisma.contract.updateMany({
          where: { staffMemberId },
          data: { startDate: addDays(today, b) },
        });
      rangeId = await staff(directStoreId, '기간수정');
      await later(rangeId);
      await add('b0', b, '09:00', '13:00');
      await add('b7', b + 7, '09:00', '13:00');
      await add('b7split', b + 7, '15:00', '17:00');
      await add('b14', b + 14, '09:00', '13:00');
      await add('b1', b + 1, '09:00', '13:00');
      // 겹침으로 건너뛸 날: b+28 앞날 밤 근무가 b+28 08:00 까지
      await add('b27', b + 27, '20:00', '08:00');
      await add('b28', b + 28, '09:00', '13:00');
      // 계약이 끝나 건너뛸 날
      await add('b35', b + 35, '09:00', '13:00');
      await prisma.contract.updateMany({
        where: { staffMemberId: rangeId },
        data: { endDate: addDays(today, b + 30) },
      });

      // 500건 초과: 92일 안 같은 요일들에 30분짜리 쪼갠 근무를 바로 넣는다(서비스를 거치지 않음)
      manyId = await staff(directStoreId, '기간많음');
      await later(manyId);
      const { storeId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: manyId },
      });
      const data: Prisma.WorkScheduleCreateManyInput[] = [];
      for (let d = 0; d < 92; d += 1)
        for (let k = 0; k < 6; k += 1) {
          // 한국 10:00 + k시간 — 근무일은 그날
          const startAt = new Date(
            addDays(today, b + d).getTime() + (1 + k) * 3600_000,
          );
          data.push({
            staffMemberId: manyId,
            storeId,
            startAt,
            endAt: new Date(startAt.getTime() + 30 * 60_000),
            breakMinutes: 0,
            createdBy: bmId,
          });
        }
      await prisma.workSchedule.createMany({ data });
    });

    it('대상 건수 — 기준 직원의 기간 · 요일에 드는 근무스케줄(쪼갠 근무 포함), 다른 요일은 세지 않는다', async () => {
      const res = await asAdmin(
        'get',
        `/work-schedules/${ids.b0}/range?${q(b, b + 14, [w()])}`,
      );
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ count: 4 });
    });

    it('기간 수정은 근무일을 그대로 두고 시각 · 휴게를 바꾸며, 쪼갠 근무 날은 건너뛰고, 알림은 한 번 기간 · 건수로', async () => {
      const res = await asAdmin('patch', `/work-schedules/${ids.b0}/range`, {
        fromDate: day(b),
        toDate: day(b + 14),
        weekdays: [w()],
        startTime: '10:00',
        endTime: '14:00',
        breakMinutes: 30,
      });
      expect(res.status).toBe(200);
      const body = res.body as {
        updated: {
          workScheduleId: number;
          workDate: string;
          startTime: string;
          endTime: string;
          breakMinutes: number;
        }[];
        skipped: { workDate: string; code: string | null }[];
      };
      expect(
        body.updated.map((u) => [
          u.workScheduleId,
          u.workDate,
          u.startTime,
          u.endTime,
          u.breakMinutes,
        ]),
      ).toEqual([
        [ids.b0, day(b), '10:00', '14:00', 30],
        [ids.b14, day(b + 14), '10:00', '14:00', 30],
      ]);
      expect(body.skipped.map((x) => [x.workDate, x.code])).toEqual([
        [day(b + 7), 'WORK_SCHEDULE_SPLIT_DAY'],
      ]);
      // 다른 요일 · 쪼갠 근무 날은 그대로
      const untouched = await prisma.workSchedule.findMany({
        where: { workScheduleId: { in: [ids.b1, ids.b7, ids.b7split] } },
      });
      expect(untouched.every((r) => r.breakMinutes === 0)).toBe(true);
      const histories = await prisma.workScheduleHistory.findMany({
        where: {
          workScheduleId: { in: [ids.b0, ids.b14] },
          changeType: 'UPDATED',
        },
      });
      expect(histories).toHaveLength(2);
      const notices = await prisma.notification.findMany({
        where: {
          relatedType: 'WORK_SCHEDULE',
          relatedId: { in: [ids.b0, ids.b14] },
          body: { contains: '수정' },
        },
      });
      expect(notices).toHaveLength(1);
      expect(notices[0].body).toMatch(/~.* 근무 2건 수정/);
    });

    it('겹침 · 계약 기간 밖인 날은 그날만 건너뛴다', async () => {
      const res = await asAdmin('patch', `/work-schedules/${ids.b28}/range`, {
        fromDate: day(b + 28),
        toDate: day(b + 35),
        weekdays: [w()],
        startTime: '06:00',
        endTime: '10:00',
        breakMinutes: 0,
      });
      expect(res.status).toBe(200);
      const body = res.body as {
        updated: unknown[];
        skipped: { workDate: string; code: string | null }[];
      };
      expect(body.updated).toEqual([]);
      expect(body.skipped.map((x) => [x.workDate, x.code])).toEqual([
        [day(b + 28), 'WORK_SCHEDULE_OVERLAP'],
        [day(b + 35), 'WORK_SCHEDULE_NO_CONTRACT'],
      ]);
    });

    it('밤샘으로 바꿔 다음 날의 옛 시각과 겹쳐도 다 바꾼 뒤 겹치지 않으면 모두 바뀐다 · 요일은 반복 쿼리로도 받는다', async () => {
      await add('c2', b + 2, '05:00', '10:00');
      await add('c3', b + 3, '05:00', '10:00');
      const days = [(w() + 2) % 7, (w() + 3) % 7];
      const count = await asAdmin(
        'get',
        `/work-schedules/${ids.c2}/range?fromDate=${day(b + 2)}&toDate=${day(b + 3)}&weekdays=${days[0]}&weekdays=${days[1]}`,
      );
      expect(count.body).toEqual({ count: 2 });
      const res = await asAdmin('patch', `/work-schedules/${ids.c2}/range`, {
        fromDate: day(b + 2),
        toDate: day(b + 3),
        weekdays: days,
        startTime: '22:00',
        endTime: '06:00',
        breakMinutes: 0,
      });
      expect(res.status).toBe(200);
      const body = res.body as {
        updated: { workScheduleId: number }[];
        skipped: unknown[];
      };
      expect(body.updated.map((u) => u.workScheduleId)).toEqual([
        ids.c2,
        ids.c3,
      ]);
      expect(body.skipped).toEqual([]);
    });

    /** b 부터 92일 매일 근무 — 한국 startHour 시부터 hours 시간(today 는 한국 09:00 인 순간) */
    const everyDay = async (name: string, startHour: number, hours: number) => {
      const id = await staff(directStoreId, name);
      await prisma.contract.updateMany({
        where: { staffMemberId: id },
        data: { startDate: addDays(today, b), endDate: null },
      });
      const { storeId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: id },
      });
      await prisma.workSchedule.createMany({
        data: Array.from({ length: 92 }, (_, d) => {
          const startAt = new Date(
            addDays(today, b + d).getTime() + (startHour - 9) * 3600_000,
          );
          return {
            staffMemberId: id,
            storeId,
            startAt,
            endAt: new Date(startAt.getTime() + hours * 3600_000),
            breakMinutes: 0,
            createdBy: bmId,
          };
        }),
      });
      return prisma.workSchedule.findMany({
        where: { staffMemberId: id },
        orderBy: { startAt: 'asc' },
      });
    };
    /** 기간 수정 한 번의 겹침 확인 횟수 — 바퀴가 두 번을 넘으면 92일에서 제곱으로 는다 */
    const overlapChecks = async (run: () => Promise<unknown>) => {
      const spy = jest.spyOn(
        WorkSchedulesService.prototype as unknown as {
          checkOverlap: (...args: unknown[]) => Promise<void>;
        },
        'checkOverlap',
      );
      try {
        await run();
        return spy.mock.calls.length;
      } finally {
        spy.mockRestore();
      }
    };

    it('92일 매일 근무를 밤샘으로 바꿔도 모두 바뀌고(두 바퀴 안), 알림은 실제로 바뀐 첫 건을 가리킨다', async () => {
      const rows = await everyDay('기간밤샘', 5, 5);
      const all = [0, 1, 2, 3, 4, 5, 6];
      const night = {
        weekdays: all,
        startTime: '22:00',
        endTime: '06:00',
        breakMinutes: 0,
      };
      let res!: Awaited<ReturnType<typeof asAdmin>>;
      const checks = await overlapChecks(async () => {
        res = await asAdmin(
          'patch',
          `/work-schedules/${rows[0].workScheduleId}/range`,
          { fromDate: day(b), toDate: day(b + 91), ...night },
        );
      });
      expect(res.status).toBe(200);
      const body = res.body as { updated: unknown[]; skipped: unknown[] };
      expect(body.updated).toHaveLength(92);
      expect(body.skipped).toEqual([]);
      expect(checks).toBeLessThanOrEqual(2 * 92);

      // 첫날은 이미 같은 값, 둘째 날만 바뀐다 — 알림은 둘째 날을 가리킨다
      const second = await prisma.workSchedule.findUniqueOrThrow({
        where: { workScheduleId: rows[1].workScheduleId },
      });
      await prisma.workSchedule.update({
        where: { workScheduleId: second.workScheduleId },
        data: { startAt: new Date(second.startAt.getTime() + 3600_000) },
      });
      const again = await asAdmin(
        'patch',
        `/work-schedules/${rows[0].workScheduleId}/range`,
        { fromDate: day(b), toDate: day(b + 1), ...night },
      );
      expect(again.status).toBe(200);
      const notices = await prisma.notification.findMany({
        where: {
          relatedType: 'WORK_SCHEDULE',
          relatedId: { in: [rows[0].workScheduleId, rows[1].workScheduleId] },
        },
        orderBy: { notificationId: 'desc' },
        take: 1,
      });
      expect(notices[0].relatedId).toBe(rows[1].workScheduleId);
    });

    it('92일 매일 밤샘을 이른 아침(05~10)으로 바꿔도 모두 바뀐다(두 바퀴 안)', async () => {
      const rows = await everyDay('기간새벽', 22, 8);
      let res!: Awaited<ReturnType<typeof asAdmin>>;
      const checks = await overlapChecks(async () => {
        res = await asAdmin(
          'patch',
          `/work-schedules/${rows[0].workScheduleId}/range`,
          {
            fromDate: day(b),
            toDate: day(b + 91),
            weekdays: [0, 1, 2, 3, 4, 5, 6],
            startTime: '05:00',
            endTime: '10:00',
            breakMinutes: 0,
          },
        );
      });
      expect(res.status).toBe(200);
      const body = res.body as { updated: unknown[]; skipped: unknown[] };
      expect(body.updated).toHaveLength(92);
      expect(body.skipped).toEqual([]);
      expect(checks).toBeLessThanOrEqual(2 * 92);
    });

    it('요일이 0~6 숫자가 아니면(null · true · 공백 · 글자) 400', async () => {
      for (const wd of ['a', '%20', 'true', '1,x', '7'])
        expect(
          (
            await asAdmin(
              'get',
              `/work-schedules/${ids.b1}/range?fromDate=${day(b)}&toDate=${day(b + 7)}&weekdays=${wd}`,
            )
          ).status,
        ).toBe(400);
      for (const weekdays of [[null], [true], [' '], ['x']])
        expect(
          (
            await asAdmin('patch', `/work-schedules/${ids.b1}/range`, {
              fromDate: day(b),
              toDate: day(b + 7),
              weekdays,
              startTime: '09:00',
              endTime: '13:00',
              breakMinutes: 0,
            })
          ).status,
        ).toBe(400);
    });

    it('종료일이 앞서거나 92일 초과 · 요일 없음 · 24시간 · 휴게 초과 · 대상 500건 초과는 400 이고 아무것도 바꾸지 않는다', async () => {
      const fields = { startTime: '09:00', endTime: '13:00', breakMinutes: 0 };
      for (const payload of [
        { fromDate: day(b + 1), toDate: day(b), weekdays: [1], ...fields },
        { fromDate: day(b), toDate: day(b + 92), weekdays: [1], ...fields },
        { fromDate: day(b), toDate: day(b + 7), weekdays: [], ...fields },
        {
          fromDate: day(b),
          toDate: day(b + 7),
          weekdays: [1],
          ...fields,
          endTime: '09:00',
        },
        {
          fromDate: day(b),
          toDate: day(b + 7),
          weekdays: [1],
          ...fields,
          breakMinutes: 240,
        },
      ])
        expect(
          (await asAdmin('patch', `/work-schedules/${ids.b1}/range`, payload))
            .status,
        ).toBe(400);
      expect(
        (
          await asAdmin(
            'delete',
            `/work-schedules/${ids.b1}/range?fromDate=${day(b)}&toDate=${day(b + 7)}&weekdays=`,
          )
        ).status,
      ).toBe(400);

      const anyMany = await prisma.workSchedule.findFirstOrThrow({
        where: { staffMemberId: manyId },
      });
      const all = [0, 1, 2, 3, 4, 5, 6];
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/${anyMany.workScheduleId}/range?${q(b, b + 91, all)}`,
          )
        ).body,
      ).toEqual({ count: 552 });
      const patched = await asAdmin(
        'patch',
        `/work-schedules/${anyMany.workScheduleId}/range`,
        { fromDate: day(b), toDate: day(b + 91), weekdays: all, ...fields },
      );
      expect(patched.status).toBe(400);
      expect((patched.body as { code: string }).code).toBe(
        'WORK_SCHEDULE_RANGE_TOO_MANY',
      );
      const removed = await asAdmin(
        'delete',
        `/work-schedules/${anyMany.workScheduleId}/range?${q(b, b + 91, all)}`,
      );
      expect(removed.status).toBe(400);
      expect(
        await prisma.workSchedule.count({
          where: { staffMemberId: manyId, isDeleted: false },
        }),
      ).toBe(552);
    });

    it('기간 삭제는 쪼갠 근무 날까지 모두 지우고 근무스케줄마다 삭제 이력, 알림은 한 번', async () => {
      const res = await asAdmin(
        'delete',
        `/work-schedules/${ids.b0}/range?${q(b, b + 14, [w()])}`,
      );
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        deleted: [ids.b0, ids.b7, ids.b7split, ids.b14],
      });
      expect(
        await prisma.workScheduleHistory.count({
          where: {
            workScheduleId: { in: [ids.b0, ids.b7, ids.b7split, ids.b14] },
            changeType: 'DELETED',
          },
        }),
      ).toBe(4);
      const notices = await prisma.notification.findMany({
        where: {
          relatedType: 'WORK_SCHEDULE',
          relatedId: ids.b0,
          body: { contains: '삭제' },
        },
      });
      expect(notices).toHaveLength(1);
      expect(notices[0].body).toMatch(/~.* 근무 4건 삭제/);
      // 다른 요일은 남는다
      expect(
        (
          await prisma.workSchedule.findUniqueOrThrow({
            where: { workScheduleId: ids.b1 },
          })
        ).isDeleted,
      ).toBe(false);
      // 지운 근무스케줄을 기준으로는 부를 수 없다
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/${ids.b0}/range?${q(b, b + 14, [w()])}`,
          )
        ).status,
      ).toBe(404);
    });
  });

  describe('지난 주 복사 /work-schedules/copy-last-week (#200)', () => {
    // 오늘에서 60일 넘게 뒤의 월요일 — 다른 시험이 쓰지 않는 주
    const mondayOffset = (() => {
      for (let i = 60; i < 67; i += 1)
        if (addDays(today, i).getUTCDay() === 1) return i;
      return 60;
    })();
    const weekStart = day(mondayOffset);
    /** 원본 주(월요일 −7)의 그날 한국 hh:mm 을 순간으로 */
    const at = (offset: number, hhmm: string) =>
      new Date(
        addDays(today, mondayOffset - 7 + offset).getTime() -
          9 * 3600_000 +
          (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000,
      );
    type CopyBody = {
      staff: {
        staffMemberId: number | null;
        retiredDate: string | null;
        source: { days: number; minutes: number };
        copied: { days: number; minutes: number };
        excluded: { workDate: string; code: string | null }[];
      }[];
      newcomers: { staffMemberId: number | null }[];
    };

    beforeAll(async () => {
      // 원본은 DB 에 바로 넣는다 — 계약이 끝났거나 퇴직할 직원에게도 지난 주 근무스케줄은 있을 수 있다
      const put = (
        staffMemberId: number,
        offset: number,
        s: string,
        e: string,
        breakMinutes = 0,
      ) =>
        prisma.workSchedule.create({
          data: {
            staffMemberId,
            storeId: directStoreId,
            startAt: at(offset, s),
            endAt: at(offset, e),
            breakMinutes,
            createdBy: bmId,
          },
        });
      await put(directId, 0, '09:00', '13:00');
      await put(directId, 0, '17:00', '21:00');
      await put(directId, 2, '09:00', '18:00', 60);
      await put(endingId, 1, '09:00', '13:00'); // 계약이 오늘+10 에 끝났다 → 제외
      await put(retiringId, 3, '09:00', '13:00'); // 오늘+5 퇴직 → 제외
    });

    it('미리보기는 쓰지 않고 직원별 지난 주 · 복사할 것 · 제외 사유와 지난 주에 없던 직원을 준다', async () => {
      const res = await asAdmin(
        'get',
        `/work-schedules/copy-last-week?storeId=${directStoreId}&weekStart=${weekStart}`,
      );
      expect(res.status).toBe(200);
      const body = res.body as CopyBody;
      const lineOf = (id: number) =>
        body.staff.find((l) => l.staffMemberId === id)!;
      expect(lineOf(directId)).toMatchObject({
        source: { days: 2, minutes: 240 + 240 + 480 },
        copied: { days: 2, minutes: 960 },
        excluded: [],
      });
      expect(lineOf(endingId)).toMatchObject({
        copied: { days: 0, minutes: 0 },
        excluded: [
          {
            workDate: day(mondayOffset + 1),
            code: 'WORK_SCHEDULE_NO_CONTRACT',
          },
        ],
      });
      expect(lineOf(retiringId)).toMatchObject({
        retiredDate: day(5),
        excluded: [
          {
            workDate: day(mondayOffset + 3),
            code: 'WORK_SCHEDULE_AFTER_RETIREMENT',
          },
        ],
      });
      expect(body.newcomers.map((n) => n.staffMemberId)).toContain(direct2Id);
      expect(body.newcomers.map((n) => n.staffMemberId)).not.toContain(
        directId,
      );
      const written = await prisma.workSchedule.count({
        where: {
          storeId: directStoreId,
          startAt: { gte: at(7, '00:00'), lt: at(14, '00:00') },
        },
      });
      expect(written).toBe(0);
    });

    it('복사는 받을 수 있는 것만 넣고, 생긴 직원마다 알림 하나, 두 번째는 빈 주가 아니라 409', async () => {
      const res = await asAdmin('post', '/work-schedules/copy-last-week', {
        storeId: directStoreId,
        weekStart,
      });
      expect(res.status).toBe(201);
      const rows = await prisma.workSchedule.findMany({
        where: {
          storeId: directStoreId,
          isDeleted: false,
          startAt: { gte: at(7, '00:00'), lt: at(14, '00:00') },
        },
        orderBy: { startAt: 'asc' },
      });
      expect(rows.map((r) => r.staffMemberId)).toEqual([
        directId,
        directId,
        directId,
      ]);
      expect(rows[0].startAt).toEqual(at(7, '09:00'));
      expect(rows[2].breakMinutes).toBe(60);
      const notices = await prisma.notification.findMany({
        where: {
          relatedType: 'WORK_SCHEDULE',
          relatedId: { in: rows.map((r) => r.workScheduleId) },
        },
      });
      expect(notices).toHaveLength(1);
      expect(notices[0].body).toMatch(
        /09:00~13:00 추가, .*17:00~21:00 추가, .*09:00~18:00 추가\n/,
      );

      const again = await asAdmin('post', '/work-schedules/copy-last-week', {
        storeId: directStoreId,
        weekStart,
      });
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({
        code: 'WORK_SCHEDULE_WEEK_NOT_EMPTY',
      });
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/copy-last-week?storeId=${directStoreId}&weekStart=${weekStart}`,
          )
        ).status,
      ).toBe(409);
    });

    it('일요일 밤 근무가 넣을 주 월요일 새벽으로 넘어오면 그 월요일 근무는 겹침으로 뺀다', async () => {
      // 넣을 주보다 두 주 뒤(빈 주)를 쓴다. 원본(at 14~20): 일요일(at 20) 22:00~월요일 06:00, 원본 월요일(at 14) 04:00~08:00
      const week2 = day(mondayOffset + 14);
      await prisma.workSchedule.create({
        data: {
          staffMemberId: direct2Id,
          storeId: directStoreId,
          startAt: at(20, '22:00'),
          endAt: at(21, '06:00'),
          createdBy: bmId,
        },
      });
      await prisma.workSchedule.create({
        data: {
          staffMemberId: direct2Id,
          storeId: directStoreId,
          startAt: at(14, '04:00'),
          endAt: at(14, '08:00'),
          createdBy: bmId,
        },
      });
      const res = await asAdmin(
        'get',
        `/work-schedules/copy-last-week?storeId=${directStoreId}&weekStart=${week2}`,
      );
      expect(res.status).toBe(200);
      const line = (res.body as CopyBody).staff.find(
        (l) => l.staffMemberId === direct2Id,
      )!;
      expect(line.excluded).toEqual([
        { workDate: day(mondayOffset + 14), code: 'WORK_SCHEDULE_OVERLAP' },
      ]);
      expect(line.copied.days).toBe(1); // 일요일 밤은 다음 주 일요일로 복사된다
    });

    it('본사 계정은 원본 주에 가려진 직원이 있는 가맹 점포를 복사하지 못한다(Q9)', async () => {
      await prisma.workSchedule.create({
        data: {
          staffMemberId: unconsentedId,
          storeId: franchiseStoreId,
          startAt: at(1, '09:00'),
          endAt: at(1, '13:00'),
          createdBy: bmId,
        },
      });
      for (const res of [
        await asAdmin(
          'get',
          `/work-schedules/copy-last-week?storeId=${franchiseStoreId}&weekStart=${weekStart}`,
        ),
        await asAdmin('post', '/work-schedules/copy-last-week', {
          storeId: franchiseStoreId,
          weekStart,
        }),
      ]) {
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({
          code: 'WORK_SCHEDULE_COPY_HIDDEN_STAFF',
        });
      }
    });

    it('weekStart 가 월요일이 아니면 400, 범위 밖 점포는 404', async () => {
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/copy-last-week?storeId=${directStoreId}&weekStart=${day(mondayOffset + 1)}`,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/copy-last-week?storeId=2147483647&weekStart=${weekStart}`,
          )
        ).status,
      ).toBe(404);
    });
  });

  describe('변경 이력 GET /work-schedules/histories (#608)', () => {
    type HistoryBody = {
      total: number;
      items: {
        changeType: string;
        staffMemberId: number;
        changedBy: { adminAccountId: number };
        before: { workDate: string; startTime: string } | null;
        after: { workDate: string; startTime: string } | null;
      }[];
    };

    it('등록 · 수정 · 삭제 이력을 새것부터, 변경 전후 값 · 주체와 함께', async () => {
      const created = await post(direct2Id, day(70), '09:00', '13:00');
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      await asAdmin('patch', `/work-schedules/${id}`, {
        workDate: day(70),
        startTime: '10:00',
        endTime: '14:00',
        breakMinutes: 0,
      });
      await asAdmin('delete', `/work-schedules/${id}`);
      const res = await asAdmin(
        'get',
        // 한국 자정 앞뒤에 돌아도 흔들리지 않게 하루씩 여유를 둔다
        `/work-schedules/histories?storeId=${directStoreId}&staffMemberId=${direct2Id}&from=${day(-1)}&to=${day(1)}&pageSize=20`,
      );
      expect(res.status).toBe(200);
      const body = res.body as HistoryBody;
      const mine = body.items.slice(0, 3);
      expect(mine.map((h) => h.changeType)).toEqual([
        'DELETED',
        'UPDATED',
        'CREATED',
      ]);
      expect(mine[0]).toMatchObject({
        before: { workDate: day(70), startTime: '10:00' },
        after: null,
      });
      expect(mine[1]).toMatchObject({
        before: { startTime: '09:00' },
        after: { startTime: '10:00' },
      });
      expect(mine[2]).toMatchObject({
        before: null,
        after: { workDate: day(70) },
      });
      expect(mine.every((h) => h.changedBy.adminAccountId === bmId)).toBe(true);
      expect(body.items.every((h) => h.staffMemberId === direct2Id)).toBe(true);
    });

    it('본사 계정이 가맹 점포를 보면 동의 없는 직원의 이력은 빠지고(동의한 직원 것은 남고), 그 직원을 고르면 404', async () => {
      // 동의한 가맹 직원 — 가림 조건이 동의한 직원까지 지우지 않는지 본다
      // 계약은 오늘 끝난다 — 뒤의 조회 시험(가맹 점포 day(3))에 행으로 섞이지 않게
      const consentedId = await staff(franchiseStoreId, '동의함', {
        endOffset: 0,
      });
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: consentedId },
        select: { accountId: true },
      });
      await prisma.account.update({
        where: { accountId: accountId! },
        data: {
          isHqSharingConsented: true,
          hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
          hqSharingAgreedAt: new Date(),
        },
      });
      const shown = await prisma.workSchedule.create({
        data: {
          staffMemberId: consentedId,
          storeId: franchiseStoreId,
          startAt: new Date(addDays(today, 81).getTime()),
          endAt: new Date(addDays(today, 81).getTime() + 3600_000),
          createdBy: bmId,
        },
      });
      await prisma.workScheduleHistory.create({
        data: {
          workScheduleId: shown.workScheduleId,
          changeType: 'CREATED',
          changedBy: bmId,
        },
      });
      const ws = await prisma.workSchedule.create({
        data: {
          staffMemberId: unconsentedId,
          storeId: franchiseStoreId,
          startAt: new Date(addDays(today, 80).getTime()),
          endAt: new Date(addDays(today, 80).getTime() + 3600_000),
          createdBy: bmId,
        },
      });
      await prisma.workScheduleHistory.create({
        data: {
          workScheduleId: ws.workScheduleId,
          changeType: 'CREATED',
          changedBy: bmId,
        },
      });
      const res = await asAdmin(
        'get',
        `/work-schedules/histories?storeId=${franchiseStoreId}`,
      );
      expect(res.status).toBe(200);
      expect((res.body as HistoryBody).total).toBe(1);
      expect(
        (res.body as HistoryBody).items.map((h) => h.staffMemberId),
      ).toEqual([consentedId]);
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/histories?storeId=${franchiseStoreId}&staffMemberId=${unconsentedId}`,
          )
        ).status,
      ).toBe(404);
    });

    it('페이지당 건수는 20 · 50 · 100 만, 거꾸로 된 기간은 400, 범위 밖 점포 · 없는 직원은 404', async () => {
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/histories?storeId=${directStoreId}&pageSize=30`,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/histories?storeId=${directStoreId}&from=${day(1)}&to=${day(0)}`,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules/histories?storeId=${directStoreId}&staffMemberId=2147483647`,
          )
        ).status,
      ).toBe(404);
      expect(
        (await asAdmin('get', '/work-schedules/histories?storeId=2147483647'))
          .status,
      ).toBe(404);
    });
  });

  describe('파기 배치 (#609)', () => {
    it('생성일로부터 3년이 지난 근무스케줄을 이력과 함께 지우고, 3년째 되는 날 것은 남긴다', async () => {
      const kstMidnight = (d: Date) => new Date(d.getTime() - 9 * 3600_000);
      // 3년 전 오늘 한국 0시 — 남는다. 그 1초 전 — 지운다
      // 배치와 같이 addMonths 로 센다 — 2월 29일에도 맞는다
      const threeYearsAgo = addMonths(today, -36);
      const make = async (createdAt: Date, isDeleted = false) => {
        const row = await prisma.workSchedule.create({
          data: {
            staffMemberId: direct2Id,
            storeId: directStoreId,
            startAt: createdAt,
            endAt: new Date(createdAt.getTime() + 2 * 24 * 3600_000),
            createdBy: bmId,
            createdAt,
            isDeleted,
          },
        });
        await prisma.workScheduleHistory.create({
          data: {
            workScheduleId: row.workScheduleId,
            changeType: 'CREATED',
            changedBy: bmId,
          },
        });
        return row.workScheduleId;
      };
      const kept = await make(kstMidnight(threeYearsAgo));
      const gone = await make(
        new Date(kstMidnight(threeYearsAgo).getTime() - 1000),
        true,
      );

      // 지워질 근무스케줄을 가리키는 저장 알림(받는 사람 · 발송 대기 포함)
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: direct2Id },
        select: { accountId: true },
      });
      const notice = await prisma.notification.create({
        data: {
          notificationTarget: 'STAFF',
          templateCode: 'PUSH_SCHEDULE_CHANGED',
          relatedType: 'WORK_SCHEDULE',
          relatedId: gone,
          title: '옛 알림',
          body: '옛 근무',
          notificationRecipients: {
            create: {
              accountId: accountId!,
              notificationDeliveries: { create: { channel: 'PUSH' } },
            },
          },
        },
      });
      const count = await prisma.$transaction((tx) =>
        // 스위트 기준일(today)의 한국 정오로 — 스위트가 한국 자정을 넘겨 돌아도 기준이 움직이지 않게
        purgeExpiredWorkSchedules(tx, new Date(today.getTime() + 3 * 3600_000)),
      );

      expect(count).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.workSchedule.findUnique({
          where: { workScheduleId: gone },
        }),
      ).toBeNull();
      expect(
        await prisma.workScheduleHistory.count({
          where: { workScheduleId: gone },
        }),
      ).toBe(0);
      expect(
        await prisma.workSchedule.findUnique({
          where: { workScheduleId: kept },
        }),
      ).not.toBeNull();
      expect(
        await prisma.notification.findUnique({
          where: { notificationId: notice.notificationId },
        }),
      ).toBeNull();
    });
  });

  describe('저장 알림 (#201)', () => {
    const noticesOf = async (workScheduleId: number) =>
      prisma.notification.findMany({
        where: { relatedType: 'WORK_SCHEDULE', relatedId: workScheduleId },
        include: {
          notificationRecipients: { include: { notificationDeliveries: true } },
        },
        orderBy: { notificationId: 'asc' },
      });

    it('등록 · 수정 · 삭제마다 그 직원에게 알림 하나와 앱 푸시 발송 대기 하나', async () => {
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: direct2Id },
        select: { accountId: true },
      });
      const created = await post(direct2Id, day(40), '09:00', '13:00');
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      await asAdmin('patch', `/work-schedules/${id}`, {
        workDate: day(40),
        startTime: '10:00',
        endTime: '14:00',
        breakMinutes: 0,
      });
      await asAdmin('delete', `/work-schedules/${id}`);

      const notices = await noticesOf(id);
      expect(notices).toHaveLength(3);
      expect(notices.map((n) => n.body)).toEqual([
        expect.stringMatching(/ 09:00~13:00 추가\n/),
        expect.stringMatching(/ 09:00~13:00 → 10:00~14:00\n/),
        expect.stringMatching(/ 10:00~14:00 삭제\n/),
      ]);
      expect(notices[0].title).toBe('근무스케줄 안내');
      for (const n of notices) {
        expect(n.notificationTarget).toBe('STAFF');
        expect(n.notificationRecipients).toHaveLength(1);
        expect(n.notificationRecipients[0].accountId).toBe(accountId);
        // 메일(WHALEERP-639)은 커밋 뒤라 앱 푸시 발송 대기 뒤에 남는다
        expect(n.notificationRecipients[0].notificationDeliveries).toEqual([
          expect.objectContaining({ channel: 'PUSH', sentAt: null }),
          expect.objectContaining({ channel: 'EMAIL', result: 'SUCCEEDED' }),
        ]);
      }
    });

    it('수신 설정 묶음 근무스케줄을 끈 직원은 알림함에만 — 앱 푸시 발송 대기가 없다(NTF-14)', async () => {
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: direct2Id },
        select: { accountId: true },
      });
      await prisma.notificationPreference.create({
        data: {
          accountId: accountId!,
          preferenceCategory: 'SCHEDULE',
          isEnabled: false,
        },
      });
      const created = await post(direct2Id, day(41), '09:00', '13:00');
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      const [notice] = await noticesOf(id);
      expect(notice.notificationRecipients).toHaveLength(1);
      expect(notice.notificationRecipients[0].notificationDeliveries).toEqual(
        [],
      );
    });

    it('시작 · 종료 · 휴게가 모두 같은 수정은 알림을 만들지 않는다(이력은 남는다)', async () => {
      const created = await post(direct2Id, day(43), '09:00', '13:00', 30);
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      const res = await asAdmin('patch', `/work-schedules/${id}`, {
        workDate: day(43),
        startTime: '09:00',
        endTime: '13:00',
        breakMinutes: 30,
      });
      expect(res.status).toBe(200);
      expect(await noticesOf(id)).toHaveLength(1); // 등록 알림만
      expect(
        await prisma.workScheduleHistory.count({
          where: { workScheduleId: id },
        }),
      ).toBe(2);
    });

    it('실패한 저장(겹침 409)은 알림을 남기지 않는다', async () => {
      expect((await post(direct2Id, day(42), '09:00', '13:00')).status).toBe(
        201,
      );
      const before = await prisma.notification.count({
        where: { relatedType: 'WORK_SCHEDULE' },
      });
      expect((await post(direct2Id, day(42), '10:00', '11:00')).status).toBe(
        409,
      );
      expect(
        await prisma.notification.count({
          where: { relatedType: 'WORK_SCHEDULE' },
        }),
      ).toBe(before);
    });
  });

  describe('근무스케줄 변경 메일 (WHALEERP-639)', () => {
    // 날짜는 다른 시험이 쓰지 않는 100일 뒤부터다. 「지난 주 복사」는 오늘 +60~66 의 월요일(mondayOffset)을 기준으로 같은
    // 직원(directId)의 근무를 원본 주 월 · 수(+53~61)와 복사본 월 · 수(+60~68)에 넣어, 요일에 따라 day(60) · day(62) 와
    // 겹쳐 409 가 났다(2026-11-05, 목요일에 재현). 그 시험의 +74~86 은 direct2Id 미리보기라 이 직원과 상관없다.
    /** 그 근무스케줄 알림들의 EMAIL 발송 이력 */
    const mailDeliveriesOf = (workScheduleId: number) =>
      prisma.notificationDelivery.findMany({
        where: {
          channel: 'EMAIL',
          notificationRecipient: {
            notification: {
              relatedType: 'WORK_SCHEDULE',
              relatedId: workScheduleId,
            },
          },
        },
        orderBy: { notificationDeliveryId: 'asc' },
      });
    const emailOf = async (staffMemberId: number) =>
      (
        await prisma.staffMember.findUniqueOrThrow({
          where: { staffMemberId },
          select: { account: { select: { email: true } } },
        })
      ).account!.email!;
    beforeEach(() => sendMail.mockClear());

    it('등록 · 수정 · 삭제마다 계정 이메일로 한 통 — 근무 탭 버튼, EMAIL 발송 이력 · 메일 발송 이력', async () => {
      const to = await emailOf(directId);
      // 앞 시험의 저장도 이 직원에게 메일을 보냈다 — 이 시험 것만 센다
      const since = new Date();
      const created = await post(directId, day(100), '09:00', '13:00');
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      await asAdmin('patch', `/work-schedules/${id}`, {
        workDate: day(100),
        startTime: '10:00',
        endTime: '14:00',
        breakMinutes: 0,
      });
      await asAdmin('delete', `/work-schedules/${id}`);

      expect(sendMail).toHaveBeenCalledTimes(3);
      const sent = sendMail.mock.calls.map(
        ([m]) => m as { to: string; subject: string; text: string },
      );
      for (const m of sent) {
        expect(m.to).toBe(to);
        expect(m.subject).toBe('[WHALE ERP] 근무스케줄 안내');
        expect(m.text).toContain(
          '근무스케줄 DIRECT 근무스케줄이 등록 · 변경되었습니다.',
        );
        expect(m.text).toContain('https://staff.e2e.test/work');
      }
      expect(sent.map((m) => m.text)).toEqual([
        expect.stringMatching(/- 내용: .* 09:00~13:00 추가\n/),
        expect.stringMatching(/ 09:00~13:00 → 10:00~14:00\n/),
        expect.stringMatching(/ 10:00~14:00 삭제\n/),
      ]);
      const deliveries = await mailDeliveriesOf(id);
      expect(deliveries).toHaveLength(3);
      for (const row of deliveries) {
        expect(row.result).toBe('SUCCEEDED');
        expect(row.sentAt).toBeInstanceOf(Date);
      }
      expect(
        await prisma.mailSendLog.count({
          where: {
            toEmail: to,
            mailTypeCode: 'EMAIL_SCHEDULE_CHANGED',
            result: 'SUCCEEDED',
            sentAt: { gte: since },
          },
        }),
      ).toBe(3);
    });

    it('일괄 등록은 직원마다 한 통 — 같은 직원의 쪼갠 근무는 한 통에 묶는다', async () => {
      // 계약이 오늘+10 에 끝나는 직원도 받는 날(오늘+9)
      const res = await asAdmin('post', '/work-schedules/bulk', {
        workDate: day(9),
        rows: [
          {
            staffMemberId: directId,
            startTime: '09:00',
            endTime: '12:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: endingId,
            startTime: '09:00',
            endTime: '12:00',
            breakMinutes: 0,
          },
          {
            staffMemberId: directId,
            startTime: '17:00',
            endTime: '20:00',
            breakMinutes: 0,
          },
        ],
      });
      expect(res.status).toBe(201);
      expect((res.body as { failed: unknown[] }).failed).toEqual([]);
      // 일괄 등록은 메일을 기다리지 않고 응답한다 — 두 통이 나갈 때까지 기다린다
      for (let i = 0; i < 50 && sendMail.mock.calls.length < 2; i += 1)
        await new Promise((r) => setTimeout(r, 20));
      expect(sendMail).toHaveBeenCalledTimes(2);
      const byTo = new Map(
        sendMail.mock.calls.map(([m]) => {
          const { to, text } = m as { to: string; text: string };
          return [to, text];
        }),
      );
      expect(byTo.get(await emailOf(directId))).toMatch(
        / 09:00~12:00 추가, .* 17:00~20:00 추가\n/,
      );
      expect(byTo.has(await emailOf(endingId))).toBe(true);
    });

    it('SMTP 가 실패해도 저장은 되고, EMAIL 발송 이력은 FAILED(sent_at 없음)', async () => {
      sendMail.mockRejectedValueOnce(
        Object.assign(new Error('smtp down'), { code: 'ECONNECTION' }),
      );
      const created = await post(directId, day(102), '09:00', '13:00');
      expect(created.status).toBe(201);
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      expect(await mailDeliveriesOf(id)).toEqual([
        expect.objectContaining({ result: 'FAILED', sentAt: null }),
      ]);
    });

    it('수신 설정 묶음 근무스케줄을 끈 직원에게는 메일도 없다 — 알림함 줄은 남는다', async () => {
      const { accountId } = await prisma.staffMember.findUniqueOrThrow({
        where: { staffMemberId: direct2Id },
        select: { accountId: true },
      });
      await prisma.notificationPreference.upsert({
        where: {
          accountId_preferenceCategory: {
            accountId: accountId!,
            preferenceCategory: 'SCHEDULE',
          },
        },
        create: {
          accountId: accountId!,
          preferenceCategory: 'SCHEDULE',
          isEnabled: false,
        },
        update: { isEnabled: false },
      });
      const created = await post(direct2Id, day(44), '09:00', '13:00');
      expect(created.status).toBe(201);
      const id = (created.body as { workScheduleId: number }).workScheduleId;
      expect(sendMail).not.toHaveBeenCalled();
      expect(await mailDeliveriesOf(id)).toEqual([]);
      expect(
        await prisma.notification.count({
          where: { relatedType: 'WORK_SCHEDULE', relatedId: id },
        }),
      ).toBe(1);
    });
  });

  describe('조회 GET /work-schedules (주간 · 월간)', () => {
    type Roster = {
      staffMemberId: number | null;
      isMasked: boolean;
      schedulableDates: string[];
    };
    type ListBody = {
      staff: Roster[];
      items: {
        workScheduleId: number;
        staffMemberId: number;
        workDate: string;
      }[];
      days: { workDate: string; headcount: number; coverage: number[] }[];
    };

    it('받을 수 있는 직원만 행으로, 날마다 받을 수 있는 날짜와 근무스케줄 · 인원을 준다', async () => {
      // day(30) 하루: 직영하나 09:00-13:00 · 직영둘 12:00-14:00
      expect((await post(directId, day(30), '09:00', '13:00')).status).toBe(
        201,
      );
      expect((await post(direct2Id, day(30), '12:00', '14:00')).status).toBe(
        201,
      );
      const res = await asAdmin(
        'get',
        `/work-schedules?storeId=${directStoreId}&from=${day(29)}&to=${day(31)}`,
      );
      expect(res.status).toBe(200);
      const body = res.body as ListBody;
      const ids = body.staff.map((r) => r.staffMemberId);
      // 가입 전 · 날인 전 종료 · 계약 끝 · 퇴직일 뒤 · 대체로 종료는 그 기간에 행이 없다
      expect(ids.sort()).toEqual([directId, direct2Id].sort());
      expect(body.staff[0].schedulableDates).toEqual([
        day(29),
        day(30),
        day(31),
      ]);
      expect(body.items.filter((i) => i.workDate === day(30))).toHaveLength(2);
      const d30 = body.days.find((d) => d.workDate === day(30))!;
      expect(d30.headcount).toBe(2);
      expect(d30.coverage).toHaveLength(48);
      expect(d30.coverage[18]).toBe(1); // 09:00
      expect(d30.coverage[24]).toBe(2); // 12:00
      expect(d30.coverage[27]).toBe(1); // 13:30
      expect(d30.coverage[28]).toBe(0); // 14:00
    });

    it('본사가 가맹 점포를 보면 동의 없는 직원은 행을 두되 비우고, 근무스케줄은 내지 않고 인원에는 센다(ATT-30)', async () => {
      // 본사는 등록하지 못하므로 DB 에 직접 넣는다
      const { contractId } = await prisma.contract.findFirstOrThrow({
        where: { staffMemberId: unconsentedId },
      });
      const startAt = new Date(
        addDays(today, 3).getTime() - 9 * 3600_000 + 10 * 3600_000,
      ); // 10:00 KST
      await prisma.workSchedule.create({
        data: {
          staffMemberId: unconsentedId,
          storeId: franchiseStoreId,
          startAt,
          endAt: new Date(startAt.getTime() + 2 * 3600_000),
          sourceContractId: contractId,
          createdBy: bmId,
        },
      });
      const res = await asAdmin(
        'get',
        `/work-schedules?storeId=${franchiseStoreId}&from=${day(3)}&to=${day(3)}`,
      );
      expect(res.status).toBe(200);
      const body = res.body as ListBody;
      expect(body.staff).toEqual([
        expect.objectContaining({
          staffMemberId: null,
          name: null,
          isMasked: true,
          schedulableDates: [day(3)],
        }),
      ]);
      expect(body.items).toEqual([]);
      expect(body.days[0].headcount).toBe(1);
      expect(body.days[0].coverage[20]).toBe(1); // 10:00
    });

    it('자정을 넘는 근무는 다음 날 새벽 칸에도 세고, 막대 · 인원 수는 시작한 날로(Q4)', async () => {
      expect((await post(directId, day(35), '22:00', '02:00')).status).toBe(
        201,
      );
      const next = (
        await asAdmin(
          'get',
          `/work-schedules?storeId=${directStoreId}&from=${day(36)}&to=${day(36)}`,
        )
      ).body as ListBody;
      expect(next.items).toEqual([]);
      expect(next.days[0].headcount).toBe(0);
      expect(next.days[0].coverage.slice(0, 5)).toEqual([1, 1, 1, 1, 0]);
      const start = (
        await asAdmin(
          'get',
          `/work-schedules?storeId=${directStoreId}&from=${day(35)}&to=${day(35)}`,
        )
      ).body as ListBody;
      expect(start.items).toHaveLength(1);
      expect(start.days[0].headcount).toBe(1);
      expect(start.days[0].coverage[44]).toBe(1);
    });

    it('43일 · 거꾸로 된 기간은 400, 범위 밖 점포는 404', async () => {
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules?storeId=${directStoreId}&from=${day(0)}&to=${day(42)}`,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules?storeId=${directStoreId}&from=${day(1)}&to=${day(0)}`,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await asAdmin(
            'get',
            `/work-schedules?storeId=2147483647&from=${day(0)}&to=${day(6)}`,
          )
        ).status,
      ).toBe(404);
    });
  });
  describe('폐점 점포 (WHALEERP-614)', () => {
    let closedStaffId: number;
    let existingId: number;
    const mondayAhead = (() => {
      for (let i = 70; i < 77; i += 1)
        if (addDays(today, i).getUTCDay() === 1) return day(i);
      return day(70);
    })();
    const closedCode = { code: 'WORK_SCHEDULE_STORE_CLOSED' };

    beforeAll(async () => {
      // 영업 중에 근무스케줄 하나를 넣어 두고 폐점한다 — 이미 있는 것의 조회 · 수정 · 삭제는 된다
      ({ storeId: closedStoreId } = await prisma.store.create({
        data: {
          storeCode: `ST${randomInt(100_000, 999_999)}`,
          bpCodeId,
          storeTypeCode: 'DIRECT',
          name: '근무스케줄 폐점',
          storeStatusCode: 'OPERATING',
        },
      }));
      closedStaffId = await staff(closedStoreId, '폐점직원');
      const res = await post(closedStaffId, day(3), '09:00', '13:00');
      expect(res.status).toBe(201);
      existingId = (res.body as { workScheduleId: number }).workScheduleId;
      await prisma.store.update({
        where: { storeId: closedStoreId },
        data: { storeStatusCode: 'CLOSED' },
      });
    });

    it('등록 · 일괄 · 지난 주 복사(미리보기 포함)는 400 WORK_SCHEDULE_STORE_CLOSED', async () => {
      const one = await post(closedStaffId, day(4), '09:00', '13:00');
      expect(one.status).toBe(400);
      expect(one.body).toMatchObject(closedCode);

      const bulk = await asAdmin('post', '/work-schedules/bulk', {
        workDate: day(4),
        rows: [
          {
            staffMemberId: closedStaffId,
            startTime: '09:00',
            endTime: '13:00',
            breakMinutes: 0,
          },
        ],
      });
      expect(bulk.status).toBe(201);
      expect(bulk.body).toMatchObject({
        created: [],
        failed: [{ index: 0, statusCode: 400, ...closedCode }],
      });

      const preview = await asAdmin(
        'get',
        `/work-schedules/copy-last-week?storeId=${closedStoreId}&weekStart=${mondayAhead}`,
      );
      expect(preview.status).toBe(400);
      expect(preview.body).toMatchObject(closedCode);
      const copy = await asAdmin('post', '/work-schedules/copy-last-week', {
        storeId: closedStoreId,
        weekStart: mondayAhead,
      });
      expect(copy.status).toBe(400);
      expect(copy.body).toMatchObject(closedCode);

      expect(
        await prisma.workSchedule.count({ where: { storeId: closedStoreId } }),
      ).toBe(1);
    });

    it('미운영 점포도 등록 · 일괄 · 지난 주 복사(미리보기 포함)는 400 WORK_SCHEDULE_STORE_NOT_OPERATING(WHALEERP-723)', async () => {
      await prisma.store.update({
        where: { storeId: closedStoreId },
        data: { storeStatusCode: 'NOT_OPERATING' },
      });
      try {
        const notOperating = {
          code: 'WORK_SCHEDULE_STORE_NOT_OPERATING',
          message: '미운영 점포는 근무스케줄을 등록할 수 없습니다.',
        };
        const one = await post(closedStaffId, day(4), '09:00', '13:00');
        expect(one.status).toBe(400);
        expect(one.body).toMatchObject(notOperating);
        const bulk = await asAdmin('post', '/work-schedules/bulk', {
          workDate: day(4),
          rows: [
            {
              staffMemberId: closedStaffId,
              startTime: '09:00',
              endTime: '13:00',
              breakMinutes: 0,
            },
          ],
        });
        expect(bulk.status).toBe(201);
        expect(bulk.body).toMatchObject({
          created: [],
          failed: [{ index: 0, statusCode: 400, ...notOperating }],
        });
        const preview = await asAdmin(
          'get',
          `/work-schedules/copy-last-week?storeId=${closedStoreId}&weekStart=${mondayAhead}`,
        );
        expect(preview.status).toBe(400);
        expect(preview.body).toMatchObject(notOperating);
        const copy = await asAdmin('post', '/work-schedules/copy-last-week', {
          storeId: closedStoreId,
          weekStart: mondayAhead,
        });
        expect(copy.status).toBe(400);
        expect(copy.body).toMatchObject(notOperating);
        expect(
          await prisma.workSchedule.count({
            where: { storeId: closedStoreId },
          }),
        ).toBe(1);
      } finally {
        await prisma.store.update({
          where: { storeId: closedStoreId },
          data: { storeStatusCode: 'CLOSED' },
        });
      }
    });

    it('이미 있는 근무스케줄의 조회 · 변경 이력 · 수정 · 삭제는 된다', async () => {
      const list = await asAdmin(
        'get',
        `/work-schedules?storeId=${closedStoreId}&from=${day(3)}&to=${day(3)}`,
      );
      expect(list.status).toBe(200);
      expect((list.body as { items: unknown[] }).items).toHaveLength(1);
      const histories = await asAdmin(
        'get',
        `/work-schedules/histories?storeId=${closedStoreId}`,
      );
      expect(histories.status).toBe(200);

      const edited = await asAdmin('patch', `/work-schedules/${existingId}`, {
        workDate: day(3),
        startTime: '10:00',
        endTime: '13:00',
        breakMinutes: 0,
      });
      expect(edited.status).toBe(200);
      expect(
        (await asAdmin('delete', `/work-schedules/${existingId}`)).status,
      ).toBe(200);
    });
  });

  describe('업무 범위와 토큰 (#206)', () => {
    /**
     * 가맹관리자 — 매핑으로 가맹 점포 하나만 관리한다. 본사 역할(BP 관리자)이면 범위 밖 점포를 「유형 모름」으로 한 번 더
     * 가려(404) 범위 필터가 빠져도 시험이 통과하므로, 가림이 없는 역할로 범위 필터만 본다
     */
    let faId: number;
    let otherStaffId: number;
    let otherScheduleId: number;
    let staffAccountId: number;
    const as = async (
      token: string,
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      body?: object,
    ) => {
      const req = request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${token}`);
      return body === undefined ? req : req.send(body);
    };
    const fields = (staffMemberId?: number) => ({
      ...(staffMemberId === undefined ? {} : { staffMemberId }),
      workDate: day(5),
      startTime: '09:00',
      endTime: '12:00',
      breakMinutes: 0,
    });
    const mondayAhead = (() => {
      for (let i = 84; i < 91; i += 1)
        if (addDays(today, i).getUTCDay() === 1) return day(i);
      return day(84);
    })();

    beforeAll(async () => {
      // 매핑 밖 가맹 점포 — 전체 점포 BP 마스터가 본사 제공 동의한 그 점포 직원에게 근무스케줄을 하나 넣어 둔다
      ({ storeId: otherStoreId } = await prisma.store.create({
        data: {
          storeCode: `ST${randomInt(100_000, 999_999)}`,
          bpCodeId,
          storeTypeCode: 'FRANCHISE',
          name: '근무스케줄 매핑 밖',
          storeStatusCode: 'OPERATING',
        },
      }));
      otherStaffId = await staff(otherStoreId, '매핑밖');
      await prisma.account.updateMany({
        where: { staffMembers: { some: { staffMemberId: otherStaffId } } },
        data: {
          isHqSharingConsented: true,
          hqSharingConsentVersion: HQ_SHARING_CONSENT_VERSION,
          hqSharingAgreedAt: new Date(),
        },
      });
      const res = await post(otherStaffId, day(5), '09:00', '12:00');
      expect(res.status).toBe(201);
      otherScheduleId = (res.body as { workScheduleId: number }).workScheduleId;

      const roleGroup = await prisma.roleGroup.findFirstOrThrow({
        where: { roleCode: 'BM000001' },
      });
      ({ adminAccountId: faId } = await prisma.adminAccount.create({
        data: {
          loginId: `schfa${randomInt(100_000, 999_999)}`,
          bpCodeId,
          passwordHash: '!',
          roleTypeCode: 'FA',
          roleGroupId: roleGroup.roleGroupId,
          joinPathCode: 'PLATFORM_REGISTERED',
          isAllStores: false,
          accountStatusCode: 'ACTIVE',
        },
      }));
      await prisma.adminStoreMapping.create({
        data: { adminAccountId: faId, storeId: franchiseStoreId },
      });

      // 직영하나는 가입을 마친 직원이라 계정이 있다
      staffAccountId = (
        await prisma.staffMember.findUniqueOrThrow({
          where: { staffMemberId: directId },
          select: { accountId: true },
        })
      ).accountId!;
    });

    afterAll(async () => {
      await prisma.authSession.deleteMany({
        where: { accountId: staffAccountId },
      });
      await prisma.adminSession.deleteMany({ where: { adminAccountId: faId } });
      await prisma.adminStoreMapping.deleteMany({
        where: { adminAccountId: faId },
      });
      await prisma.adminAccount.deleteMany({ where: { adminAccountId: faId } });
    });

    it('매핑 관리자는 매핑된 점포만 — 매핑 밖 점포의 조회 · 선택지 · 이력 · 복사 미리보기는 404', async () => {
      const token = await adminToken(faId);
      const reads = (storeId: number) => [
        `/work-schedules?storeId=${storeId}&from=${day(5)}&to=${day(5)}`,
        `/work-schedules/assignable-staff?storeId=${storeId}&workDate=${day(5)}`,
        `/work-schedules/histories?storeId=${storeId}`,
        `/work-schedules/copy-last-week?storeId=${storeId}&weekStart=${mondayAhead}`,
      ];
      for (const path of reads(franchiseStoreId))
        expect([path, (await as(token, 'get', path)).status]).toEqual([
          path,
          200,
        ]);
      for (const path of reads(otherStoreId!))
        expect([path, (await as(token, 'get', path)).status]).toEqual([
          path,
          404,
        ]);
    });

    it('매핑 밖 직원의 기본값 · 등록 · 일괄 줄, 매핑 밖 근무스케줄의 수정 · 삭제는 404 이고 아무것도 바뀌지 않는다', async () => {
      const token = await adminToken(faId);
      const before = await prisma.workSchedule.findUniqueOrThrow({
        where: { workScheduleId: otherScheduleId },
      });
      const historyCount = () =>
        prisma.workScheduleHistory.count({
          where: { workScheduleId: otherScheduleId },
        });
      const histories = await historyCount();

      expect(
        (
          await as(
            token,
            'get',
            `/work-schedules/defaults?staffMemberId=${otherStaffId}&workDate=${day(5)}`,
          )
        ).status,
      ).toBe(404);
      expect(
        (await as(token, 'post', '/work-schedules', fields(otherStaffId)))
          .status,
      ).toBe(404);
      const bulk = await as(token, 'post', '/work-schedules/bulk', {
        workDate: day(6),
        rows: [
          {
            staffMemberId: otherStaffId,
            startTime: '09:00',
            endTime: '12:00',
            breakMinutes: 0,
          },
        ],
      });
      expect(bulk.status).toBe(201);
      expect(bulk.body).toMatchObject({
        created: [],
        failed: [{ index: 0, statusCode: 404 }],
      });
      expect(
        (
          await as(token, 'patch', `/work-schedules/${otherScheduleId}`, {
            ...fields(),
            startTime: '10:00',
          })
        ).status,
      ).toBe(404);
      expect(
        (await as(token, 'delete', `/work-schedules/${otherScheduleId}`))
          .status,
      ).toBe(404);

      expect(
        await prisma.workSchedule.findUniqueOrThrow({
          where: { workScheduleId: otherScheduleId },
        }),
      ).toEqual(before);
      expect(await historyCount()).toBe(histories);
      expect(
        await prisma.workSchedule.count({
          where: { staffMemberId: otherStaffId, isDeleted: false },
        }),
      ).toBe(1);
    });

    it('직원 앱 토큰은 조회 · 등록 · 수정 · 삭제 모두 403', async () => {
      const account = await prisma.account.findUniqueOrThrow({
        where: { accountId: staffAccountId },
      });
      const { authSessionId } = await app
        .get(AuthSessionService)
        .issue({ accountId: staffAccountId });
      const token = await app.get(JwtService).signAsync({
        sub: staffAccountId,
        type: 'account',
        email: account.email,
        typ: 'access',
        sid: authSessionId,
      });
      const mine = await post(directId, day(7), '09:00', '12:00');
      expect(mine.status).toBe(201);
      const mineId = (mine.body as { workScheduleId: number }).workScheduleId;

      const calls = [
        as(
          token,
          'get',
          `/work-schedules?storeId=${directStoreId}&from=${day(7)}&to=${day(7)}`,
        ),
        as(token, 'post', '/work-schedules', {
          ...fields(directId),
          workDate: day(8),
        }),
        as(token, 'patch', `/work-schedules/${mineId}`, {
          ...fields(),
          workDate: day(7),
          startTime: '10:00',
        }),
        as(token, 'delete', `/work-schedules/${mineId}`),
      ];
      for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
      expect(
        await prisma.workSchedule.findUniqueOrThrow({
          where: { workScheduleId: mineId },
        }),
      ).toMatchObject({
        isDeleted: false,
        startAt: new Date((mine.body as { startAt: string }).startAt),
      });
    });
  });

  describe('직원 앱 월 조회 GET /me/work-schedules (#205)', () => {
    let accountId: number;
    let token: string;
    /** 같은 계정의 퇴직한 다른 직원 레코드 */
    let retiredRecordId: number;
    // 다른 시험이 쓰는 가장 늦은 날짜(오늘 +102, 근무스케줄 변경 메일)와 겹치지 않는 달 — 오늘 +150 이 든 달이라
    // 그 달 1일은 +120 이후, 앞달 말일(lastOfPrev)은 +119 이후다
    const base = addDays(today, 150);
    const month = iso(base).slice(0, 7);
    const ymd = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
    const firstOfMonth = new Date(`${month}-01T00:00:00.000Z`);
    const lastOfMonth = iso(addDays(addMonths(firstOfMonth, 1), -1));
    const lastOfPrev = iso(addDays(firstOfMonth, -1));
    const mine = (query: string, t = token) =>
      request(app.getHttpServer())
        .get(`/me/work-schedules?${query}`)
        .set('Authorization', `Bearer ${t}`);

    beforeAll(async () => {
      accountId = (
        await prisma.staffMember.findUniqueOrThrow({
          where: { staffMemberId: directId },
          select: { accountId: true },
        })
      ).accountId!;
      const account = await prisma.account.findUniqueOrThrow({
        where: { accountId },
      });
      const { authSessionId } = await app
        .get(AuthSessionService)
        .issue({ accountId });
      token = await app.get(JwtService).signAsync({
        sub: accountId,
        type: 'account',
        email: account.email,
        typ: 'access',
        sid: authSessionId,
      });

      retiredRecordId = await staff(franchiseStoreId, '퇴직함');
      await prisma.staffMember.update({
        where: { staffMemberId: retiredRecordId },
        data: {
          accountId,
          employmentStatus: 'RETIRED',
          retiredDate: addDays(today, -1),
        },
      });

      for (const [workDate, s, e] of [
        [ymd(10), '13:00', '18:00'],
        [ymd(3), '09:00', '12:00'],
        [ymd(10), '09:00', '11:00'],
        [lastOfMonth, '22:00', '02:00'],
        // 앞달 말일 밤에 시작해 1일로 넘어온 근무는 앞달 것이다
        [lastOfPrev, '22:00', '06:00'],
      ])
        expect((await post(directId, workDate, s, e)).status).toBe(201);
      const gone = await post(directId, ymd(20), '09:00', '12:00');
      expect(gone.status).toBe(201);
      expect(
        (
          await asAdmin(
            'delete',
            `/work-schedules/${(gone.body as { workScheduleId: number }).workScheduleId}`,
          )
        ).status,
      ).toBe(200);
      // 다른 사람 것
      expect((await post(direct2Id, ymd(3), '09:00', '12:00')).status).toBe(
        201,
      );
    });

    afterAll(async () => {
      await prisma.authSession.deleteMany({ where: { accountId } });
    });

    it('내 재직 소속의 그 달 근무스케줄을 시작순으로 — 지운 것 · 앞달에 시작한 것은 빠진다', async () => {
      const res = await mine(`staffMemberId=${directId}&month=${month}`);
      expect(res.status).toBe(200);
      const items = (
        res.body as {
          items: {
            workDate: string;
            startTime: string;
            endTime: string;
            breakMinutes: number;
            storeId: number;
            staffMemberId: number;
          }[];
        }
      ).items;
      expect(items.map((i) => [i.workDate, i.startTime, i.endTime])).toEqual([
        [ymd(3), '09:00', '12:00'],
        [ymd(10), '09:00', '11:00'],
        [ymd(10), '13:00', '18:00'],
        [lastOfMonth, '22:00', '02:00'],
      ]);
      expect(items[0]).toMatchObject({
        staffMemberId: directId,
        storeId: directStoreId,
        breakMinutes: 0,
      });
    });

    it('남의 · 퇴직한 · 없는 소속은 같은 404, 형식이 틀리면 400, 관리자 토큰은 403', async () => {
      for (const id of [direct2Id, retiredRecordId, 2147483647]) {
        const res = await mine(`staffMemberId=${id}&month=${month}`);
        expect([id, res.status]).toEqual([id, 404]);
        expect(res.body).toMatchObject({ message: '소속을 찾을 수 없습니다.' });
      }
      for (const query of [
        `staffMemberId=${directId}&month=2026-13`,
        `staffMemberId=${directId}&month=2026-1`,
        `staffMemberId=${directId}&month=0050-01`,
        `staffMemberId=abc&month=${month}`,
        `month=${month}`,
      ])
        expect([query, (await mine(query)).status]).toEqual([query, 400]);
      expect(
        (
          await mine(
            `staffMemberId=${directId}&month=${month}`,
            await adminToken(),
          )
        ).status,
      ).toBe(403);
    });
  });
});
