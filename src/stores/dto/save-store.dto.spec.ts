import { plainToInstance } from 'class-transformer';
import { type ValidationError, validateSync } from 'class-validator';
import { SaveStoreDto, StoreBusinessInputDto } from './save-store.dto';

// 점포 연락처는 지역번호 · 휴대전화 · 050X 평생번호(12자리)를 받는다. DB CHECK(stores_phone_format)와 같은
// 범위여야 검증을 통과한 값이 DB 에서 500 으로 막히지 않는다.
describe('SaveStoreDto phone', () => {
  const phoneErrors = (phone: unknown) =>
    validateSync(plainToInstance(SaveStoreDto, { name: '점포', phone }))
      .filter((e) => e.property === 'phone')
      .flatMap((e) => Object.values(e.constraints ?? {}));

  it.each([
    ['021234567', '9자리 서울 지역번호'],
    ['0212345678', '10자리'],
    ['01012345678', '11자리 휴대전화'],
    ['050720331334', '12자리 050X 평생번호'],
  ])('%s (%s) 는 받는다', (phone) => {
    expect(phoneErrors(phone)).toEqual([]);
  });

  it.each(['02123456', '0507203313345', '0507-2033-1334'])(
    '%s 는 400 — 숫자 9~12자리만',
    (phone) => {
      expect(phoneErrors(phone)).toEqual([
        '점포 연락처는 숫자 9~12자리입니다.',
      ]);
    },
  );

  it('비우면 null 로 받는다', () => {
    expect(phoneErrors('')).toEqual([]);
  });
});

// 대표자 연락처도 점포 연락처와 같은 9~12자리다. DB CHECK(store_business_profiles_biz_ceo_phone_format)도
// 같은 범위로 넓혔다.
describe('StoreBusinessInputDto ceoPhone', () => {
  const ceoPhoneErrors = (ceoPhone: unknown) =>
    validateSync(plainToInstance(StoreBusinessInputDto, { ceoPhone }))
      .filter((e) => e.property === 'ceoPhone')
      .flatMap((e) => Object.values(e.constraints ?? {}));

  it.each(['021234567', '01012345678', '050720331334'])(
    '%s 는 받는다',
    (ceoPhone) => {
      expect(ceoPhoneErrors(ceoPhone)).toEqual([]);
    },
  );

  it.each(['02123456', '0507203313345', '010-1234-5678'])(
    '%s 는 400 — 숫자 9~12자리만',
    (ceoPhone) => {
      expect(ceoPhoneErrors(ceoPhone)).toEqual([
        '대표자 연락처는 숫자 9~12자리입니다.',
      ]);
    },
  );
});

// 점포 운영정보(2026-12-02) — 모두 선택이다. 묶음 규칙(일곱 요일 · 끝 > 시작 · 영업시간 안)은 서비스가 본다.
describe('SaveStoreDto 운영정보', () => {
  const flat = (e: ValidationError): string[] => [
    ...Object.values(e.constraints ?? {}),
    ...(e.children ?? []).flatMap(flat),
  ];
  const errorsOf = (body: Record<string, unknown>) =>
    validateSync(plainToInstance(SaveStoreDto, { name: '점포', ...body }), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }).flatMap(flat);

  it('보내지 않으면 기본값 — 빈 영업시간 · 빈 브레이크 타임 · 빈 편의시설', () => {
    const dto = plainToInstance(SaveStoreDto, { name: '점포' });
    expect(dto.businessHours).toEqual([]);
    expect(dto.breakTimes).toEqual({});
    expect(dto.amenities).toEqual([]);
    expect(errorsOf({})).toEqual([]);
  });

  it('점포 소개는 500자, 줄바꿈은 그대로 둔다(앞뒤 공백만 뺀다)', () => {
    expect(errorsOf({ introduction: 'a'.repeat(500) })).toEqual([]);
    expect(errorsOf({ introduction: 'a'.repeat(501) })).toEqual([
      '점포 소개는 500자까지입니다.',
    ]);
    const dto = plainToInstance(SaveStoreDto, {
      name: '점포',
      introduction: '  첫 줄\n둘째 줄  ',
    });
    expect(dto.introduction).toBe('첫 줄\n둘째 줄');
    expect(
      plainToInstance(SaveStoreDto, { name: '점포', introduction: ' ' })
        .introduction,
    ).toBeNull();
  });

  it('영업시간 시각은 10분 단위 HH:MM', () => {
    const day = (openTime: unknown) => ({
      businessHours: [
        {
          dayOfWeek: 'MON',
          isRegularHoliday: false,
          openTime,
          closeTime: '18:00',
        },
      ],
    });
    for (const ok of ['09:10', '00:00', '23:50'])
      expect(errorsOf(day(ok))).toEqual([]);
    for (const bad of ['09:05', '9:00', '24:00', '09:00:00', '23:55'])
      expect(errorsOf(day(bad))).toEqual(['시각은 10분 단위 HH:MM 입니다.']);
  });

  it('요일 · 정기 휴무 여부는 필수', () => {
    expect(
      errorsOf({ businessHours: [{ dayOfWeek: 'HOL', openTime: null }] }),
    ).toEqual(
      expect.arrayContaining([
        'dayOfWeek must be one of the following values: MON, TUE, WED, THU, FRI, SAT, SUN',
        'isRegularHoliday must be a boolean value',
      ]),
    );
  });

  it('브레이크 타임은 평일 · 주말, 시작 · 끝을 함께 받는다', () => {
    expect(
      errorsOf({
        breakTimes: {
          weekday: { startTime: '15:00', endTime: '16:00' },
          weekend: null,
        },
      }),
    ).toEqual([]);
    expect(
      errorsOf({ breakTimes: { weekday: { startTime: '15:00' } } }),
    ).toEqual(['시각은 10분 단위 HH:MM 입니다.']);
    expect(errorsOf({ breakTimes: { holiday: null } })).toEqual([
      'property holiday should not exist',
    ]);
  });

  it('편의시설은 StoreAmenity 값, 겹치면 400 — 서로 맞지 않는 값(유아의자 · 노키즈존)은 막지 않는다', () => {
    expect(
      errorsOf({ amenities: ['PARKING', 'NO_KIDS_ZONE', 'HIGH_CHAIR'] }),
    ).toEqual([]);
    expect(errorsOf({ amenities: ['PARKING', 'PARKING'] })).toEqual([
      '편의시설이 겹칩니다.',
    ]);
    expect(errorsOf({ amenities: ['SPA'] })).toHaveLength(1);
  });
});
