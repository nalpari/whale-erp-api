import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { RetirementService } from './retirement.service';

// 규칙의 경계만 목으로 본다. 여러 표에 걸친 정리(스케줄 · TO-DO · 계약)는 test/staff-retirement.e2e-spec.ts 가
// 실제 DB 로 본다. 이 파일은 DB 없이 `pnpm test` 에서 도는 회귀 그물이다.
describe('RetirementService', () => {
  // 한국 2026-10-08 12:00
  const now = new Date('2026-10-08T03:00:00Z');
  const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

  let service: RetirementService;
  /** 퇴직 확정(정리)은 e2e 가 본다. 여기서는 불렸는지만 본다. */
  let finalize: jest.SpyInstance;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    staffMember: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    contractStatusHistory: { findFirst: jest.Mock; createMany: jest.Mock };
    invitation: { updateMany: jest.Mock; updateManyAndReturn: jest.Mock };
    staffMemberRetirementLog: { create: jest.Mock; createMany: jest.Mock };
    contract: {
      findMany: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
      updateManyAndReturn: jest.Mock;
    };
    workSchedule: { count: jest.Mock };
    todoAssignee: { count: jest.Mock };
    attendanceRecord: { findFirst: jest.Mock };
  };

  const staff = (overrides: Record<string, unknown> = {}) => ({
    joinStatus: 'JOINED',
    employmentStatus: 'EMPLOYED',
    retiredDate: null,
    hiredDate: null,
    ...overrides,
  });

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      staffMember: {
        findUnique: jest.fn().mockResolvedValue(staff()),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      // 입사일 다시 채우기(refillHiredDate)가 찾는 체결 완료 이력 — 실제 채우기는 e2e 가 본다
      contractStatusHistory: {
        findFirst: jest.fn().mockResolvedValue(null),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      invitation: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([]),
      },
      staffMemberRetirementLog: {
        create: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      // 보낸(임시저장이 아닌) 계약 수 — 가입 전 레코드가 재직으로 세는지 본다
      contract: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(1),
        // 가입 전 레코드 중 임시저장이 아닌 계약이 있는 직원 — 기본은 모두 있다(재직으로 센다)
        groupBy: jest
          .fn()
          .mockImplementation(
            ({ where }: { where: { staffMemberId: { in: number[] } } }) =>
              Promise.resolve(
                where.staffMemberId.in.map((staffMemberId) => ({
                  staffMemberId,
                })),
              ),
          ),
        updateManyAndReturn: jest.fn().mockResolvedValue([]),
      },
      workSchedule: { count: jest.fn().mockResolvedValue(0) },
      todoAssignee: { count: jest.fn().mockResolvedValue(0) },
      attendanceRecord: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(prisma),
    );
    const module = await Test.createTestingModule({
      providers: [
        RetirementService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(RetirementService);
    finalize = jest
      .spyOn(
        service as unknown as { finalize: () => Promise<boolean> },
        'finalize',
      )
      .mockResolvedValue(true);
  });

  describe('퇴직일 범위', () => {
    it('정확히 3개월 전은 받고, 지난 날짜라 바로 확정한다', async () => {
      await expect(
        service.retire(1, 2, date('2026-07-08'), now),
      ).resolves.toBeUndefined();
      expect(finalize).toHaveBeenCalledTimes(1);
    });

    it('3개월 하고 하루 전은 받지 않는다', async () => {
      await expect(
        service.retire(1, 2, date('2026-07-07'), now),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('미래 날짜는 상한 없이 받는다', async () => {
      await expect(
        service.retire(1, 2, date('2027-12-31'), now),
      ).resolves.toBeUndefined();
    });

    it('입사일과 같은 날은 받고, 앞선 날은 받지 않는다', async () => {
      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ hiredDate: date('2026-10-01') }),
      );

      await expect(
        service.retire(1, 2, date('2026-09-30'), now),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.retire(1, 2, date('2026-10-01'), now),
      ).resolves.toBeUndefined();
    });

    it('입사일이 아직 오지 않았으면(입사 전 퇴직) 입사일보다 앞선 날도 받는다 (WHALEERP-613, 2026-10-22 김민식)', async () => {
      // 시작일이 미래인 계약을 체결해 입사일이 11/01 로 찼지만, 오늘(10/08) 입사 전에 그만둔다
      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ hiredDate: date('2026-11-01') }),
      );

      await expect(
        service.retire(1, 2, date('2026-10-08'), now),
      ).resolves.toBeUndefined();
    });

    it('한국 날짜로 오늘을 정한다 — UTC 로 전날이어도 한국이 다음 날이면 그날이 오늘이다', async () => {
      // UTC 10/07 15:30 = 한국 10/08 00:30. 한국 오늘은 10/08 이라 10/08 퇴직은 지난 날짜가 아니다.
      await service.retire(
        1,
        2,
        date('2026-10-08'),
        new Date('2026-10-07T15:30:00Z'),
      );

      expect(finalize).not.toHaveBeenCalled();
    });
  });

  describe('처리할 수 없는 레코드', () => {
    it('그 점포에 퇴근하지 않은 출근이 있으면 퇴직 처리 · 퇴직일 변경 모두 409 OPEN_CHECK_IN — 먼저 보정으로 닫는다(2026-10-27 재영)', async () => {
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        recordedAt: new Date('2026-10-07T00:30:00Z'),
      });
      const r = await service
        .retire(1, 2, date('2026-10-31'), now)
        .catch((e: ConflictException) => e);
      expect(r).toBeInstanceOf(ConflictException);
      expect((r as ConflictException).getResponse()).toMatchObject({
        code: 'OPEN_CHECK_IN',
        message: expect.stringContaining(
          '10/07 09:30 퇴근하지 않은 출근이 있습니다',
        ) as unknown,
      });
      const where = (
        prisma.attendanceRecord.findFirst.mock.calls[0] as [
          { where: Record<string, unknown> },
        ]
      )[0].where;
      expect(where).toMatchObject({
        staffMemberId: 2,
        kind: 'CHECK_IN',
        attendanceRecordsAsCheckIn: { none: {} },
      });
      expect(prisma.staffMember.update).not.toHaveBeenCalled();
      expect(where.recordedAt).toEqual({ gte: expect.any(Date) as unknown });

      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ retiredDate: date('2026-10-31') }),
      );
      await expect(
        service.changeDate(1, 2, date('2026-11-15'), now),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.staffMemberRetirementLog.create).not.toHaveBeenCalled();
    });

    it('가입 전 레코드도 근로계약서를 받았으면 퇴직 처리한다 — 재직은 계약서를 받을 때부터(CTR-25, 2026-10-19 재영)', async () => {
      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ joinStatus: 'INVITED' }),
      );
      await expect(
        service.retire(1, 2, date('2026-10-31'), now),
      ).resolves.toBeUndefined();
      expect(prisma.contract.count).toHaveBeenCalledWith({
        where: { staffMemberId: 2, status: { not: 'DRAFT' } },
      });
    });

    it('가입한 직원은 계약을 세지 않는다', async () => {
      await service.retire(1, 2, date('2026-10-31'), now);
      expect(prisma.contract.count).not.toHaveBeenCalled();
    });

    it('임시저장 계약만 있는 가입 전 레코드는 재직으로 세지 않아 409', async () => {
      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ joinStatus: 'DRAFT' }),
      );
      prisma.contract.count.mockResolvedValue(0);
      await expect(
        service.retire(1, 2, date('2026-10-31'), now),
      ).rejects.toThrow('작성 중 근로계약만 있는 직원은');
      expect(prisma.staffMember.update).not.toHaveBeenCalled();
    });

    it.each([
      [
        '이미 퇴직',
        { employmentStatus: 'RETIRED', retiredDate: date('2026-09-01') },
      ],
      ['이미 퇴직 예정', { retiredDate: date('2026-10-20') }],
    ])('%s 이면 409', async (_, overrides) => {
      prisma.staffMember.findUnique.mockResolvedValue(staff(overrides));

      await expect(
        service.retire(1, 2, date('2026-10-31'), now),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.staffMember.update).not.toHaveBeenCalled();
    });

    it('없는 직원이면 404', async () => {
      prisma.staffMember.findUnique.mockResolvedValue(null);

      await expect(
        service.retire(1, 2, date('2026-10-31'), now),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('판단 전에 직원 행(FOR NO KEY UPDATE) → 계정 행 순으로 잠근다 — 생년월일 정정 · 세무 정보와 같은 순서, 직원 출근의 외래키 잠금과 부딪히지 않게', async () => {
      prisma.staffMember.findUnique
        .mockResolvedValueOnce({ accountId: 77 })
        .mockResolvedValue(staff());
      await service.retire(1, 2, date('2026-10-31'), now);

      const sql = (i: number) =>
        (prisma.$queryRaw.mock.calls[i] as [string[]])[0].join('?');
      expect(sql(0)).toContain('staff_members');
      expect(sql(0)).toContain('FOR NO KEY UPDATE');
      expect(sql(1)).toContain('accounts');
      expect(sql(1)).toContain('FOR UPDATE');
      // 판단에 쓰는 직원 읽기(두 번째)는 두 잠금 뒤다
      expect(prisma.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        prisma.staffMember.findUnique.mock.invocationCallOrder[1],
      );
    });
  });

  describe('취소 · 변경', () => {
    const scheduled = (retiredDate: string) =>
      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ retiredDate: date(retiredDate) }),
      );

    it('퇴직일이 내일이면 취소할 수 있다', async () => {
      scheduled('2026-10-09');

      await expect(service.cancel(1, 2, now)).resolves.toBeUndefined();
    });

    it('퇴직일이 오늘이면 409 — 퇴직일 전날까지만', async () => {
      scheduled('2026-10-08');

      await expect(service.cancel(1, 2, now)).rejects.toBeInstanceOf(
        ConflictException,
      );
      await expect(
        service.changeDate(1, 2, date('2026-10-20'), now),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('같은 날짜로 바꾸면 409 이고 로그를 남기지 않는다', async () => {
      scheduled('2026-10-20');

      await expect(
        service.changeDate(1, 2, date('2026-10-20'), now),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.staffMemberRetirementLog.create).not.toHaveBeenCalled();
    });

    it('퇴직 예정이 아니면 409', async () => {
      await expect(service.cancel(1, 2, now)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('확정(finalize)', () => {
    it('이미 나간 가입 초대를 무효로 한다 — 퇴직한 뒤 그 링크로 가입 · 날인하지 않게(CTR-25)', async () => {
      finalize.mockRestore();
      const tx = {
        staffMember: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workSchedule: {
          updateManyAndReturn: jest.fn().mockResolvedValue([]),
        },
        todoAssignee: { findMany: jest.fn().mockResolvedValue([]) },
        invitation: { updateMany: jest.fn() },
        contract: { updateManyAndReturn: jest.fn().mockResolvedValue([]) },
        contractStatusHistory: { createMany: jest.fn() },
      };
      await expect(
        (
          service as unknown as {
            finalize: (...a: unknown[]) => Promise<boolean>;
          }
        ).finalize(tx, 2, date('2026-10-07'), { actor: 'SYSTEM' }),
      ).resolves.toBe(true);
      expect(tx.invitation.updateMany).toHaveBeenCalledWith({
        where: { staffMemberId: 2, status: 'SENT' },
        data: { status: 'EXPIRED' },
      });
    });

    it.each(['SYSTEM', 'ADMIN'] as const)(
      '대기 계약 다음에 서명 완료 계약도 종료로 닫고, 확정한 쪽이 %s 여도 이력은 SYSTEM 이다 — SIGNED_ONCE 가 그대로 센다(WHALEERP-820)',
      async (actor) => {
        finalize.mockRestore();
        const tx = {
          staffMember: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          workSchedule: {
            updateManyAndReturn: jest.fn().mockResolvedValue([]),
          },
          todoAssignee: { findMany: jest.fn().mockResolvedValue([]) },
          invitation: { updateMany: jest.fn() },
          contract: {
            updateManyAndReturn: jest
              .fn()
              .mockImplementation(({ where }: { where: { status: string } }) =>
                Promise.resolve(
                  where.status === 'SIGNED' ? [{ contractId: 7 }] : [],
                ),
              ),
          },
          contractStatusHistory: {
            createMany: jest.fn(),
            createManyAndReturn: jest
              .fn()
              .mockResolvedValue([
                { contractId: 7, contractStatusHistoryId: 70 },
              ]),
          },
        };
        await (
          service as unknown as {
            finalize: (...a: unknown[]) => Promise<boolean>;
          }
        ).finalize(
          tx,
          2,
          date('2026-10-07'),
          actor === 'ADMIN'
            ? { actor, adminAccountId: 1 }
            : { actor: 'SYSTEM' },
        );
        const calls = (
          tx.contract.updateManyAndReturn.mock.calls as [
            { where: { status: string } },
          ][]
        ).map(([arg]) => arg.where.status);
        // 서명 완료는 대기 4종 다음, 마지막이다
        expect(calls.at(-1)).toBe('SIGNED');
        expect(tx.contract.updateManyAndReturn).toHaveBeenLastCalledWith({
          where: { staffMemberId: 2, status: 'SIGNED' },
          data: { status: 'ENDED' },
          select: { contractId: true },
        });
        expect(
          tx.contractStatusHistory.createManyAndReturn,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            data: [
              {
                contractId: 7,
                fromStatus: 'SIGNED',
                toStatus: 'ENDED',
                actor: 'SYSTEM',
              },
            ],
          }),
        );
      },
    );
  });

  describe('점포 폐점 일괄 퇴직 retireStore (WHALEERP-648)', () => {
    const closed = date('2026-10-08');
    const run = (closedDate: Date = closed) =>
      service.retireStore(prisma as never, 10, closedDate, 1, now);
    const rows = (...ids: [number, number | null][]) =>
      ids.map(([staff_member_id, account_id]) => ({
        staff_member_id,
        account_id,
      }));
    /** 잠금 쿼리가 돌려줄 직원 행과, 잠근 뒤 읽는 값을 정한다. */
    const members = (
      byId: Record<number, Record<string, unknown>>,
      accounts: Record<number, number | null> = {},
    ) => {
      prisma.$queryRaw.mockResolvedValueOnce(
        rows(
          ...Object.keys(byId).map(
            (id) =>
              [Number(id), accounts[Number(id)] ?? null] as [
                number,
                number | null,
              ],
          ),
        ),
      );
      prisma.staffMember.findMany.mockResolvedValue(
        Object.entries(byId).map(([id, o]) => ({
          staffMemberId: Number(id),
          storeId: 10,
          joinStatus: 'JOINED',
          retiredDate: null,
          ...o,
        })),
      );
    };
    const queries = () =>
      (prisma.$queryRaw.mock.calls as [string[]][]).map(([strings]) =>
        strings.join('?'),
      );
    const zero = {
      retiringStaff: 0,
      pulledForwardStaff: 0,
      draftContracts: 0,
      pendingSendContracts: 0,
      pendingSignatureContracts: 0,
      expiredInvitations: 0,
    };

    it('직원이 없으면 모두 0이고 퇴직 확정도 하지 않는다', async () => {
      await expect(run()).resolves.toEqual(zero);
      expect(finalize).not.toHaveBeenCalled();
    });

    it('잠금 순서 — 그 점포 재직 직원 FOR NO KEY UPDATE(id 오름차순) 다음에 계정 FOR UPDATE(중복 제거, 오름차순)', async () => {
      members({ 2: {}, 3: {}, 4: {} }, { 2: 90, 3: 80, 4: 90 });

      await run();

      const q = queries();
      expect(q).toHaveLength(2);
      expect(q[0]).toContain('staff_members');
      expect(q[0]).toContain("employment_status = 'EMPLOYED'");
      expect(q[0]).toContain('ORDER BY staff_member_id');
      expect(q[0]).toContain('FOR NO KEY UPDATE');
      expect(q[1]).toContain('accounts');
      expect(q[1]).toContain('ORDER BY account_id');
      expect(q[1]).toContain('FOR UPDATE');
      // 계정 id 는 중복 없이 오름차순으로 넘긴다
      const [, ...values] = prisma.$queryRaw.mock.calls[1] as unknown[];
      expect(JSON.stringify(values)).toContain('[80,90]');
      // 점포 id 는 첫 쿼리의 값이다
      expect(
        (prisma.$queryRaw.mock.calls[0] as { values: number[] }[])[1].values,
      ).toEqual([10]);
    });

    it('계정이 있는 직원이 없으면 계정 행은 잠그지 않는다', async () => {
      members({ 2: {} });

      await run();

      expect(queries()).toHaveLength(1);
    });

    it('열린 출근이 있으면 409 OPEN_CHECK_IN 이고 아무것도 바뀌지 않는다', async () => {
      members({ 2: { retiredDate: date('2026-10-20') }, 3: {} });
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        recordedAt: new Date('2026-10-07T01:00:00Z'),
        storeId: 10,
      });

      const error = await run().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        statusCode: 409,
        code: 'OPEN_CHECK_IN',
      });
      // retireStore 도 retireStores 를 거치므로 409 본문에 storeId 가 있다
      expect((error as ConflictException).getResponse()).toMatchObject({
        storeId: 10,
      });
      expect(prisma.staffMember.update).not.toHaveBeenCalled();
      expect(prisma.staffMemberRetirementLog.create).not.toHaveBeenCalled();
      expect(prisma.staffMemberRetirementLog.createMany).not.toHaveBeenCalled();
      expect(prisma.contract.updateManyAndReturn).not.toHaveBeenCalled();
      expect(prisma.invitation.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it('퇴직일이 없으면 폐점일로 저장하고 RETIRE 로그를 남긴다 — 확정은 하지 않는다', async () => {
      members({ 2: {} });

      await expect(run()).resolves.toEqual({ ...zero, retiringStaff: 1 });

      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: { retiredDate: closed },
      });
      expect(prisma.staffMemberRetirementLog.create).not.toHaveBeenCalled();
      expect(prisma.staffMemberRetirementLog.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            action: 'RETIRE',
            retiredDate: closed,
            processedBy: 1,
            processedAt: now,
          }),
        ],
      });
      // 상태는 EMPLOYED 로 남는다 — 다음 날 배치가 확정한다
      expect(finalize).not.toHaveBeenCalled();
      expect(prisma.staffMember.updateMany).not.toHaveBeenCalled();
    });

    it('퇴직일이 폐점일보다 뒤면 앞당긴다 — CANCEL(옛 날짜) + RETIRE(폐점일), 처리 시각 같음', async () => {
      members({ 2: { retiredDate: date('2026-10-20') } });

      await expect(run()).resolves.toEqual({
        ...zero,
        retiringStaff: 1,
        pulledForwardStaff: 1,
      });

      expect(prisma.staffMemberRetirementLog.create).toHaveBeenCalledWith({
        data: {
          staffMemberId: 2,
          action: 'CANCEL',
          retiredDate: date('2026-10-20'),
          processedBy: 1,
          processedAt: now,
        },
      });
      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: { retiredDate: closed },
      });
      expect(prisma.staffMemberRetirementLog.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            action: 'RETIRE',
            retiredDate: closed,
            processedAt: now,
          }),
        ],
      });
      expect(finalize).not.toHaveBeenCalled();
    });

    it.each(['2026-10-08', '2026-10-01'])(
      '퇴직일이 폐점일 이전 · 같은 날(%s)이면 그대로 두고 로그도 남기지 않지만 퇴직될 직원으로는 센다',
      async (iso) => {
        members({ 2: { retiredDate: date(iso) } });

        await expect(run()).resolves.toEqual({ ...zero, retiringStaff: 1 });

        expect(prisma.staffMember.update).not.toHaveBeenCalled();
        expect(prisma.staffMemberRetirementLog.create).not.toHaveBeenCalled();
        expect(
          prisma.staffMemberRetirementLog.createMany,
        ).not.toHaveBeenCalled();
      },
    );

    it('입사일이 폐점일보다 미래여도 폐점일로 정한다 (WHALEERP-613)', async () => {
      members({ 2: { hiredDate: date('2026-11-01') } });

      await expect(run()).resolves.toEqual({ ...zero, retiringStaff: 1 });
      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: { retiredDate: closed },
      });
    });

    it('임시저장만 있는 가입 전 레코드도 퇴직일을 폐점일로 정한다 — 임시저장이 닫혀 재직으로 세지므로 다음 날 배치가 확정한다', async () => {
      members({ 2: { joinStatus: 'DRAFT' }, 3: {} });
      // 2번(가입 전)은 임시저장 아닌 계약이 없다
      prisma.contract.groupBy.mockResolvedValue([]);
      prisma.contract.updateManyAndReturn.mockImplementation(
        ({ where }: { where: { status: string } }) =>
          Promise.resolve(
            where.status === 'DRAFT'
              ? [
                  { contractId: 7, storeId: 10 },
                  { contractId: 8, storeId: 10 },
                ]
              : [],
          ),
      );

      await expect(run()).resolves.toEqual({
        ...zero,
        // 임시저장만 있던 가입 전 레코드(2번)는 퇴직일은 정하지만 세지 않는다 — draftContracts 로 드러난다
        retiringStaff: 1,
        draftContracts: 2,
      });

      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: { retiredDate: closed },
      });
      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 3 },
        data: { retiredDate: closed },
      });
      expect(finalize).not.toHaveBeenCalled();
    });

    it('대기 계약 4종을 그 점포(store_id) 기준으로 종료로 닫고 ADMIN 이력을 남긴다 — 서명 대기와 수정 요청은 한 수로 센다', async () => {
      members({ 2: {} });
      const byStatus: Record<
        string,
        { contractId: number; storeId: number }[]
      > = {
        DRAFT: [{ contractId: 1, storeId: 10 }],
        PENDING_SEND: [
          { contractId: 2, storeId: 10 },
          { contractId: 3, storeId: 10 },
        ],
        PENDING_SIGNATURE: [{ contractId: 4, storeId: 10 }],
        CORRECTION_REQUESTED: [
          { contractId: 5, storeId: 10 },
          { contractId: 6, storeId: 10 },
        ],
      };
      prisma.contract.updateManyAndReturn.mockImplementation(
        ({ where }: { where: { status: string } }) =>
          Promise.resolve(byStatus[where.status] ?? []),
      );

      await expect(run()).resolves.toEqual({
        retiringStaff: 1,
        pulledForwardStaff: 0,
        draftContracts: 1,
        pendingSendContracts: 2,
        pendingSignatureContracts: 3,
        expiredInvitations: 0,
      });

      expect(
        (
          prisma.contract.updateManyAndReturn.mock.calls as [
            { where: unknown; data: unknown },
          ][]
        ).map(([arg]) => [arg.where, arg.data]),
      ).toEqual(
        [
          'DRAFT',
          'PENDING_SEND',
          'PENDING_SIGNATURE',
          'CORRECTION_REQUESTED',
        ].map((status) => [
          { storeId: { in: [10] }, status },
          { status: 'ENDED' },
        ]),
      );
      expect(prisma.contractStatusHistory.createMany).toHaveBeenCalledTimes(4);
      expect(prisma.contractStatusHistory.createMany).toHaveBeenCalledWith({
        data: [
          {
            contractId: 5,
            fromStatus: 'CORRECTION_REQUESTED',
            toStatus: 'ENDED',
            actor: 'ADMIN',
          },
          {
            contractId: 6,
            fromStatus: 'CORRECTION_REQUESTED',
            toStatus: 'ENDED',
            actor: 'ADMIN',
          },
        ],
      });
    });

    it('그 점포 직원 레코드에 나간 SENT 초대를 종류 구분 없이 모두 만료로 바꾼다', async () => {
      members({ 2: {} });
      prisma.invitation.updateManyAndReturn.mockResolvedValue([
        { staffMemberId: 2 },
        { staffMemberId: 2 },
        { staffMemberId: 9 },
      ]);
      // 퇴직 레코드(9)도 그 점포 직원 레코드다
      prisma.staffMember.findMany
        .mockResolvedValueOnce([
          {
            staffMemberId: 2,
            storeId: 10,
            joinStatus: 'JOINED',
            retiredDate: null,
          },
        ])
        .mockResolvedValueOnce([
          { staffMemberId: 2, storeId: 10 },
          { staffMemberId: 9, storeId: 10 },
        ]);

      await expect(run()).resolves.toEqual({
        ...zero,
        retiringStaff: 1,
        expiredInvitations: 3,
      });

      // 점포 매핑 조회는 만료된 초대의 직원 레코드(중복 제거)만 읽는다
      expect(prisma.staffMember.findMany).toHaveBeenLastCalledWith({
        where: { staffMemberId: { in: [2, 9] } },
        select: { staffMemberId: true, storeId: true },
      });
      expect(prisma.invitation.updateManyAndReturn).toHaveBeenCalledWith({
        where: { status: 'SENT', staffMember: { storeId: { in: [10] } } },
        data: { status: 'EXPIRED' },
        select: { staffMemberId: true },
      });
    });

    it('폐점일에 시각이 섞여 들어와도 한국 날짜(00:00Z)로 맞춘다', async () => {
      members({ 2: {} });

      // UTC 10/07 16:30 = 한국 10/08 01:30
      await run(new Date('2026-10-07T16:30:00Z'));

      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: { retiredDate: closed },
      });
    });

    it('실패하면 삼키지 않고 던진다 — 폐점 트랜잭션째 되돌아가게', async () => {
      members({ 2: {} });
      prisma.staffMember.update.mockRejectedValue(new Error('boom'));

      await expect(run()).rejects.toThrow('boom');
    });
  });

  describe('점포 여러 개 폐점 일괄 퇴직 retireStores (WHALEERP-651)', () => {
    const closed = date('2026-10-08');
    const run = (ids: number[]) =>
      service.retireStores(prisma as never, ids, closed, 1, now);
    const zero = {
      retiringStaff: 0,
      pulledForwardStaff: 0,
      draftContracts: 0,
      pendingSendContracts: 0,
      pendingSignatureContracts: 0,
      expiredInvitations: 0,
    };
    /** 직원: [id, store, account, 추가 값] */
    const setup = (
      list: [number, number, number | null, Record<string, unknown>?][],
    ) => {
      prisma.$queryRaw.mockResolvedValueOnce(
        list.map(([staff_member_id, , account_id]) => ({
          staff_member_id,
          account_id,
        })),
      );
      prisma.staffMember.findMany.mockResolvedValue(
        list.map(([staffMemberId, storeId, , o]) => ({
          staffMemberId,
          storeId,
          joinStatus: 'JOINED',
          retiredDate: null,
          ...o,
        })),
      );
    };
    const queries = () =>
      (prisma.$queryRaw.mock.calls as [string[]][]).map(([strings]) =>
        strings.join('?'),
      );
    const totalQueries = () =>
      prisma.$queryRaw.mock.calls.length +
      prisma.attendanceRecord.findFirst.mock.calls.length +
      prisma.contract.updateManyAndReturn.mock.calls.length +
      prisma.invitation.updateManyAndReturn.mock.calls.length +
      prisma.staffMember.findMany.mock.calls.length +
      prisma.contract.groupBy.mock.calls.length;

    it('빈 배열이면 쿼리 없이 byStore {} · total 전부 0', async () => {
      await expect(run([])).resolves.toEqual({ byStore: {}, total: zero });
      expect(totalQueries()).toBe(0);
    });

    it('직원이 없는 점포도 0 칸으로 돌려주고, 중복 id 는 한 번으로 본다', async () => {
      const r = await run([5, 3, 5]);
      expect(r).toEqual({ byStore: { 3: zero, 5: zero }, total: zero });
      expect(
        (prisma.$queryRaw.mock.calls[0] as { values: number[] }[])[1].values,
      ).toEqual([3, 5]);
    });

    it('점포별 · 합계로 센다 — 퇴직일 당김, 계약, 초대', async () => {
      setup([
        [2, 10, null],
        [3, 20, null, { retiredDate: date('2026-10-20') }],
        [4, 20, null, { retiredDate: date('2026-10-01') }],
      ]);
      prisma.contract.updateManyAndReturn.mockImplementation(
        ({ where }: { where: { status: string } }) =>
          Promise.resolve(
            where.status === 'DRAFT'
              ? [
                  { contractId: 1, storeId: 10 },
                  { contractId: 2, storeId: 20 },
                ]
              : where.status === 'CORRECTION_REQUESTED'
                ? [{ contractId: 3, storeId: 20 }]
                : where.status === 'PENDING_SIGNATURE'
                  ? [{ contractId: 4, storeId: 20 }]
                  : [],
          ),
      );
      prisma.invitation.updateManyAndReturn.mockResolvedValue([
        { staffMemberId: 2 },
        { staffMemberId: 9 },
        { staffMemberId: 4 },
      ]);
      prisma.staffMember.findMany
        .mockResolvedValueOnce([
          {
            staffMemberId: 2,
            storeId: 10,
            joinStatus: 'JOINED',
            retiredDate: null,
          },
          {
            staffMemberId: 3,
            storeId: 20,
            joinStatus: 'JOINED',
            retiredDate: date('2026-10-20'),
          },
          {
            staffMemberId: 4,
            storeId: 20,
            joinStatus: 'JOINED',
            retiredDate: date('2026-10-01'),
          },
        ])
        .mockResolvedValueOnce([
          { staffMemberId: 2, storeId: 10 },
          { staffMemberId: 4, storeId: 20 },
          { staffMemberId: 9, storeId: 20 },
        ]);

      const r = await run([10, 20]);

      expect(r.byStore[10]).toEqual({
        ...zero,
        retiringStaff: 1,
        draftContracts: 1,
        expiredInvitations: 1,
      });
      expect(r.byStore[20]).toEqual({
        ...zero,
        retiringStaff: 2,
        pulledForwardStaff: 1,
        draftContracts: 1,
        pendingSignatureContracts: 2,
        expiredInvitations: 2,
      });
      expect(r.total).toEqual({
        retiringStaff: 3,
        pulledForwardStaff: 1,
        draftContracts: 2,
        pendingSendContracts: 0,
        pendingSignatureContracts: 2,
        expiredInvitations: 3,
      });
      expect(finalize).not.toHaveBeenCalled();
    });

    it('잠금은 점포 IN 한 번 · 계정 한 번 — 한 계정이 두 점포에 걸쳐도 계정 id 는 한 번만', async () => {
      setup([
        [2, 10, 90],
        [3, 20, 90],
        [4, 20, 80],
      ]);

      await run([10, 20]);

      const q = queries();
      expect(q).toHaveLength(2);
      expect(q[0]).toContain('store_id IN (');
      expect(q[0]).toContain('ORDER BY staff_member_id');
      expect(q[0]).toContain('FOR NO KEY UPDATE');
      expect(q[1]).toContain('ORDER BY account_id');
      expect(q[1]).toContain('FOR UPDATE');
      const [, ...values] = prisma.$queryRaw.mock.calls[1] as unknown[];
      expect(JSON.stringify(values)).toContain('[80,90]');
    });

    it('열린 출근은 재직 레코드 전체를 한 번에 보고, 있으면 409 본문에 storeId 를 더한다 — 아무것도 바뀌지 않는다', async () => {
      setup([
        [2, 10, null],
        [3, 20, null],
      ]);
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        recordedAt: new Date('2026-10-07T01:00:00Z'),
        storeId: 20,
      });

      const error = await run([10, 20]).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        statusCode: 409,
        code: 'OPEN_CHECK_IN',
        storeId: 20,
      });
      expect(prisma.attendanceRecord.findFirst).toHaveBeenCalledTimes(1);
      expect(
        (
          prisma.attendanceRecord.findFirst.mock.calls[0] as [
            { where: Record<string, unknown> },
          ]
        )[0].where,
      ).toMatchObject({
        staffMemberId: { in: [2, 3] },
        kind: 'CHECK_IN',
        attendanceRecordsAsCheckIn: { none: {} },
      });
      expect(prisma.staffMember.update).not.toHaveBeenCalled();
      expect(prisma.contract.updateManyAndReturn).not.toHaveBeenCalled();
      expect(prisma.invitation.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it('단건 퇴직의 409 본문에는 storeId 를 더하지 않는다', async () => {
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        recordedAt: new Date('2026-10-07T00:30:00Z'),
        storeId: 10,
      });
      const r = await service
        .retire(1, 2, date('2026-10-31'), now)
        .catch((e: ConflictException) => e);
      expect((r as ConflictException).getResponse()).not.toHaveProperty(
        'storeId',
      );
    });

    it('쿼리 수가 점포 수에 비례하지 않는다 — 점포 1개와 3개가 같다 (직원별 schedule 제외)', async () => {
      const count = async (stores: number[]) => {
        jest.clearAllMocks();
        setup(
          stores.map(
            (s, i) => [100 + i, s, 50 + i] as [number, number, number],
          ),
        );
        await run(stores);
        return {
          lock: prisma.$queryRaw.mock.calls.length,
          open: prisma.attendanceRecord.findFirst.mock.calls.length,
          contracts: prisma.contract.updateManyAndReturn.mock.calls.length,
          invitations: prisma.invitation.updateManyAndReturn.mock.calls.length,
        };
      };
      const one = await count([10]);
      const three = await count([10, 20, 30]);
      expect(three).toEqual(one);
      expect(one).toEqual({ lock: 2, open: 1, contracts: 4, invitations: 1 });
    });

    it('임시저장만 있는 가입 전 판정은 직원마다 count 하지 않고 groupBy 한 번', async () => {
      setup([
        [2, 10, null, { joinStatus: 'DRAFT' }],
        [3, 20, null, { joinStatus: 'DRAFT' }],
        [4, 20, null],
      ]);
      prisma.contract.groupBy.mockResolvedValue([{ staffMemberId: 3 }]);

      const r = await run([10, 20]);

      expect(prisma.contract.count).not.toHaveBeenCalled();
      expect(prisma.contract.groupBy).toHaveBeenCalledTimes(1);
      // 2번은 임시저장만 있는 가입 전 — 세지 않지만 퇴직일은 정한다
      expect(r.byStore[10].retiringStaff).toBe(0);
      expect(r.byStore[20].retiringStaff).toBe(2);
      expect(prisma.staffMember.update).toHaveBeenCalledWith({
        where: { staffMemberId: 2 },
        data: { retiredDate: closed },
      });
    });

    it('retireStore 는 retireStores([id]) 의 그 점포 칸과 같다', async () => {
      setup([[2, 10, null, { retiredDate: date('2026-10-20') }]]);
      const viaMany = (await run([10])).byStore[10];
      jest.clearAllMocks();
      setup([[2, 10, null, { retiredDate: date('2026-10-20') }]]);
      const single = await service.retireStore(
        prisma as never,
        10,
        closed,
        1,
        now,
      );
      expect(single).toEqual(viaMany);
    });
  });

  describe('배치 retireDue', () => {
    const due = (...ids: number[]) => {
      const tx = {
        staffMember: {
          findMany: jest.fn().mockResolvedValue(
            ids.map((staffMemberId) => ({
              staffMemberId,
              retiredDate: date('2026-10-07'),
            })),
          ),
        },
      };
      return tx as unknown as Parameters<RetirementService['retireDue']>[0];
    };

    it('직원마다 따로 연 트랜잭션에서 확정한다 — 배치 락의 트랜잭션으로는 대상만 고른다', async () => {
      await service.retireDue(due(3, 4), date('2026-10-08'));

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(finalize).toHaveBeenCalledTimes(2);
    });

    it('한 명이 실패해도 다음 직원으로 넘어가고, 실패를 직원 ID 와 함께 남긴다', async () => {
      finalize
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce(true);
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.retireDue(due(3, 4), date('2026-10-08')),
      ).resolves.toBe(1);
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining('staffMemberId=3'),
        expect.anything(),
      );
      logged.mockRestore();
    });

    it('이미 누가 확정했으면 세지 않는다', async () => {
      finalize.mockResolvedValue(false);

      await expect(service.retireDue(due(3), date('2026-10-08'))).resolves.toBe(
        0,
      );
    });
  });

  describe('미리 보기', () => {
    it('처리와 같은 날짜 · 상태 검사를 한다', async () => {
      await expect(
        service.preview(2, date('2026-07-07'), now),
      ).rejects.toBeInstanceOf(BadRequestException);

      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ joinStatus: 'DRAFT' }),
      );
      prisma.contract.count.mockResolvedValue(0);
      await expect(
        service.preview(2, date('2026-10-31'), now),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('임시저장 계약도 종료될 계약으로 센다 — 퇴직자에게 이어 쓴 계약서가 가지 않게 (2026-10-12 재영)', async () => {
      prisma.contract.findMany.mockResolvedValue([
        { contractId: 7, status: 'DRAFT' },
      ]);

      await expect(
        service.preview(2, date('2026-10-31'), now),
      ).resolves.toMatchObject({
        contractsToEnd: [{ contractId: 7, status: 'DRAFT' }],
      });
      expect(prisma.contract.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            staffMemberId: 2,
            status: {
              in: [
                'DRAFT',
                'PENDING_SEND',
                'PENDING_SIGNATURE',
                'CORRECTION_REQUESTED',
              ],
            },
          },
        }),
      );
    });

    it('퇴직 예정인 레코드도 볼 수 있다 — 퇴직일 변경 확인창에 쓴다', async () => {
      prisma.staffMember.findUnique.mockResolvedValue(
        staff({ retiredDate: date('2026-10-20') }),
      );

      await expect(
        service.preview(2, date('2026-10-31'), now),
      ).resolves.toEqual({
        schedulesToRemove: 0,
        todosToUnassign: 0,
        contractsToEnd: [],
      });
    });
  });
});
