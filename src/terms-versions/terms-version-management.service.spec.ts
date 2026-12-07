import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { TermsVersionManagementService } from './terms-version-management.service';

const NOW = new Date('2026-12-03T01:00:00Z'); // KST 2026-12-03 10:00
const d = (s: string) => new Date(`${s}T00:00:00Z`);

const TYPES = [
  { value: 'TERMS_SERVICE', label: '이용약관(BP 사업자 회원가입용)' },
  { value: 'MARKETING', label: '마케팅 수신 동의' },
];

function version(over: Record<string, unknown> = {}) {
  return {
    termsVersionId: 1,
    termsTypeCode: 'TERMS_SERVICE',
    version: 'v1.0',
    title: '웨일ERP 서비스 이용약관',
    effectiveDate: d('2026-10-01'),
    isActive: true,
    isReagreementRequired: false,
    content: '## 제1조',
    createdAt: new Date('2026-10-19T01:12:00Z'),
    createdBy: null,
    updatedAt: new Date('2026-10-19T01:12:00Z'),
    updatedBy: null,
    ...over,
  };
}

function setup() {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    termsVersion: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ termsVersionId: 9 }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    termsVersion: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
    },
    adminAccount: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const codes = {
    forPlatform: jest.fn().mockResolvedValue({ TERMS_TYPE: TYPES }),
  };
  const service = new TermsVersionManagementService(
    prisma as never,
    codes as never,
  );
  return { service, prisma, tx, codes };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

const createDto = (over: Record<string, unknown> = {}) => ({
  termsTypeCode: 'TERMS_SERVICE',
  version: 'v1.1',
  title: '웨일ERP 서비스 이용약관',
  effectiveDate: '2026-12-15',
  content: '## 제1조 (목적)',
  isReagreementRequired: false,
  ...over,
});

describe('TermsVersionManagementService.types — 왼쪽 약관 유형', () => {
  it('공통코드 TERMS_TYPE 순서대로, 적용 중 · 가장 이른 시행 예정 · 버전 수 · 다음 번호(지운 번호 포함)', async () => {
    const { service, prisma } = setup();
    prisma.termsVersion.findMany.mockResolvedValue([
      version(),
      version({
        termsVersionId: 2,
        version: 'v1.1',
        effectiveDate: d('2026-12-15'),
        isActive: false,
      }),
      version({
        termsVersionId: 3,
        version: 'v1.2',
        effectiveDate: d('2027-01-15'),
        isActive: false,
      }),
      // 지운 버전 — 화면 · 버전 수에는 없고, 다음 번호에만 든다(지운 번호는 다시 쓰지 않는다)
      version({
        termsVersionId: 4,
        version: 'v1.5',
        effectiveDate: d('2027-02-15'),
        isActive: false,
        isDeleted: true,
      }),
    ]);
    const result = await service.types();
    expect(prisma.termsVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termsTypeCode: { in: ['TERMS_SERVICE', 'MARKETING'] } },
      }),
    );
    expect(result.total).toBe(2);
    expect(result.items[0]).toEqual({
      termsTypeCode: 'TERMS_SERVICE',
      label: '이용약관(BP 사업자 회원가입용)',
      activeVersion: {
        termsVersionId: 1,
        version: 'v1.0',
        effectiveDate: '2026-10-01',
      },
      scheduledVersion: {
        termsVersionId: 2,
        version: 'v1.1',
        effectiveDate: '2026-12-15',
      },
      versionCount: 3,
      nextVersion: 'v1.6',
    });
    expect(result.items[1]).toEqual({
      termsTypeCode: 'MARKETING',
      label: '마케팅 수신 동의',
      activeVersion: null,
      scheduledVersion: null,
      versionCount: 0,
      nextVersion: 'v1.0',
    });
  });
});

describe('TermsVersionManagementService.list — 한 유형의 버전 목록', () => {
  it('모르는 유형은 400', async () => {
    const { service } = setup();
    await expect(service.list('NOPE')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('버전 번호가 높은 것부터, 상태 · 등록자 · 수정자 이름과 함께', async () => {
    const { service, prisma } = setup();
    prisma.termsVersion.findMany.mockResolvedValue([
      version(),
      version({
        termsVersionId: 2,
        version: 'v1.10',
        effectiveDate: d('2027-01-15'),
        isActive: false,
        createdBy: 7,
        updatedBy: 8,
        updatedAt: new Date('2026-11-30T02:02:00Z'),
      }),
      version({
        termsVersionId: 3,
        version: 'v1.9',
        effectiveDate: d('2026-12-15'),
        isActive: false,
        createdBy: 7,
      }),
    ]);
    prisma.adminAccount.findMany.mockResolvedValue([
      { adminAccountId: 7, name: '김지영' },
      { adminAccountId: 8, name: '이수진' },
    ]);
    const result = await service.list('TERMS_SERVICE');
    expect(result.items.map((r) => r.version)).toEqual([
      'v1.10',
      'v1.9',
      'v1.0',
    ]);
    expect(result.items[0]).toMatchObject({
      state: 'SCHEDULED',
      createdByName: '김지영',
      updatedByName: '이수진',
      updatedAt: '2026-11-30T02:02:00.000Z',
    });
    // 등록 뒤 고친 적이 없으면 최종수정은 비운다
    expect(result.items[1]).toMatchObject({
      updatedAt: null,
      updatedByName: null,
    });
    expect(result.items[2]).toMatchObject({
      state: 'ACTIVE',
      createdByName: null,
    });
  });
});

describe('TermsVersionManagementService.detail', () => {
  it('없거나 지운 버전은 404', async () => {
    const { service, prisma } = setup();
    prisma.termsVersion.findFirst.mockResolvedValue(null);
    await expect(service.detail(5)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.termsVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termsVersionId: 5, isDeleted: false },
      }),
    );
  });

  it('본문과 같은 유형 안에서 정한 상태를 준다', async () => {
    const { service, prisma } = setup();
    prisma.termsVersion.findFirst.mockResolvedValue(version());
    prisma.termsVersion.findMany.mockResolvedValue([version()]);
    const result = await service.detail(1);
    expect(result).toMatchObject({
      termsVersionId: 1,
      state: 'ACTIVE',
      content: '## 제1조',
    });
  });
});

describe('TermsVersionManagementService.create — 새 버전 등록', () => {
  it('유형마다 잠근 뒤, 꺼진 채로(전환 배치가 켠다) 등록자와 함께 넣는다', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findMany.mockResolvedValue([
      { version: 'v1.0', effectiveDate: d('2026-10-01') },
    ]);
    tx.termsVersion.findFirst.mockResolvedValue(null);
    await expect(service.create(7, createDto())).resolves.toEqual({
      termsVersionId: 9,
    });
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.termsVersion.create).toHaveBeenCalledWith({
      data: {
        termsTypeCode: 'TERMS_SERVICE',
        version: 'v1.1',
        title: '웨일ERP 서비스 이용약관',
        effectiveDate: d('2026-12-15'),
        content: '## 제1조 (목적)',
        isReagreementRequired: false,
        isActive: false,
        createdBy: 7,
      },
      select: { termsVersionId: true },
    });
  });

  it('사용하지 않는 유형은 400', async () => {
    const { service, tx } = setup();
    await expect(
      service.create(7, createDto({ termsTypeCode: 'NOPE' })),
    ).rejects.toThrow('약관 유형을 찾을 수 없습니다.');
    expect(tx.termsVersion.create).not.toHaveBeenCalled();
  });

  it('같은 유형에 같은 버전이 있으면 — 지운 것이라도 — 409', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue({ termsVersionId: 4 });
    await expect(service.create(7, createDto())).rejects.toThrow(
      new ConflictException('이미 있는 버전입니다.'),
    );
    expect(tx.termsVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { termsTypeCode: 'TERMS_SERVICE', version: 'v1.1' },
      }),
    );
  });

  it('지운 것까지 포함한 가장 높은 번호보다 낮거나 같으면 400', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(null);
    tx.termsVersion.findMany.mockImplementation(
      ({ where }: { where: { isDeleted?: boolean } }) =>
        Promise.resolve(
          where.isDeleted === undefined
            ? [{ version: 'v1.0' }, { version: 'v1.2' }] // 지운 v1.2 포함
            : [{ version: 'v1.0', effectiveDate: d('2026-10-01') }],
        ),
    );
    await expect(service.create(7, createDto())).rejects.toThrow(
      new BadRequestException('버전은 v1.2 보다 높게 입력해 주세요.'),
    );
    expect(tx.termsVersion.create).not.toHaveBeenCalled();
  });

  it('위치정보 약관에 재동의를 끄면 400 — 글자가 바뀌면 앱이 늘 다시 묻는다', async () => {
    const { service, codes, tx } = setup();
    codes.forPlatform.mockResolvedValue({
      TERMS_TYPE: [{ value: 'LOCATION', label: '위치정보' }],
    });
    await expect(
      service.create(7, createDto({ termsTypeCode: 'LOCATION' })),
    ).rejects.toThrow(/재동의를 켜 주세요/);
    expect(tx.termsVersion.create).not.toHaveBeenCalled();
  });

  // 공통코드에 새 유형을 더해도 동의 이력을 남길 곳이 없으면 배치 간주 동의 · 동의 이력이 조용히 비어 버린다
  it('동의 이력을 남길 곳이 정해지지 않은 유형은 400', async () => {
    const { service, codes, tx } = setup();
    codes.forPlatform.mockResolvedValue({
      TERMS_TYPE: [{ value: 'NEW_TYPE', label: '새 약관' }],
    });
    await expect(
      service.create(7, createDto({ termsTypeCode: 'NEW_TYPE' })),
    ).rejects.toThrow(
      new BadRequestException(
        '동의 이력을 남길 곳이 정해지지 않은 약관 유형입니다.',
      ),
    );
    expect(tx.termsVersion.create).not.toHaveBeenCalled();
  });

  it('한국 날짜로 오늘을 정한다 — UTC 로는 어제인 0시 30분에도 오늘 시행일은 400', async () => {
    jest.setSystemTime(new Date('2026-12-02T15:30:00Z')); // KST 2026-12-03 00:30
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(null);
    await expect(
      service.create(7, createDto({ effectiveDate: '2026-12-03' })),
    ).rejects.toThrow('시행일은 내일 이후로 선택해 주세요.');
  });

  it('시행일이 오늘(한국)이거나 다른 버전보다 앞이면 400', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(null);
    await expect(
      service.create(7, createDto({ effectiveDate: '2026-12-03' })),
    ).rejects.toThrow('시행일은 내일 이후로 선택해 주세요.');
    tx.termsVersion.findMany.mockResolvedValue([
      { version: 'v1.1', effectiveDate: d('2026-12-20') },
    ]);
    await expect(
      service.create(7, createDto({ version: 'v1.2' })),
    ).rejects.toThrow('시행일은 v1.1 시행일(2026-12-20) 뒤로 선택해 주세요.');
    expect(tx.termsVersion.create).not.toHaveBeenCalled();
  });
});

describe('TermsVersionManagementService.update · remove — 시행 예정 버전만', () => {
  it('시행 예정 버전을 고치고 수정자를 남긴다 — 다른 버전과의 시행일 비교에서 자기는 뺀다', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(
      version({
        termsVersionId: 2,
        version: 'v1.1',
        effectiveDate: d('2026-12-15'),
        isActive: false,
      }),
    );
    tx.termsVersion.findMany.mockResolvedValue([
      { version: 'v1.0', effectiveDate: d('2026-10-01') },
    ]);
    await service.update(8, 2, {
      title: '새 제목',
      effectiveDate: '2026-12-10',
      content: '## 바뀜',
      isReagreementRequired: true,
    });
    expect(tx.termsVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          termsTypeCode: 'TERMS_SERVICE',
          isDeleted: false,
          termsVersionId: { not: 2 },
        },
      }),
    );
    expect(tx.termsVersion.update).toHaveBeenCalledWith({
      where: { termsVersionId: 2 },
      data: {
        title: '새 제목',
        effectiveDate: d('2026-12-10'),
        content: '## 바뀜',
        isReagreementRequired: true,
        updatedBy: 8,
      },
    });
  });

  // 시행 예정 v1.1 · v1.2 가 함께 있을 때 앞 버전 v1.1 을 고친다
  describe('시행 예정이 둘일 때 앞 버전', () => {
    const scheduled = () => {
      const { service, tx } = setup();
      tx.termsVersion.findFirst.mockResolvedValue(
        version({
          termsVersionId: 2,
          version: 'v1.1',
          effectiveDate: d('2026-12-15'),
          isActive: false,
        }),
      );
      tx.termsVersion.findMany.mockResolvedValue([
        { version: 'v1.0', effectiveDate: d('2026-10-01') },
        { version: 'v1.2', effectiveDate: d('2027-01-15') },
      ]);
      return { service, tx };
    };
    const dto = (effectiveDate: string) => ({
      title: '제목만 고침',
      effectiveDate,
      content: 'c',
      isReagreementRequired: false,
    });

    it('시행일을 그대로 두면 고칠 수 있다', async () => {
      const { service, tx } = scheduled();
      await service.update(8, 2, dto('2026-12-15'));
      expect(tx.termsVersion.update).toHaveBeenCalled();
    });

    it('뒤 버전 시행일과 같거나 뒤로 옮기면 400 — 번호가 높은 버전이 먼저 시행되지 않게', async () => {
      const { service, tx } = scheduled();
      await expect(service.update(8, 2, dto('2027-02-01'))).rejects.toThrow(
        new BadRequestException(
          '시행일은 v1.2 시행일(2027-01-15) 앞으로 선택해 주세요.',
        ),
      );
      expect(tx.termsVersion.update).not.toHaveBeenCalled();
    });
  });

  it('위치정보 시행 예정 버전의 재동의를 끄면 400 — 수정은 행의 유형으로 판정한다', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(
      version({
        termsVersionId: 5,
        termsTypeCode: 'LOCATION',
        effectiveDate: d('2026-12-15'),
        isActive: false,
        isReagreementRequired: true,
      }),
    );
    await expect(
      service.update(8, 5, {
        title: 't',
        effectiveDate: '2026-12-15',
        content: 'c',
        isReagreementRequired: false,
      }),
    ).rejects.toThrow(/재동의를 켜 주세요/);
    expect(tx.termsVersion.update).not.toHaveBeenCalled();
  });

  describe('잠근 뒤 다시 읽는다', () => {
    const scheduledRow = version({
      termsVersionId: 2,
      effectiveDate: d('2026-12-15'),
      isActive: false,
    });

    it('잠그는 사이 전환 배치가 켰으면 409', async () => {
      const { service, tx } = setup();
      tx.termsVersion.findFirst
        .mockResolvedValueOnce(scheduledRow)
        .mockResolvedValueOnce({ ...scheduledRow, isActive: true });
      await expect(service.remove(8, 2)).rejects.toThrow(
        new ConflictException('시행 예정 버전만 지울 수 있습니다.'),
      );
      expect(tx.termsVersion.update).not.toHaveBeenCalled();
    });

    it('잠그는 사이 다른 운영자가 지웠으면 404', async () => {
      const { service, tx } = setup();
      tx.termsVersion.findFirst
        .mockResolvedValueOnce(scheduledRow)
        .mockResolvedValueOnce(null);
      await expect(service.remove(8, 2)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.termsVersion.update).not.toHaveBeenCalled();
    });

    it('한국 날짜로 오늘 시행되는 버전은 0시 30분에 이미 시행 예정이 아니다(409)', async () => {
      jest.setSystemTime(new Date('2026-12-02T15:30:00Z')); // KST 2026-12-03 00:30
      const { service, tx } = setup();
      tx.termsVersion.findFirst.mockResolvedValue(
        version({
          termsVersionId: 2,
          effectiveDate: d('2026-12-03'),
          isActive: false,
        }),
      );
      await expect(service.remove(8, 2)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  it('적용 중 · 지난 버전은 동의 이력이 가리켜 고치지도 지우지도 않는다(409)', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(version());
    await expect(
      service.update(8, 1, {
        title: 't',
        effectiveDate: '2026-12-20',
        content: 'c',
        isReagreementRequired: false,
      }),
    ).rejects.toThrow(
      new ConflictException('시행 예정 버전만 고칠 수 있습니다.'),
    );
    await expect(service.remove(8, 1)).rejects.toThrow(
      new ConflictException('시행 예정 버전만 지울 수 있습니다.'),
    );
    expect(tx.termsVersion.update).not.toHaveBeenCalled();
  });

  it('없는 버전은 404', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(null);
    await expect(service.remove(8, 3)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('지우면 삭제 표시만 한다', async () => {
    const { service, tx } = setup();
    tx.termsVersion.findFirst.mockResolvedValue(
      version({
        termsVersionId: 2,
        effectiveDate: d('2026-12-15'),
        isActive: false,
      }),
    );
    await service.remove(8, 2);
    expect(tx.termsVersion.update).toHaveBeenCalledWith({
      where: { termsVersionId: 2 },
      data: { isDeleted: true, updatedBy: 8 },
    });
  });
});
