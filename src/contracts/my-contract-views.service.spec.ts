import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MyContractViewsService } from './my-contract-views.service';

const NOW = new Date('2026-10-21T05:00:00.000Z');
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** 직원 앱 근로계약 목록 · 상세(WHALEERP-610) */
describe('MyContractViewsService', () => {
  let tx: {
    contract: { findMany: jest.Mock; findFirst: jest.Mock };
    store: { findMany: jest.Mock; findUnique: jest.Mock };
    contractDocument: { findMany: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };
  const service = () =>
    new MyContractViewsService(prisma as unknown as PrismaService);

  /** 목록 한 줄 — 기본은 날인을 기다리는 서명 대기 */
  const row = (o: Record<string, unknown> = {}) => ({
    contractId: 41,
    status: 'PENDING_SIGNATURE',
    staffMemberId: 5,
    storeId: 11,
    employmentType: 'PART_TIME',
    contractMethod: 'ELECTRONIC',
    startDate: day('2026-11-01'),
    endDate: null,
    sentAt: new Date('2026-10-20T01:00:00.000Z'),
    signDeadlineAt: new Date('2026-11-19T01:00:00.000Z'),
    contractStatusHistories: [
      {
        toStatus: 'PENDING_SIGNATURE',
        changedAt: new Date('2026-10-20T01:00:00.000Z'),
      },
    ],
    staffMember: {
      employmentStatus: 'EMPLOYED',
      retiredDate: null,
      employmentType: 'FULL_TIME',
    },
    contractsAsPrevious: [],
    // 날인한 적이 있는가 — 서명 완료로 간 이력 수
    _count: { contractStatusHistories: 0 },
    ...o,
  });

  beforeEach(() => {
    tx = {
      contract: { findMany: jest.fn(), findFirst: jest.fn() },
      store: {
        findMany: jest.fn().mockResolvedValue([
          { storeId: 11, name: '웨일 카페 홍대점' },
          { storeId: 12, name: '웨일 카페 합정점' },
        ]),
        findUnique: jest.fn(),
      },
      contractDocument: { findMany: jest.fn().mockResolvedValue([]) },
    };
    prisma = {
      $transaction: jest.fn((work: (t: typeof tx) => unknown) => work(tx)),
    };
  });

  describe('목록', () => {
    it('내 계정에 이어진 직원 레코드의 서명 대기 이후 계약만 읽는다 — 임시저장 · 발송 대기 · 후보 계정 계약과 체결 없이 닫힌 종료는 없다(WHALEERP-800)', async () => {
      tx.contract.findMany.mockResolvedValue([]);
      await expect(service().list(77, NOW)).resolves.toEqual({
        items: [],
        total: 0,
      });
      const [args] = tx.contract.findMany.mock.calls[0] as [
        Prisma.ContractFindManyArgs,
      ];
      expect(args.where).toEqual({
        status: {
          in: [
            'PENDING_SIGNATURE',
            'CORRECTION_REQUESTED',
            'SIGNED',
            'REJECTED',
            'EXPIRED',
            'ENDED',
          ],
        },
        staffMember: { accountId: 77 },
        AND: [
          {
            NOT: {
              status: 'ENDED',
              contractStatusHistories: {
                some: {
                  toStatus: 'ENDED',
                  OR: [{ fromStatus: null }, { fromStatus: { not: 'SIGNED' } }],
                },
              },
            },
          },
        ],
      });
    });

    it('한 줄 — 근무지 이름 · 날짜 · 지금 상태가 된 시각 · 날인을 기다리는지', async () => {
      tx.contract.findMany.mockResolvedValue([row()]);
      const { items } = await service().list(77, NOW);
      expect(items).toEqual([
        {
          contractId: 41,
          status: 'PENDING_SIGNATURE',
          staffMemberId: 5,
          storeId: 11,
          storeName: '웨일 카페 홍대점',
          employmentType: 'PART_TIME',
          contractMethod: 'ELECTRONIC',
          startDate: '2026-11-01',
          endDate: null,
          sentAt: '2026-10-20T01:00:00.000Z',
          signDeadlineAt: '2026-11-19T01:00:00.000Z',
          processedAt: '2026-10-20T01:00:00.000Z',
          awaitingSignature: true,
          workEndDate: null,
        },
      ]);
    });

    it('재계약 시작일을 함께 읽는다 — 날인한 적 있는 다음 계약(날인 뒤 대체 · 종료된 것 포함) 중 가장 먼저 시작하는 것', async () => {
      tx.contract.findMany.mockResolvedValue([]);
      await service().list(77, NOW);
      const [args] = tx.contract.findMany.mock.calls[0] as [
        Prisma.ContractFindManyArgs,
      ];
      expect(
        (args.select as Record<string, unknown>).contractsAsPrevious,
      ).toEqual({
        where: {
          OR: [
            { status: 'SIGNED' },
            {
              status: 'ENDED',
              contractStatusHistories: {
                some: {
                  OR: [{ fromStatus: 'SIGNED' }, { toStatus: 'SIGNED' }],
                },
              },
            },
          ],
        },
        orderBy: [{ startDate: 'asc' }, { contractId: 'asc' }],
        take: 1,
        select: { startDate: true },
      });
      expect((args.select as Record<string, unknown>)._count).toEqual({
        select: {
          contractStatusHistories: {
            where: { OR: [{ toStatus: 'SIGNED' }, { fromStatus: 'SIGNED' }] },
          },
        },
      });
    });

    describe('근무 종료일(workEndDate) — 근무가 끝난 계약만, 비지 않는다', () => {
      const ended = (o: Record<string, unknown>) =>
        row({
          status: 'ENDED',
          startDate: day('2026-01-01'),
          _count: { contractStatusHistories: 1 },
          ...o,
        });
      const endedAt = (iso: string) => [
        { fromStatus: 'SIGNED', toStatus: 'ENDED', changedAt: new Date(iso) },
      ];
      it.each<[string, Record<string, unknown>, string]>([
        [
          '계약 종료일이 지나 끝났으면 계약 종료일',
          {
            endDate: day('2026-09-30'),
            contractStatusHistories: endedAt('2026-09-30T15:05:00.000Z'),
          },
          '2026-09-30',
        ],
        [
          '기간 정함 없는 계약이 재계약으로 끝났으면 재계약 시작 전날',
          {
            endDate: null,
            contractStatusHistories: endedAt('2026-09-30T15:05:00.000Z'),
            contractsAsPrevious: [{ startDate: day('2026-10-01') }],
          },
          '2026-09-30',
        ],
        [
          '계약 종료일 전에 재계약이 시작했으면 재계약 시작 전날',
          {
            endDate: day('2026-12-31'),
            contractStatusHistories: endedAt('2026-09-30T15:05:00.000Z'),
            contractsAsPrevious: [{ startDate: day('2026-10-01') }],
          },
          '2026-09-30',
        ],
        [
          '계약 종료일 전에 관리자가 종료했으면 종료한 날(한국 날짜)',
          {
            endDate: day('2026-12-31'),
            contractStatusHistories: endedAt('2026-10-05T16:00:00.000Z'),
          },
          '2026-10-06',
        ],
        [
          '계약 종료일 전에 퇴직했으면 퇴직일',
          {
            endDate: day('2026-12-31'),
            contractStatusHistories: endedAt('2027-01-01T15:05:00.000Z'),
            staffMember: {
              employmentStatus: 'RETIRED',
              retiredDate: day('2026-10-05'),
              employmentType: 'FULL_TIME',
            },
          },
          '2026-10-05',
        ],
        [
          '퇴직한 레코드의 기간 정함 없는 계약이 재입사 재계약으로 끝났으면 퇴직일',
          {
            endDate: null,
            contractStatusHistories: endedAt('2026-08-31T15:05:00.000Z'),
            contractsAsPrevious: [{ startDate: day('2026-09-01') }],
            staffMember: {
              employmentStatus: 'RETIRED',
              retiredDate: day('2026-03-31'),
              employmentType: 'FULL_TIME',
            },
          },
          '2026-03-31',
        ],
        [
          '퇴직한 레코드의 기간 정함 없는 계약을 퇴직 확정이 닫았으면 퇴직일(WHALEERP-820)',
          {
            endDate: null,
            // 퇴직일 다음 날 한국 0시 배치
            contractStatusHistories: endedAt('2026-10-05T15:00:00.000Z'),
            staffMember: {
              employmentStatus: 'RETIRED',
              retiredDate: day('2026-10-05'),
              employmentType: 'FULL_TIME',
            },
          },
          '2026-10-05',
        ],
        [
          '관리자가 지난 날짜로 퇴직을 확정해 오늘 닫았어도 퇴직일(WHALEERP-820)',
          {
            endDate: day('2026-12-31'),
            contractStatusHistories: endedAt('2026-10-20T01:00:00.000Z'),
            staffMember: {
              employmentStatus: 'RETIRED',
              retiredDate: day('2026-09-15'),
              employmentType: 'FULL_TIME',
            },
          },
          '2026-09-15',
        ],
        [
          '날짜가 하나도 없으면(이력 없이 되돌린 계약) 발송 일자',
          { endDate: null, contractStatusHistories: [] },
          '2026-10-20',
        ],
        [
          '발송 일자도 없으면(종이 계약) 시작일',
          { endDate: null, contractStatusHistories: [], sentAt: null },
          '2026-01-01',
        ],
      ])('%s', async (_, o, expected) => {
        tx.contract.findMany.mockResolvedValue([ended(o)]);
        const { items } = await service().list(77, NOW);
        expect(items[0].workEndDate).toBe(expected);
      });

      it('서명 완료 이력이 없는 옛 계약도 서명 완료에서 종료됐으면 근무가 끝났다', async () => {
        tx.contract.findMany.mockResolvedValue([
          ended({
            endDate: null,
            _count: { contractStatusHistories: 0 },
            contractStatusHistories: endedAt('2026-09-30T15:05:00.000Z'),
            contractsAsPrevious: [{ startDate: day('2026-10-01') }],
          }),
        ]);
        const { items } = await service().list(77, NOW);
        expect(items[0].workEndDate).toBe('2026-09-30');
      });

      it.each<[string, string]>([
        // 퇴직일 다음 날이 시작일 — 배치가 시작일 0시에 닫아도 하루도 근무하지 않았다
        ['퇴직 확정 배치가 닫음', '2025-12-31T15:00:00.000Z'],
        // 관리자가 지난 날짜로 확정해 시작일 뒤에 닫았다
        ['지난 날짜 퇴직 확정이 닫음', '2026-02-10T01:00:00.000Z'],
        // 종료일이 지나 하루 배치가 닫았다 — 서명 완료일 때 비우던 것과 같게(WHALEERP-820 전에는 종료되면 계약 종료일이 나왔다)
        ['기간이 끝나 하루 배치가 닫음', '2026-09-30T15:05:00.000Z'],
      ])(
        '계약 시작 전에 퇴직한 레코드의 서명 완료에서 닫힌 종료는 근무하지 않았다 — null (%s)',
        async (_, closedAt) => {
          tx.contract.findMany.mockResolvedValue([
            ended({
              endDate: day('2026-09-30'),
              contractStatusHistories: endedAt(closedAt),
              staffMember: {
                employmentStatus: 'RETIRED',
                retiredDate: day('2025-12-31'),
                employmentType: 'FULL_TIME',
              },
            }),
          ]);
          const { items } = await service().list(77, NOW);
          expect(items[0].workEndDate).toBeNull();
        },
      );

      it('한 번 날인됐어도 날인 전 상태에서 닫힌 종료는 근무하지 않았다 — null', async () => {
        tx.contract.findMany.mockResolvedValue([
          ended({
            endDate: null,
            contractStatusHistories: [
              {
                fromStatus: 'PENDING_SIGNATURE',
                toStatus: 'ENDED',
                changedAt: new Date('2026-10-05T01:00:00.000Z'),
              },
            ],
          }),
        ]);
        const { items } = await service().list(77, NOW);
        expect(items[0].workEndDate).toBeNull();
      });

      it('계약 시작 전에 퇴직한 레코드의 서명 완료는 근무하지 않았다 — null, 그래도 끝난 쪽', async () => {
        tx.contract.findMany.mockResolvedValue([
          row({
            contractId: 1,
            status: 'SIGNED',
            startDate: day('2026-11-01'),
            endDate: day('2027-10-31'),
            _count: { contractStatusHistories: 1 },
            staffMember: {
              employmentStatus: 'RETIRED',
              retiredDate: day('2026-10-15'),
              employmentType: 'FULL_TIME',
            },
          }),
          row({ contractId: 2, status: 'SIGNED' }),
        ]);
        const { items } = await service().list(77, NOW);
        expect(items.map((i) => [i.contractId, i.workEndDate])).toEqual([
          [2, null],
          [1, null],
        ]);
      });

      it.each<[string, Record<string, unknown>]>([
        [
          '날인 뒤 시작 전에 관리자가 종료했으면',
          {
            startDate: day('2026-11-01'),
            endDate: day('2027-10-31'),
            contractStatusHistories: [
              {
                fromStatus: 'SIGNED',
                toStatus: 'ENDED',
                changedAt: new Date('2026-10-20T01:00:00.000Z'),
              },
            ],
          },
        ],
        [
          '날짜가 하나도 없고 발송 일자가 시작 전이면',
          {
            startDate: day('2026-11-01'),
            endDate: null,
            contractStatusHistories: [],
          },
        ],
        [
          '시작 전에 재계약이 이어졌으면',
          {
            startDate: day('2026-11-01'),
            endDate: null,
            contractsAsPrevious: [{ startDate: day('2026-10-15') }],
          },
        ],
      ])(
        '%s 근무하지 않았다 — 시작일보다 앞선 근무 종료일 대신 null',
        async (_, o) => {
          tx.contract.findMany.mockResolvedValue([ended(o)]);
          const { items } = await service().list(77, NOW);
          expect(items[0].workEndDate).toBeNull();
        },
      );

      it('퇴직한 레코드의 서명 완료는 근무가 끝났다 — 퇴직일', async () => {
        tx.contract.findMany.mockResolvedValue([
          row({
            status: 'SIGNED',
            startDate: day('2026-01-01'),
            endDate: null,
            _count: { contractStatusHistories: 1 },
            staffMember: {
              employmentStatus: 'RETIRED',
              retiredDate: day('2026-10-05'),
              employmentType: 'FULL_TIME',
            },
          }),
        ]);
        const { items } = await service().list(77, NOW);
        expect(items[0].workEndDate).toBe('2026-10-05');
      });

      it('근무하지 않은 계약은 null — 재직 중 서명 완료 · 거부 · 날인 전에 닫힌 종료(퇴직 · 대체)', async () => {
        tx.contract.findMany.mockResolvedValue([
          row({ status: 'SIGNED', endDate: day('2026-12-31') }),
          row({ status: 'REJECTED', endDate: day('2026-12-31') }),
          row({
            status: 'ENDED',
            startDate: day('2026-11-01'),
            endDate: null,
            contractStatusHistories: [
              {
                fromStatus: 'PENDING_SIGNATURE',
                toStatus: 'ENDED',
                changedAt: new Date('2026-10-05T01:00:00.000Z'),
              },
            ],
          }),
        ]);
        const { items } = await service().list(77, NOW);
        expect(items.map((i) => i.workEndDate)).toEqual([null, null, null]);
      });
    });

    it.each<[string, Record<string, unknown>]>([
      ['날인 기한이 지났으면', { signDeadlineAt: NOW }],
      [
        '퇴직했으면',
        {
          staffMember: {
            employmentStatus: 'RETIRED',
            retiredDate: day('2026-10-01'),
          },
        },
      ],
      [
        '퇴직일이 지났으면(배치 전)',
        {
          staffMember: {
            employmentStatus: 'EMPLOYED',
            retiredDate: day('2026-10-20'),
          },
        },
      ],
      ['서명 대기가 아니면', { status: 'CORRECTION_REQUESTED' }],
    ])(
      '%s 날인을 기다리지 않는다 — 날인 API 와 같은 판정',
      async (_label, o) => {
        tx.contract.findMany.mockResolvedValue([row(o)]);
        const { items } = await service().list(77, NOW);
        expect(items[0].awaitingSignature).toBe(false);
      },
    );

    it('마지막 이력이 지금 상태가 아니면 처리 시각은 비운다', async () => {
      tx.contract.findMany.mockResolvedValue([
        row({
          status: 'SIGNED',
          contractStatusHistories: [
            { toStatus: 'PENDING_SIGNATURE', changedAt: NOW },
          ],
        }),
      ]);
      const { items } = await service().list(77, NOW);
      expect(items[0].processedAt).toBeNull();
    });

    it('서명 대기면 처리 시각은 마지막 발송 시각 — 서명 대기 그대로 다시 보내면 이력이 쌓이지 않는다', async () => {
      tx.contract.findMany.mockResolvedValue([
        row({ sentAt: new Date('2026-10-21T02:00:00.000Z') }),
      ]);
      const { items } = await service().list(77, NOW);
      expect(items[0].processedAt).toBe('2026-10-21T02:00:00.000Z');
    });

    it('계약의 고용 형태가 비어 있으면 직원 레코드 값 — 관리자 상세와 같다', async () => {
      tx.contract.findMany.mockResolvedValue([row({ employmentType: null })]);
      const { items } = await service().list(77, NOW);
      expect(items[0].employmentType).toBe('FULL_TIME');
    });

    it('기한이 없는 날인 대기는 뒤로, 처리 시각이 없으면 발송 일시로 줄 세운다', async () => {
      tx.contract.findMany.mockResolvedValue([
        row({ contractId: 1, signDeadlineAt: null }),
        row({ contractId: 2 }),
        row({
          contractId: 3,
          status: 'SIGNED',
          contractStatusHistories: [],
          sentAt: new Date('2026-10-19T00:00:00.000Z'),
        }),
        row({
          contractId: 4,
          status: 'SIGNED',
          contractStatusHistories: [
            {
              toStatus: 'SIGNED',
              changedAt: new Date('2026-10-18T00:00:00.000Z'),
            },
          ],
        }),
      ]);
      const { items } = await service().list(77, NOW);
      expect(items.map((i) => i.contractId)).toEqual([2, 1, 3, 4]);
    });

    it('날인을 기다리는 계약을 기한이 급한 순으로 먼저, 그다음 최근 것부터', async () => {
      const at = (iso: string) => [
        { toStatus: 'SIGNED', changedAt: new Date(iso) },
      ];
      tx.contract.findMany.mockResolvedValue([
        row({
          contractId: 1,
          status: 'SIGNED',
          contractStatusHistories: at('2026-09-01T00:00:00.000Z'),
        }),
        row({
          contractId: 2,
          signDeadlineAt: new Date('2026-11-30T00:00:00.000Z'),
        }),
        row({
          contractId: 3,
          status: 'SIGNED',
          storeId: 12,
          contractStatusHistories: at('2026-10-01T00:00:00.000Z'),
        }),
        row({
          contractId: 4,
          signDeadlineAt: new Date('2026-11-10T00:00:00.000Z'),
        }),
      ]);
      const { items, total } = await service().list(77, NOW);
      expect(items.map((i) => i.contractId)).toEqual([4, 2, 3, 1]);
      expect(total).toBe(4);
      expect(items[2].storeName).toBe('웨일 카페 합정점');
    });

    it('묶음 안 — 서명 완료는 최근 처리 순, 퇴직해 날인할 수 없는 서명 대기는 끝난 쪽, 근무 종료일이 같으면 최근 처리 순', async () => {
      const at = (status: string, iso: string) => [
        { toStatus: status, changedAt: new Date(iso) },
      ];
      tx.contract.findMany.mockResolvedValue([
        row({
          contractId: 1,
          status: 'SIGNED',
          contractStatusHistories: at('SIGNED', '2026-09-01T00:00:00.000Z'),
        }),
        row({
          contractId: 2,
          status: 'SIGNED',
          contractStatusHistories: at('SIGNED', '2026-10-01T00:00:00.000Z'),
        }),
        row({
          contractId: 3,
          status: 'ENDED',
          startDate: day('2026-01-01'),
          endDate: day('2026-09-30'),
          contractStatusHistories: at('ENDED', '2026-09-30T16:00:00.000Z'),
        }),
        row({
          contractId: 4,
          status: 'ENDED',
          endDate: day('2026-09-30'),
          contractStatusHistories: at('ENDED', '2026-10-02T16:00:00.000Z'),
        }),
        // 기한은 남았지만 퇴직했다 — 계약 종료일 2026-10-31
        row({
          contractId: 5,
          endDate: day('2026-10-31'),
          staffMember: {
            employmentStatus: 'RETIRED',
            retiredDate: day('2026-10-01'),
          },
        }),
      ]);
      const { items } = await service().list(77, NOW);
      expect(items.map((i) => i.contractId)).toEqual([2, 1, 5, 4, 3]);
    });

    it('서명 대기 · 수정 요청 → 서명 완료 → 끝난 계약(근무 종료일 · 계약 종료일, 없으면 처리 일자가 늦은 것부터) 순서', async () => {
      tx.contract.findMany.mockResolvedValue([
        row({
          contractId: 1,
          status: 'ENDED',
          startDate: day('2026-01-01'),
          endDate: day('2026-09-30'),
          _count: { contractStatusHistories: 1 },
        }),
        row({ contractId: 2, status: 'SIGNED' }),
        row({
          contractId: 3,
          status: 'ENDED',
          startDate: day('2026-01-01'),
          endDate: day('2026-10-15'),
          _count: { contractStatusHistories: 1 },
        }),
        row({ contractId: 4 }),
        row({ contractId: 5, status: 'REJECTED', endDate: day('2026-12-31') }),
        row({ contractId: 6, status: 'CORRECTION_REQUESTED' }),
        // 계약 종료일이 없으면 처리 일자(이력이 없으면 발송 일자 2026-10-20)
        row({ contractId: 7, status: 'EXPIRED', endDate: null }),
        // 기간 정함 없는 계약이 재계약으로 끝났다 — 근무 종료일 2026-10-11
        row({
          contractId: 9,
          status: 'ENDED',
          startDate: day('2026-01-01'),
          endDate: null,
          contractsAsPrevious: [{ startDate: day('2026-10-12') }],
          _count: { contractStatusHistories: 1 },
        }),
        // 퇴직한 레코드의 서명 완료 — 근무가 끝나 끝난 쪽, 퇴직일 2026-10-13
        row({
          contractId: 10,
          status: 'SIGNED',
          endDate: null,
          startDate: day('2026-01-01'),
          _count: { contractStatusHistories: 1 },
          staffMember: {
            employmentStatus: 'RETIRED',
            retiredDate: day('2026-10-13'),
            employmentType: 'FULL_TIME',
          },
        }),
        // 기한이 지난 서명 대기 — 날인할 수 없어 끝난 쪽이다
        row({
          contractId: 8,
          endDate: day('2026-10-10'),
          signDeadlineAt: new Date('2026-10-01T00:00:00.000Z'),
        }),
      ]);
      const { items } = await service().list(77, NOW);
      expect(items.map((i) => i.contractId)).toEqual([
        4, 6, 2, 5, 7, 3, 10, 9, 8, 1,
      ]);
    });
  });

  describe('상세', () => {
    const party = {
      enteredName: '홍길동',
      enteredPhone: '01090145563',
      enteredBirthDate: day('1995-03-02'),
      enteredGender: 'FEMALE',
      isForeigner: false,
      zipCode: null,
      address: null,
      addressDetail: null,
    };
    const account = {
      realName: '홍 길동',
      phone: '010-9014-5563',
      birthDate: day('1995-03-02'),
      gender: 'FEMALE',
      isForeigner: false,
      zipCode: '04001',
      address: '서울 마포구 동교로 1',
      addressDetail: '2층',
    };
    /** 상세 행 — 근무 조건은 관리자 상세와 같은 칸(contract-terms) */
    const detail = (o: Record<string, unknown> = {}) => ({
      ...row(),
      workLocation: '홍대점',
      weeklyHoliday: 'SUN',
      wageAmount: 10030,
      mealAllowanceAmount: null,
      carAllowanceAmount: null,
      childcareAllowanceAmount: null,
      baseHours: new Prisma.Decimal(60.5),
      monthlyOvertimeHours: null,
      baseNightHours: null,
      baseHolidayHours: null,
      monthlyExtraHolidayHours: null,
      annualLeaveTerms: '근로기준법에 따른다',
      severancePayTerms: null,
      payMonth: 'NEXT_MONTH',
      payDay: 10,
      payMethod: 'ACCOUNT',
      probationMonths: null,
      probationWageReductionRate: null,
      isHealthPensionInsured: false,
      isEmploymentInjuryInsured: true,
      contractWorkDays: [
        {
          weekday: 'TUE',
          startTime: new Date('1970-01-01T10:00:00.000Z'),
          endTime: new Date('1970-01-01T16:00:00.000Z'),
          breakStartTime: new Date('1970-01-01T12:00:00.000Z'),
          breakEndTime: new Date('1970-01-01T13:00:00.000Z'),
        },
      ],
      contractParty: party,
      staffMember: {
        employmentStatus: 'EMPLOYED',
        retiredDate: null,
        jobTitle: '바리스타',
        name: '홍길동',
        phone: '01090145563',
        account,
      },
      ...o,
    });
    const store = (o: Record<string, unknown> = {}) => ({
      name: '웨일 카페 홍대점',
      phone: '0212345678',
      zipCode: '04002',
      address: '서울 마포구 와우산로 1',
      addressDetail: '1층',
      storeStatusCode: 'OPERATING',
      isDeleted: false,
      businessProfile: {
        bizTradeName: '웨일 카페',
        bizRegistrationNumber: '1234567890',
        bizCeoName: '김대표',
        bizZipCode: '04003',
        bizAddress: '서울 마포구 양화로 1',
        bizAddressDetail: null,
      },
      ...o,
    });

    beforeEach(() => {
      tx.contract.findFirst.mockResolvedValue(detail());
      tx.store.findUnique.mockResolvedValue(store());
    });

    it('계약서에 그릴 값 · 근로자 칸 · 사업주 칸 · 본인인증 정보, 본인 대조가 맞으면 날인할 수 있다', async () => {
      const d = await service().findOne(77, 41, NOW);
      expect(d).toMatchObject({
        contractId: 41,
        status: 'PENDING_SIGNATURE',
        staffMemberId: 5,
        storeName: '웨일 카페 홍대점',
        sentAt: '2026-10-20T01:00:00.000Z',
        awaitingSignature: true,
        signable: true,
        storeNotOperating: false,
        mismatches: [],
        workLocation: '홍대점',
        baseHours: 60.5,
        startDate: '2026-11-01',
        workDays: [
          {
            weekday: 'TUE',
            startTime: '10:00',
            endTime: '16:00',
            breakStartTime: '12:00',
            breakEndTime: '13:00',
          },
        ],
        worker: {
          name: '홍길동',
          phone: '01090145563',
          birthDate: '1995-03-02',
          gender: 'FEMALE',
          isForeigner: false,
          jobTitle: '바리스타',
          address: null,
        },
        employer: {
          storeName: '웨일 카페 홍대점',
          storePhone: '0212345678',
          tradeName: '웨일 카페',
          registrationNumber: '1234567890',
          ceoName: '김대표',
          bizAddress: '서울 마포구 양화로 1',
        },
        account: {
          name: '홍 길동',
          phone: '010-9014-5563',
          birthDate: '1995-03-02',
          address: '서울 마포구 동교로 1',
        },
        documents: [],
      });
      const [args] = tx.contract.findFirst.mock.calls[0] as [
        Prisma.ContractFindFirstArgs,
      ];
      expect(args.where).toMatchObject({
        contractId: 41,
        staffMember: { accountId: 77 },
      });
      // 직원 앱이 쓰는 종류만 싣는다 — 필기 서명 · 보낸 원본(고치기 전 · 되돌린 발송의 다른 사람 정보가 있을 수 있다)은 없다
      // (api #211 리뷰)
      expect(tx.contractDocument.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            contractId: 41,
            kind: {
              in: ['SIGNED_COPY', 'PAPER_EMPLOYMENT_CONTRACT', 'WAGE_CONTRACT'],
            },
          },
        }),
      );
    });

    it('본인 대조가 틀리면 다른 항목을 싣고 날인할 수 없다 — 날인 API 의 409 IDENTITY_MISMATCH 와 같은 항목', async () => {
      tx.contract.findFirst.mockResolvedValue(
        detail({ contractParty: { ...party, enteredPhone: '01011112222' } }),
      );
      const d = await service().findOne(77, 41, NOW);
      expect(d).toMatchObject({
        awaitingSignature: true,
        signable: false,
        mismatches: ['phone'],
      });
    });

    it('당사자 행이 없으면 빈 계약서로 대조한다', async () => {
      tx.contract.findFirst.mockResolvedValue(detail({ contractParty: null }));
      const d = await service().findOne(77, 41, NOW);
      expect(d.mismatches).toEqual(['name', 'phone', 'birthDate', 'gender']);
      // 근로자 칸은 직원 레코드 값으로 채운다 — 관리자 상세와 같다
      expect(d.worker).toMatchObject({
        name: '홍길동',
        phone: '01090145563',
        birthDate: null,
        isForeigner: false,
      });
    });

    it.each([
      ['미운영', { storeStatusCode: 'NOT_OPERATING' }],
      ['폐점', { storeStatusCode: 'CLOSED' }],
      ['사업주 정보 없음(인증 없이 운영인 옛 점포)', { businessProfile: null }],
    ])(
      '근무지가 운영 중이 아니면(%s) storeNotOperating 이고 날인할 수 없다 — 날인 API 의 409 STORE_NOT_OPERATING 과 같은 판정',
      async (_, over) => {
        tx.store.findUnique.mockResolvedValue(store(over));
        const d = await service().findOne(77, 41, NOW);
        expect(d).toMatchObject({
          awaitingSignature: true,
          signable: false,
          storeNotOperating: true,
          mismatches: [],
        });
      },
    );

    it.each(['SIGNED', 'REJECTED'] as const)(
      '날인을 기다리지 않는 계약(%s)은 근무지가 미운영이어도 storeNotOperating 이 아니다 — 끝난 계약에 문의 안내가 뜨지 않게',
      async (status) => {
        tx.contract.findFirst.mockResolvedValue(detail({ status }));
        tx.store.findUnique.mockResolvedValue(
          store({ storeStatusCode: 'NOT_OPERATING' }),
        );
        const d = await service().findOne(77, 41, NOW);
        expect(d).toMatchObject({
          awaitingSignature: false,
          signable: false,
          storeNotOperating: false,
        });
      },
    );

    it('체결 완료면 날인을 기다리지 않는다 — 대조가 맞아도 signable 은 false', async () => {
      tx.contract.findFirst.mockResolvedValue(detail({ status: 'SIGNED' }));
      const d = await service().findOne(77, 41, NOW);
      expect(d).toMatchObject({ awaitingSignature: false, signable: false });
    });

    it('조항은 PDF 와 같은 템플릿으로 싣는다(WHALEERP-131) — 근무 장소 · 직무 · 요일 표', async () => {
      const d = await service().findOne(77, 41, NOW);
      expect(d.articles).toHaveLength(10);
      expect(d.articles[1]).toEqual({
        title: '제2조(근무장소와 업무)',
        blocks: [{ type: 'TEXT', text: '홍대점에서 바리스타 업무를 한다.' }],
      });
      expect(d.articles[2].blocks[1]).toMatchObject({
        type: 'TABLE',
        tableRows: expect.arrayContaining([
          {
            cells: ['화', '10:00', '16:00', '12:00–13:00', '5시간'],
            off: false,
          },
        ]) as unknown,
      });
    });

    it('날인한 계약은 사업주 칸을 날인 때 고정한 값으로 준다 — 처리 완료본과 같다(WHALEERP-131)', async () => {
      tx.contract.findFirst.mockResolvedValue(
        detail({
          status: 'SIGNED',
          contractParty: {
            ...party,
            employerName: '옛 상호',
            employerCeoName: '옛 대표',
            employerRegistrationNumber: '9998887776',
            employerAddress: '옛 주소',
            employerAddressDetail: '3층',
            employerPhone: '0299990000',
            employerFixedAt: NOW,
            fixedWorkLocation: '옛 근무 장소',
            fixedJobTitle: '옛 직무',
          },
        }),
      );
      const d = await service().findOne(77, 41, NOW);
      // 제2조 · 근로자 직무도 날인 때 고정한 값(2026-10-30 김민식)
      expect(d.articles[1].blocks[0]).toEqual({
        type: 'TEXT',
        text: '옛 근무 장소에서 옛 직무 업무를 한다.',
      });
      expect(d.worker.jobTitle).toBe('옛 직무');
      expect(d.employer).toMatchObject({
        storeName: '웨일 카페 홍대점',
        tradeName: '옛 상호',
        ceoName: '옛 대표',
        registrationNumber: '9998887776',
        bizAddress: '옛 주소',
        bizAddressDetail: '3층',
        storePhone: '0299990000',
      });
    });

    it('사업자 정보가 없으면 그 칸은 비운다', async () => {
      tx.store.findUnique.mockResolvedValue(store({ businessProfile: null }));
      const d = await service().findOne(77, 41, NOW);
      expect(d.employer).toMatchObject({
        storeName: '웨일 카페 홍대점',
        tradeName: null,
        registrationNumber: null,
        ceoName: null,
        bizAddress: null,
      });
    });

    it('내 계약이 아니면 404 — 점포 · 파일을 읽지 않는다', async () => {
      tx.contract.findFirst.mockResolvedValue(null);
      await expect(service().findOne(77, 41, NOW)).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.store.findUnique).not.toHaveBeenCalled();
      expect(tx.contractDocument.findMany).not.toHaveBeenCalled();
    });

    it('점포 행이 없으면 데이터가 깨진 것이라 500', async () => {
      tx.store.findUnique.mockResolvedValue(null);
      await expect(service().findOne(77, 41, NOW)).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });
});
