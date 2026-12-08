import { API_ENUMS } from '../enums/api-enums';
import {
  BUSINESS_VERIFICATION_RESULT_LABELS,
  canTransition,
  floorLabel,
  missingForHqOperation,
  missingForOperation,
  OPERATION_REQUIREMENT_LABELS,
  regionOf,
  retainEndDate,
  statusLabel,
  type StoreStatus,
  storeTypeLabel,
} from './store-format';

describe('store-format', () => {
  describe('라벨', () => {
    it('상태 · 유형은 한글로, 모르는 값은 그대로 보인다(DB 에 제약이 없다)', () => {
      expect(statusLabel('OPERATING')).toBe('운영');
      expect(statusLabel('PAUSED')).toBe('PAUSED');
      expect(storeTypeLabel('FRANCHISE')).toBe('가맹점포');
      expect(storeTypeLabel('HQ')).toBe('HQ');
    });

    it('운영 조건 · 인증 결과는 GET /enums 로 한글을 준다(API 전용 enum)', () => {
      expect(API_ENUMS.StoreOperationRequirement).toEqual(
        Object.entries(OPERATION_REQUIREMENT_LABELS),
      );
      expect(API_ENUMS.StoreBusinessVerificationResult).toEqual(
        Object.entries(BUSINESS_VERIFICATION_RESULT_LABELS),
      );
    });
  });

  describe('canTransition', () => {
    it.each([
      ['NOT_OPERATING', 'NOT_OPERATING', true],
      ['NOT_OPERATING', 'OPERATING', true],
      ['NOT_OPERATING', 'CLOSED', true],
      ['OPERATING', 'OPERATING', true],
      ['OPERATING', 'CLOSED', true],
      ['OPERATING', 'NOT_OPERATING', false],
      ['CLOSED', 'CLOSED', false],
      ['CLOSED', 'OPERATING', false],
      ['CLOSED', 'NOT_OPERATING', false],
    ] as [string, StoreStatus, boolean][])(
      '%s → %s 는 %s',
      (from, to, allowed) => {
        expect(canTransition(from, to)).toBe(allowed);
      },
    );
  });

  describe('missingForOperation', () => {
    const ready = {
      bizRegistrationNumber: '1234567890',
      latitude: 37.5,
      longitude: 127.0,
      address: '서울특별시 서초구 서초대로 1',
      phone: '0212345678',
      bpAccountStatusCode: 'ACTIVE',
    };

    it('인증 · 좌표 · 주소 · 연락처 · 사용 중 BP 가 다 있으면 빈 목록', () => {
      expect(missingForOperation(ready)).toEqual([]);
    });

    it('좌표는 0 도 값이다 — 위도 · 경도 중 하나라도 없으면 모자란다', () => {
      expect(
        missingForOperation({ ...ready, latitude: 0, longitude: 0 }),
      ).toEqual([]);
      expect(missingForOperation({ ...ready, longitude: null })).toEqual([
        'COORDINATES',
      ]);
    });

    it('점포 주소(기본주소) · 점포 연락처가 비면 모자란다 — 공백만 있어도 빈 값이다', () => {
      expect(missingForOperation({ ...ready, address: null })).toEqual([
        'ADDRESS',
      ]);
      expect(missingForOperation({ ...ready, phone: '' })).toEqual(['PHONE']);
      expect(missingForOperation({ ...ready, address: '  ' })).toEqual([
        'ADDRESS',
      ]);
    });

    it('모자란 것을 모두, 라벨 순서대로 준다', () => {
      expect(
        missingForOperation({
          bizRegistrationNumber: null,
          latitude: null,
          longitude: null,
          address: null,
          phone: null,
          bpAccountStatusCode: 'INACTIVE',
        }),
      ).toEqual([
        'BUSINESS_VERIFICATION',
        'COORDINATES',
        'ADDRESS',
        'PHONE',
        'BP_INACTIVE',
      ]);
      expect(OPERATION_REQUIREMENT_LABELS).toMatchObject({
        ADDRESS: '점포 주소',
        PHONE: '점포 연락처',
      });
    });
  });

  describe('missingForHqOperation — 본사는 주소 · 연락처를 보지 않는다(본사에 점포 연락처 칸이 없다)', () => {
    it('인증 · 좌표 · BP 사용만 본다', () => {
      expect(
        missingForHqOperation({
          bizRegistrationNumber: '1234567890',
          latitude: 37.5,
          longitude: 127,
          bpAccountStatusCode: 'ACTIVE',
        }),
      ).toEqual([]);
      expect(
        missingForHqOperation({
          bizRegistrationNumber: null,
          latitude: null,
          longitude: 127,
          bpAccountStatusCode: 'INACTIVE',
        }),
      ).toEqual(['BUSINESS_VERIFICATION', 'COORDINATES', 'BP_INACTIVE']);
    });
  });

  it('regionOf 는 기본주소의 앞 두 마디, 주소가 없으면 null', () => {
    expect(regionOf('서울특별시 강남구 테헤란로 123')).toBe(
      '서울특별시 강남구',
    );
    expect(regionOf('  세종특별자치시  ')).toBe('세종특별자치시');
    expect(regionOf(null)).toBeNull();
    expect(regionOf(' ')).toBeNull();
  });

  it('retainEndDate 는 한국 날짜 + 5년 — UTC 로는 전날인 한국 오전도 그 날짜로 센다', () => {
    // 2026-10-14 08:00 KST = 2026-10-13T23:00Z
    expect(retainEndDate(new Date('2026-10-13T23:00:00Z'))).toEqual(
      new Date('2031-10-14T00:00:00Z'),
    );
    // 윤일은 그 해 2월 말일로
    expect(retainEndDate(new Date('2028-02-29T03:00:00Z'))).toEqual(
      new Date('2033-02-28T00:00:00Z'),
    );
  });

  it('floorLabel 은 있는 칸만 이어 쓴다', () => {
    expect(
      floorLabel({
        floorTypeCode: 'GROUND',
        floorNumber: 1,
        floorAreaPyeong: '18.0',
        floorAreaSqm: '59.5',
        seatCount: 24,
      }),
    ).toBe('지상 1층 · 18평 · 59.5㎡ · 24석');
    expect(
      floorLabel({
        floorTypeCode: 'BASEMENT',
        floorNumber: null,
        floorAreaPyeong: null,
        floorAreaSqm: null,
        seatCount: 0,
      }),
    ).toBe('지하 · 0석');
  });
});
