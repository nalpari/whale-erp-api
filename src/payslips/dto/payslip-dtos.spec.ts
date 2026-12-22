import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreatePayslipDto, PayslipMonthDto } from './payslip-draft.dto';
import { SavePayslipDto, SplitPayslipDeductionsDto } from './payslip-edit.dto';
import { PayslipListQueryDto } from './payslip-list.query.dto';
import { SendPayslipsDto } from './payslip-send.dto';

// ValidationPipe 처럼 바꾸고 검사한다. 걸린 칸 이름이 곧 400 이다.
const check = <T extends object>(cls: ClassConstructor<T>, plain: object) => {
  const dto = plainToInstance(cls, plain);
  return { dto, failed: validateSync(dto).map((e) => e.property) };
};

describe('PayslipListQueryDto (관리자 목록 쿼리)', () => {
  const list = (query: Record<string, unknown>) =>
    check(PayslipListQueryDto, { month: '2026-09', ...query });

  it('쉼표 목록을 배열로 바꾼다', () =>
    expect(
      list({ status: 'REVIEWING,CONFIRMED', storeIds: '3,5' }),
    ).toMatchObject({
      dto: { status: ['REVIEWING', 'CONFIRMED'], storeIds: [3, 5] },
      failed: [],
    }));

  it('점포 유형은 쉼표 목록 — 모르는 값 · 빈 값은 400', () => {
    expect(list({ storeTypes: 'DIRECT,FRANCHISE' })).toMatchObject({
      dto: { storeTypes: ['DIRECT', 'FRANCHISE'] },
      failed: [],
    });
    // 본사(HQ)는 2026-11-17 부터 받는 값이다
    expect(list({ storeTypes: 'HQ' }).failed).toEqual([]);
    expect(list({ storeTypes: 'BRANCH' }).failed).toEqual(['storeTypes']);
    expect(list({ storeTypes: '' }).failed).toEqual(['storeTypes']);
  });

  it.each(['', 'FOO', 'REVIEWING,'])('상태 %p 는 400', (status) =>
    expect(list({ status }).failed).toEqual(['status']),
  );

  it.each(['3,,5', 'a', '0', '2147483648'])('점포 %p 는 400', (storeIds) =>
    expect(list({ storeIds }).failed).toEqual(['storeIds']),
  );

  it('점포는 1000개까지(직원 목록과 같다)', () => {
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => i + 1).join(',');
    expect(list({ storeIds: ids(1000) }).failed).toEqual([]);
    expect(list({ storeIds: ids(1001) }).failed).toEqual(['storeIds']);
  });

  it('빈칸 이름은 없는 것, 51자는 400', () => {
    expect(list({ staffName: '  ' }).dto.staffName).toBeUndefined();
    expect(list({ staffName: '가'.repeat(51) }).failed).toEqual(['staffName']);
  });

  it.each([
    [{ month: '2026-13' }, 'month'],
    [{ month: '2026-9' }, 'month'],
    [{ pageSize: '30' }, 'pageSize'],
    [{ page: '0' }, 'page'],
    [{ page: '1000001' }, 'page'],
  ])('%p 는 400', (query, field) =>
    expect(list(query).failed).toEqual([field]),
  );
});

describe('SavePayslipDto (금액 저장)', () => {
  const save = (item: object) =>
    check(SavePayslipDto, {
      updatedAt: '2026-10-21T01:00:00.000Z',
      isPremiumApplied: true,
      isWithholdingApplied: false,
      items: [{ payslipItemMasterId: 1, ...item }],
    });

  // 음수는 DTO 가 받고, 정산 추가 공제 7개인지는 서비스가 가린다(WHALEERP-826)
  it.each([null, 0, 100_000_000, -1, -100_000_000])(
    '금액 %p 는 받는다',
    (amount) => expect(save({ amount }).failed).toEqual([]),
  );

  it.each([-100_000_001, 1.5, 100_000_001, '100', undefined])(
    '금액 %p 는 400',
    (amount) => expect(save({ amount }).failed).toEqual(['items']),
  );

  it.each([undefined, null, 0, 30, 61, 44_640])(
    '근무시간 %p 분은 받는다 — 30분 단위는 야간 · 휴일근로수당 줄만 서비스가 본다(WHALEERP-755, PR #317 리뷰)',
    (workMinutes) =>
      expect(save({ amount: 0, workMinutes }).failed).toEqual([]),
  );

  it.each([-30, 1.5, 44_670, '120'])(
    '근무시간 %p 분은 400 — 음수 · 정수가 아님 · 한 달 넘음',
    (workMinutes) =>
      expect(save({ amount: 0, workMinutes }).failed).toEqual(['items']),
  );

  it('근무시간 키가 없으면 undefined, null 은 null 그대로 — 전역 파이프(whitelist · transform)를 지나도 갈린다(옛 관리자 화면 호환, 최종 게이트)', async () => {
    // AppModule 의 전역 ValidationPipe 옵션을 옮겨 적었다 — 그쪽을 바꾸면 여기도 맞춘다
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const body = (item: object) => ({
      updatedAt: '2026-10-21T01:00:00.000Z',
      isPremiumApplied: true,
      isWithholdingApplied: false,
      items: [{ payslipItemMasterId: 4, amount: 30_000, ...item }],
    });
    const out = async (item: object) =>
      (
        (await pipe.transform(body(item), {
          type: 'body',
          metatype: SavePayslipDto,
        })) as SavePayslipDto
      ).items[0].workMinutes;
    expect(await out({})).toBeUndefined();
    expect(await out({ workMinutes: null })).toBeNull();
    expect(await out({ workMinutes: 120 })).toBe(120);
  });

  it.each([undefined, null, 'PERFECT_ATTENDANCE', 'A', `A${'B'.repeat(19)}`])(
    '상여 종류 코드 %p 는 받는다(WHALEERP-796)',
    (bonusTypeCode) =>
      expect(save({ amount: 0, bonusTypeCode }).failed).toEqual([]),
  );

  it.each(['', 'perfect', '1BONUS', 'A-B', `A${'B'.repeat(20)}`, 3])(
    '상여 종류 코드 %p 는 400 — 대문자로 시작하는 대문자 · 숫자 · 밑줄 20자까지',
    (bonusTypeCode) =>
      expect(save({ amount: 0, bonusTypeCode }).failed).toEqual(['items']),
  );

  it('금액 칸이 아예 없으면 400', () => {
    const dto = plainToInstance(SavePayslipDto, {
      updatedAt: '2026-10-21T01:00:00.000Z',
      isPremiumApplied: true,
      isWithholdingApplied: false,
      items: [{ payslipItemMasterId: 1 }],
    });
    expect(validateSync(dto).map((e) => e.property)).toEqual(['items']);
  });

  it('항목 id 0 · 101줄은 400', () => {
    expect(save({ payslipItemMasterId: 0, amount: 1 }).failed).toEqual([
      'items',
    ]);
    const many = check(SavePayslipDto, {
      updatedAt: '2026-10-21T01:00:00.000Z',
      isPremiumApplied: true,
      isWithholdingApplied: false,
      items: Array.from({ length: 101 }, (_, i) => ({
        payslipItemMasterId: i + 1,
        amount: 0,
      })),
    });
    expect(many.failed).toEqual(['items']);
  });
});

describe('SendPayslipsDto · CreatePayslipDto · PayslipMonthDto', () => {
  it('빈 점포 목록은 받는다 — 보낼 것이 없다는 뜻', () =>
    expect(
      check(SendPayslipsDto, { month: '2026-09', storeIds: [] }).failed,
    ).toEqual([]));

  it.each([[['1']], [Array.from({ length: 1001 }, (_, i) => i + 1)]])(
    '점포 %#번 경우는 400',
    (storeIds) =>
      expect(
        check(SendPayslipsDto, { month: '2026-09', storeIds }).failed,
      ).toEqual(['storeIds']),
  );

  it('점포 유형은 DIRECT · FRANCHISE 만', () => {
    expect(
      check(SendPayslipsDto, { month: '2026-09', storeTypes: ['FRANCHISE'] })
        .failed,
    ).toEqual([]);
    expect(
      check(SendPayslipsDto, { month: '2026-09', storeTypes: ['BRANCH'] })
        .failed,
    ).toEqual(['storeTypes']);
  });

  it('빈칸 이름은 없는 것', () =>
    expect(
      check(SendPayslipsDto, { month: '2026-09', staffName: '  ' }).dto
        .staffName,
    ).toBeUndefined());

  it.each([0, 2147483648])('직원 %p 는 400', (staffMemberId) =>
    expect(
      check(CreatePayslipDto, { staffMemberId, month: '2026-09' }).failed,
    ).toEqual(['staffMemberId']),
  );

  it('달 2026-00 은 400', () => {
    expect(check(PayslipMonthDto, { month: '2026-00' }).failed).toEqual([
      'month',
    ]);
    expect(check(SendPayslipsDto, { month: '2026-00' }).failed).toEqual([
      'month',
    ]);
  });
});

describe('SplitPayslipDeductionsDto ([합계로 나눠 넣기], PAY-25)', () => {
  const UPDATED = '2026-10-19T01:00:00.000Z';
  const body = (over: object = {}) => ({
    sheets: [
      { payslipId: 40, updatedAt: UPDATED },
      { payslipId: 41, updatedAt: UPDATED },
    ],
    totals: [{ payslipItemMasterId: 12, amount: 150_000 }],
    ...over,
  });

  it('장 둘 이상 · 항목 하나 이상, dryRun 은 빼도 된다 — 합계 0 도 받는다', () => {
    expect(check(SplitPayslipDeductionsDto, body()).failed).toEqual([]);
    expect(
      check(
        SplitPayslipDeductionsDto,
        body({
          dryRun: true,
          totals: [{ payslipItemMasterId: 12, amount: 0 }],
        }),
      ).failed,
    ).toEqual([]);
  });

  it('장이 하나 · 항목이 없음 · 음수 · 상한 초과 · dryRun 이 불리언이 아니면 400', () => {
    const failed = (over: object) =>
      check(SplitPayslipDeductionsDto, body(over)).failed;
    expect(failed({ sheets: [{ payslipId: 40, updatedAt: UPDATED }] })).toEqual(
      ['sheets'],
    );
    expect(failed({ totals: [] })).toEqual(['totals']);
    expect(
      failed({ totals: [{ payslipItemMasterId: 12, amount: -1 }] }),
    ).toEqual(['totals']);
    expect(
      failed({ totals: [{ payslipItemMasterId: 12, amount: 100_000_001 }] }),
    ).toEqual(['totals']);
    expect(
      failed({
        sheets: [
          { payslipId: 0, updatedAt: UPDATED },
          { payslipId: 41, updatedAt: 'x' },
        ],
      }),
    ).toEqual(['sheets']);
    expect(failed({ dryRun: 'yes' })).toEqual(['dryRun']);
  });

  it('dryRun 은 빼거나 true · false 만 — null 은 400(서비스가 false 로 읽어 미리 보기 대신 저장되지 않게)', () => {
    const failed = (over: object) =>
      check(SplitPayslipDeductionsDto, body(over)).failed;
    expect(failed({})).toEqual([]);
    expect(failed({ dryRun: true })).toEqual([]);
    expect(failed({ dryRun: false })).toEqual([]);
    expect(failed({ dryRun: null })).toEqual(['dryRun']);
  });

  it.each([
    { totals: [[]] },
    { totals: [[{ payslipItemMasterId: 12, amount: 150_000 }]] },
    { sheets: [[], []] },
    {
      sheets: [
        [{ payslipId: 40, updatedAt: UPDATED }],
        [{ payslipId: 41, updatedAt: UPDATED }],
      ],
    },
  ])(
    '원소가 객체가 아닌 중첩 배열 %j 은 전역 파이프에서 400(서비스가 ID 를 undefined 로 읽어 500 이 나지 않게)',
    async (over) => {
      // AppModule 의 전역 ValidationPipe 옵션을 옮겨 적었다 — 그쪽을 바꾸면 여기도 맞춘다
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });
      await expect(
        pipe.transform(body(over), {
          type: 'body',
          metatype: SplitPayslipDeductionsDto,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});
