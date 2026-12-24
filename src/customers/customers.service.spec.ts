import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { CustomersService, listWhere } from './customers.service';

// jest 의 비대칭 매처 · mock.calls 는 any 다. 꺼내 쓸 때 lint 가 막지 않게 타입을 붙인다.
const partial = (o: object) => expect.objectContaining(o) as object;

// 규칙의 경계만 목으로 본다. 트랜잭션이 실제로 함께 되돌려지는지는 DB 로만 증명된다.
describe('CustomersService', () => {
  let service: CustomersService;
  let prisma: {
    $transaction: jest.Mock;
    customer: { findMany: jest.Mock; count: jest.Mock; findUnique: jest.Mock };
    customerViewLog: { create: jest.Mock };
  };
  const joinedAt = new Date('2026-12-01T01:00:00Z');

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      customer: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn(),
      },
      customerViewLog: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (tx: typeof prisma) => Promise<unknown>)(prisma),
    );
    const module = await Test.createTestingModule({
      providers: [
        CustomersService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(CustomersService);
  });

  describe('listWhere', () => {
    it('조건이 없으면 전체', () => {
      expect(listWhere({})).toEqual({ AND: [] });
    });

    it('회원코드는 일치 — 상태를 따로 묶지 않는다', () => {
      expect(listWhere({ searchType: 'CODE', keyword: 'c00000001' })).toEqual({
        AND: [{ customerCode: { equals: 'c00000001', mode: 'insensitive' } }],
      });
    });

    it('이름 · 이메일은 포함, 이용중 회원에서만', () => {
      expect(listWhere({ searchType: 'NAME', keyword: '길' })).toEqual({
        AND: [
          {
            status: 'ACTIVE',
            name: { contains: '길', mode: 'insensitive' },
          },
        ],
      });
      expect(listWhere({ searchType: 'EMAIL', keyword: 'a_b' })).toEqual({
        AND: [
          {
            status: 'ACTIVE',
            email: { contains: 'a\\_b', mode: 'insensitive' },
          },
        ],
      });
    });

    it('휴대폰은 숫자만 견주고, 숫자가 없으면 아무것도 맞지 않는다', () => {
      expect(listWhere({ searchType: 'PHONE', keyword: '010-1234' })).toEqual({
        AND: [{ status: 'ACTIVE', phone: { contains: '0101234' } }],
      });
      expect(listWhere({ searchType: 'PHONE', keyword: 'abc' })).toEqual({
        AND: [{ customerId: { in: [] } }],
      });
    });

    it('검색어만 · 검색 기준만 주면 검색하지 않는다', () => {
      expect(listWhere({ keyword: '홍' })).toEqual({ AND: [] });
      expect(listWhere({ searchType: 'NAME' })).toEqual({ AND: [] });
    });

    it('가입일은 한국 날짜 — 시작일 0시부터 끝일 다음 날 0시 전까지', () => {
      expect(
        listWhere({
          status: 'WITHDRAWN',
          joinedFrom: '2026-12-01',
          joinedTo: '2026-12-31',
        }),
      ).toEqual({
        AND: [
          { status: 'WITHDRAWN' },
          {
            joinedAt: {
              gte: new Date('2026-11-30T15:00:00Z'),
              lt: new Date('2026-12-31T15:00:00Z'),
            },
          },
        ],
      });
    });
  });

  describe('list', () => {
    it('가입 일시 최신순으로 쪽을 자르고, 전체 회원 수를 따로 센다', async () => {
      prisma.customer.count
        .mockResolvedValueOnce(3) // 조건에 맞는 수
        .mockResolvedValueOnce(10); // 전체
      const result = await service.list({ page: 2, pageSize: 50 });

      expect(prisma.customer.findMany).toHaveBeenCalledWith(
        partial({
          orderBy: [{ joinedAt: 'desc' }, { customerId: 'desc' }],
          skip: 50,
          take: 50,
        }),
      );
      expect(prisma.customer.count).toHaveBeenNthCalledWith(2);
      expect(result).toEqual({ items: [], total: 3, totalCount: 10 });
    });

    it('이용중은 가려서, 탈퇴는 셋 다 null', async () => {
      prisma.customer.findMany.mockResolvedValue([
        {
          customerId: 2,
          customerCode: 'C00000002',
          status: 'ACTIVE',
          name: '홍길동',
          email: 'kjhong@naver.com',
          phone: '01012344567',
          joinedAt,
        },
        {
          customerId: 1,
          customerCode: 'C00000001',
          status: 'WITHDRAWN',
          name: '남은값',
          email: null,
          phone: null,
          joinedAt,
        },
      ]);
      const { items } = await service.list({ page: 1, pageSize: 20 });

      expect(items).toEqual([
        {
          customerId: 2,
          customerCode: 'C00000002',
          status: 'ACTIVE',
          maskedName: '홍*동',
          maskedEmail: 'kj***@naver.com',
          maskedPhone: '010-****-4567',
          joinedAt,
        },
        {
          customerId: 1,
          customerCode: 'C00000001',
          status: 'WITHDRAWN',
          maskedName: null,
          maskedEmail: null,
          maskedPhone: null,
          joinedAt,
        },
      ]);
    });
  });

  describe('detail', () => {
    const row = (over: object = {}) => ({
      customerId: 7,
      customerCode: 'C00000007',
      status: 'ACTIVE',
      name: '김하늘',
      email: 'sky@test.com',
      phone: '01012345678',
      joinedAt,
      lastLoginAt: null,
      withdrawnAt: null,
      withdrawalReasons: [],
      marketingPushAgreed: true,
      marketingPushChangedAt: joinedAt,
      marketingSmsAgreed: false,
      marketingSmsChangedAt: null,
      locationAgreed: true,
      locationChangedAt: joinedAt,
      termsAgreements: [
        // 최신순으로 읽힌다
        ['PICKUP_PRIVACY', 'v1.0'],
        ['PICKUP_SERVICE', 'v1.1'],
        ['PICKUP_SERVICE', 'v1.0'],
      ].map(([termsTypeCode, version]) => ({
        termsVersion: { termsTypeCode, version },
        agreedAt: joinedAt,
      })),
      ...over,
    });

    it('없으면 404 — 열람 기록도 남기지 않는다', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      await expect(service.detail(7, 3)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.customerViewLog.create).not.toHaveBeenCalled();
    });

    it('CI · 비밀번호는 읽지 않고, 연 관리자를 같은 트랜잭션에서 남긴다', async () => {
      prisma.customer.findUnique.mockResolvedValue(row());
      const result = await service.detail(7, 3);

      const [{ select }] = prisma.customer.findUnique.mock.calls[0] as [
        { select: Record<string, unknown> },
      ];
      expect(select).not.toHaveProperty('ci');
      expect(select).not.toHaveProperty('passwordHash');
      expect(prisma.customerViewLog.create).toHaveBeenCalledWith({
        data: { customerId: 7, viewerAccountId: 3 },
      });
      expect(result).toEqual({
        customerId: 7,
        customerCode: 'C00000007',
        status: 'ACTIVE',
        name: '김하늘',
        email: 'sky@test.com',
        phone: '010-1234-5678',
        joinedAt,
        lastLoginAt: null,
        terms: [
          { termsType: 'PICKUP_SERVICE', version: 'v1.1', agreedAt: joinedAt },
          { termsType: 'PICKUP_PRIVACY', version: 'v1.0', agreedAt: joinedAt },
        ],
        consents: {
          marketingPush: { agreed: true, changedAt: joinedAt },
          marketingSms: { agreed: false, changedAt: null },
          location: { agreed: true, changedAt: joinedAt },
        },
        withdrawnAt: null,
        withdrawalReasons: [],
      });
    });

    it('열람 기록이 실패하면 상세를 주지 않는다', async () => {
      prisma.customer.findUnique.mockResolvedValue(row());
      prisma.customerViewLog.create.mockRejectedValue(new Error('db down'));
      await expect(service.detail(7, 3)).rejects.toThrow('db down');
    });

    it('탈퇴 회원은 개인정보 · 수신 동의가 null, 탈퇴 정보는 싣는다', async () => {
      const withdrawnAt = new Date('2026-12-20T00:00:00Z');
      prisma.customer.findUnique.mockResolvedValue(
        row({
          status: 'WITHDRAWN',
          name: null,
          email: null,
          phone: null,
          marketingPushAgreed: null,
          marketingSmsAgreed: null,
          locationAgreed: null,
          withdrawnAt,
          withdrawalReasons: ['STORE_SHORTAGE', 'DIRECT_INPUT'],
        }),
      );
      const result = await service.detail(7, 3);

      expect(result).toEqual(
        partial({
          name: null,
          email: null,
          phone: null,
          consents: null,
          withdrawnAt,
          withdrawalReasons: ['STORE_SHORTAGE', 'DIRECT_INPUT'],
        }),
      );
      expect(result.terms).toHaveLength(2);
    });
  });
});
