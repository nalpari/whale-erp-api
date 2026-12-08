import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminScopeService } from '../admin-scope/admin-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, kstDayStart, kstToday } from '../staff-members/kst-date';
import {
  AttendanceEditService,
  NothingChangedException,
} from './attendance-edit.service';
import type { BulkCorrectAttendanceDto } from './dto/attendance-edit.dto';

/** 한국 시각 그날 hh:mm */
const at = (day: Date, hh: number, mm = 0) =>
  new Date(kstDayStart(day).getTime() + (hh * 60 + mm) * 60_000);
const yesterday = addDays(kstToday(), -1);

type Punch = {
  attendanceRecordId: number;
  recordedAt: Date;
  reviewReason: string | null;
  entryMethod: 'SELF' | 'PROXY';
};
const punch = (
  attendanceRecordId: number,
  recordedAt: Date,
  reviewReason: string | null = null,
): Punch => ({
  attendanceRecordId,
  recordedAt,
  reviewReason,
  entryMethod: 'SELF',
});
/** pairOf 가 돌려주는 짝 */
const pairOf = (checkIn: Punch | null, checkOut: Punch | null) => ({
  staffMemberId: 7,
  storeId: 1,
  day: kstToday((checkIn ?? checkOut)!.recordedAt),
  checkIn,
  checkOut,
  ids: [checkIn, checkOut].flatMap((r) => (r ? [r.attendanceRecordId] : [])),
  hasReason: [checkIn, checkOut].some((r) => r?.reviewReason),
});

/** n 번째 호출의 첫 인자 */
const firstArg = (mock: jest.Mock, n: number) =>
  (mock.mock.calls as unknown[][])[n][0];

const overlap = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'ATTENDANCE_OVERLAP',
    message: '12/03 출퇴근 기록과 시간이 겹칩니다.',
  });
const changed = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code: 'ATTENDANCE_CHANGED',
    message:
      '그사이 다른 관리자가 이 기록을 고쳤습니다. 최신 기록을 다시 불러왔습니다.',
  });

describe('AttendanceEditService — 출퇴근 기록 일괄 보정(WHALEERP-792)', () => {
  let service: AttendanceEditService;
  let tx: {
    attendanceRecord: Record<string, jest.Mock>;
    attendanceCorrection: { create: jest.Mock };
    payslip: { findFirst: jest.Mock };
    staffMember: { findUniqueOrThrow: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let prisma: { $transaction: jest.Mock };
  let access: jest.SpyInstance;
  let correctPair: jest.SpyInstance;
  let readPair: jest.SpyInstance;
  let logError: jest.SpyInstance;
  const accessValue = {
    storeIds: [1],
    storeOf: new Map(),
    hides: () => false,
  };

  beforeEach(async () => {
    tx = {
      attendanceRecord: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({ attendanceRecordId: 99 }),
      },
      attendanceCorrection: { create: jest.fn().mockResolvedValue({}) },
      payslip: { findFirst: jest.fn().mockResolvedValue(null) },
      staffMember: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ accountId: 3 }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const module = await Test.createTestingModule({
      providers: [
        AttendanceEditService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminScopeService, useValue: {} },
      ],
    }).compile();
    service = module.get(AttendanceEditService);
    const internals = service as unknown as Record<
      string,
      (...args: any[]) => any
    >;
    access = jest.spyOn(internals, 'access').mockResolvedValue(accessValue);
    correctPair = jest.spyOn(internals, 'correctPair');
    readPair = jest.spyOn(internals, 'pairOf');
    logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  const body = (n: number, extra: object = {}): BulkCorrectAttendanceDto => ({
    items: Array.from({ length: n }, (_, i) => ({
      recordId: 101 + i,
      checkInTime: '09:00',
      checkOutTime: '18:00',
      ...extra,
    })),
    reason: '09-18 맞추기',
  });
  /** 저장 뒤 · 실패 뒤 다시 읽는 짝 — recordId 를 출근 기록 ID 로 */
  const savedPair = (recordId: number) =>
    pairOf(
      punch(recordId, at(yesterday, 9)),
      punch(recordId + 1000, at(yesterday, 18)),
    );
  const punchesOf = (recordId: number) => ({
    checkIn: {
      attendanceRecordId: recordId,
      recordedAt: at(yesterday, 9).toISOString(),
      time: '09:00',
    },
    checkOut: {
      attendanceRecordId: recordId + 1000,
      recordedAt: at(yesterday, 18).toISOString(),
      time: '18:00',
    },
  });
  /** index 가 셋을 통틀어 한 번씩 */
  const indexesOf = (r: {
    corrected: { index: number }[];
    unchanged: { index: number }[];
    failed: { index: number }[];
  }) =>
    [...r.corrected, ...r.unchanged, ...r.failed]
      .map((x) => x.index)
      .sort((a, b) => a - b);

  it('전부 성공 — 줄마다 따로 트랜잭션으로 단건과 같은 보정을 하고(같은 사유), 저장 뒤 짝을 돌려준다', async () => {
    correctPair
      .mockResolvedValueOnce({ isPayslipConfirmed: false })
      .mockResolvedValueOnce({ isPayslipConfirmed: true });
    readPair.mockImplementation((_db, _access, recordId: number) =>
      Promise.resolve(savedPair(recordId)),
    );

    const result = await service.bulkCorrect(9, body(2), {
      bpCodeId: 3,
      isPlatformCaller: false,
    });

    expect(access).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    // 일괄만 bulk — 퇴근 날을 짐작하지 않는다
    expect(correctPair).toHaveBeenNthCalledWith(
      1,
      tx,
      accessValue,
      9,
      101,
      {
        recordId: 101,
        checkInTime: '09:00',
        checkOutTime: '18:00',
        reason: '09-18 맞추기',
      },
      { bulk: true },
    );
    expect(correctPair).toHaveBeenNthCalledWith(
      2,
      tx,
      accessValue,
      9,
      102,
      expect.objectContaining({ recordId: 102, reason: '09-18 맞추기' }),
      { bulk: true },
    );
    // 저장 뒤 짝은 같은 트랜잭션에서 읽는다
    expect(readPair).toHaveBeenCalledWith(tx, accessValue, 101);
    expect(result).toEqual({
      corrected: [
        {
          index: 0,
          recordId: 101,
          isPayslipConfirmed: false,
          pair: punchesOf(101),
        },
        {
          index: 1,
          recordId: 102,
          isPayslipConfirmed: true,
          pair: punchesOf(102),
        },
      ],
      unchanged: [],
      failed: [],
      isPayslipConfirmed: true,
    });
  });

  it('일부 실패 — 걸린 줄만 failed(단건 상태 · code · 문장 · 지금 짝), 나머지는 저장한다. 404 줄의 짝은 null', async () => {
    correctPair
      .mockResolvedValueOnce({ isPayslipConfirmed: false })
      .mockRejectedValueOnce(overlap())
      .mockRejectedValueOnce(
        new BadRequestException('최근 3개월 안의 기록만 고칠 수 있습니다.'),
      )
      .mockRejectedValueOnce(
        new BadRequestException(
          '아직 오지 않은 시각은 등록할 수 없습니다. 퇴근이 출근보다 이르면 다음 날 퇴근입니다.',
        ),
      )
      .mockRejectedValueOnce(changed())
      .mockRejectedValueOnce(
        new NotFoundException('출퇴근 기록을 찾을 수 없습니다.'),
      );
    readPair.mockImplementation((_db, _access, recordId: number) =>
      recordId === 106
        ? Promise.reject(
            new NotFoundException('출퇴근 기록을 찾을 수 없습니다.'),
          )
        : Promise.resolve(savedPair(recordId)),
    );

    const result = await service.bulkCorrect(9, body(6));

    expect(result.corrected.map((c) => c.index)).toEqual([0]);
    expect(result.unchanged).toEqual([]);
    expect(result.failed).toEqual([
      {
        index: 1,
        recordId: 102,
        statusCode: 409,
        code: 'ATTENDANCE_OVERLAP',
        message: '12/03 출퇴근 기록과 시간이 겹칩니다.',
        pair: punchesOf(102),
      },
      {
        index: 2,
        recordId: 103,
        statusCode: 400,
        code: null,
        message: '최근 3개월 안의 기록만 고칠 수 있습니다.',
        pair: punchesOf(103),
      },
      {
        index: 3,
        recordId: 104,
        statusCode: 400,
        code: null,
        message:
          '아직 오지 않은 시각은 등록할 수 없습니다. 퇴근이 출근보다 이르면 다음 날 퇴근입니다.',
        pair: punchesOf(104),
      },
      {
        index: 4,
        recordId: 105,
        statusCode: 409,
        code: 'ATTENDANCE_CHANGED',
        message:
          '그사이 다른 관리자가 이 기록을 고쳤습니다. 최신 기록을 다시 불러왔습니다.',
        pair: punchesOf(105),
      },
      {
        index: 5,
        recordId: 106,
        statusCode: 404,
        code: null,
        message: '출퇴근 기록을 찾을 수 없습니다.',
        pair: null,
      },
    ]);
    // 실패 줄의 짝은 트랜잭션 밖에서 다시 읽는다
    expect(readPair).toHaveBeenCalledWith(prisma, accessValue, 102);
    expect(result.isPayslipConfirmed).toBe(false);
    expect(indexesOf(result)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('바뀐 값이 없는 줄은 실패가 아니라 unchanged — 짝을 다시 읽지 않는다', async () => {
    correctPair
      .mockRejectedValueOnce(new NothingChangedException())
      .mockResolvedValueOnce({ isPayslipConfirmed: false });
    readPair.mockImplementation((_db, _access, recordId: number) =>
      Promise.resolve(savedPair(recordId)),
    );

    const result = await service.bulkCorrect(9, body(2));

    expect(result.unchanged).toEqual([{ index: 0, recordId: 101 }]);
    expect(result.corrected.map((c) => c.index)).toEqual([1]);
    expect(result.failed).toEqual([]);
    expect(readPair).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      101,
    );
  });

  it('예상 못 한 오류는 그 줄의 500 ATTENDANCE_SAVE_FAILED — 연달아 3건이면 남은 줄은 시도하지 않고 같은 실패로 채운다', async () => {
    correctPair
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce({ isPayslipConfirmed: false }) // 성공하면 다시 센다
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(overlap()) // 업무 규칙 거절도 다시 센다
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'));
    readPair.mockImplementation((_db, _access, recordId: number) =>
      recordId === 101
        ? Promise.reject(new Error('connection lost'))
        : Promise.resolve(savedPair(recordId)),
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const result = await service.bulkCorrect(9, body(9));

    // 7줄째까지 시도하고 8 · 9줄째는 시도하지 않는다
    expect(correctPair).toHaveBeenCalledTimes(7);
    const saveFailed = (index: number, pair: unknown) => ({
      index,
      recordId: 101 + index,
      statusCode: 500,
      code: 'ATTENDANCE_SAVE_FAILED',
      message: '저장하지 못했습니다. 이 줄만 다시 시도해 주세요.',
      pair,
    });
    expect(result.failed).toEqual([
      saveFailed(0, null), // 짝 읽기도 실패하면 null
      saveFailed(2, punchesOf(103)),
      expect.objectContaining({ index: 3, code: 'ATTENDANCE_OVERLAP' }),
      saveFailed(4, punchesOf(105)),
      saveFailed(5, punchesOf(106)),
      saveFailed(6, punchesOf(107)),
      saveFailed(7, null), // 시도하지 않은 줄은 읽지 않는다
      saveFailed(8, null),
    ]);
    expect(result.corrected.map((c) => c.index)).toEqual([1]);
    expect(indexesOf(result)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    // 500 줄은 관리자 ID 와 stack 을 함께 남긴다
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('row 0 recordId 101 adminAccountId 9'),
      expect.stringContaining('connection lost'),
    );
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('STOPPED'));
  });

  it('실패 줄의 짝 다시 읽기 — 404 면 조용히 null, 404 가 아닌 오류도 null 이지만 warn 을 남긴다', async () => {
    correctPair
      .mockRejectedValueOnce(overlap())
      .mockRejectedValueOnce(overlap());
    readPair.mockImplementation((_db, _access, recordId: number) =>
      recordId === 101
        ? Promise.reject(
            new NotFoundException('출퇴근 기록을 찾을 수 없습니다.'),
          )
        : Promise.reject(new Error('connection lost')),
    );
    const logWarn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const result = await service.bulkCorrect(9, body(2));

    expect(result.failed.map((f) => f.pair)).toEqual([null, null]);
    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(logWarn).toHaveBeenCalledWith(
      expect.stringContaining('re-read FAILED recordId 102: connection lost'),
    );
  });

  describe('줄 하나의 보정은 단건 correct() 와 같은 본문을 탄다', () => {
    beforeEach(() => {
      correctPair.mockRestore();
      jest
        .spyOn(
          service as unknown as Record<string, (...args: any[]) => any>,
          'lockedPair',
        )
        .mockResolvedValue(
          pairOf(
            punch(101, at(yesterday, 9)),
            punch(102, at(yesterday, 18), 'OUT_OF_RADIUS_CHECKOUT'),
          ),
        );
      readPair.mockResolvedValue(savedPair(101));
    });
    const sameValues = {
      recordId: 101,
      checkInTime: '09:00',
      checkOutTime: '18:00',
      checkOutNextDay: false,
      expectedCheckInAt: at(yesterday, 9).toISOString(),
      expectedCheckOutAt: at(yesterday, 18).toISOString(),
    };

    it('확인 필요 사유가 남은 짝은 값이 같아도 보정이다 — 사유를 지우고 이력 한 건(같은 사유)', async () => {
      const result = await service.bulkCorrect(9, {
        items: [sameValues],
        reason: '확인함',
      });

      expect(result.corrected).toEqual([
        expect.objectContaining({ index: 0, recordId: 101 }),
      ]);
      expect(tx.attendanceCorrection.create).toHaveBeenCalledTimes(1);
      expect(firstArg(tx.attendanceCorrection.create, 0)).toMatchObject({
        data: { attendanceRecordId: 101, reason: '확인함', correctedBy: 9 },
      });
      expect(tx.attendanceRecord.update).toHaveBeenCalledTimes(2);
      expect(firstArg(tx.attendanceRecord.update, 1)).toMatchObject({
        where: { attendanceRecordId: 102 },
        data: { reviewReason: null, reviewedBy: 9 },
      });
    });

    it('사유가 없고 값이 같으면 unchanged — 이력 · 기록을 건드리지 않는다', async () => {
      jest
        .spyOn(
          service as unknown as Record<string, (...args: any[]) => any>,
          'lockedPair',
        )
        .mockResolvedValue(
          pairOf(punch(101, at(yesterday, 9)), punch(102, at(yesterday, 18))),
        );

      const result = await service.bulkCorrect(9, {
        items: [sameValues],
        reason: '맞추기',
      });

      expect(result).toEqual({
        corrected: [],
        unchanged: [{ index: 0, recordId: 101 }],
        failed: [],
        isPayslipConfirmed: false,
      });
      expect(tx.attendanceCorrection.create).not.toHaveBeenCalled();
      expect(tx.attendanceRecord.update).not.toHaveBeenCalled();
    });

    describe('출근이 있는 짝에 퇴근 시각을 보내면 checkOutNextDay 필수(일괄만, PR #341 리뷰)', () => {
      // 미래 시각에 걸리지 않게 그저께 09:00 → 어제 09:00(24시간 짝)
      const day = addDays(kstToday(), -2);
      const longPair = () =>
        pairOf(punch(201, at(day, 9)), punch(202, at(addDays(day, 1), 9)));
      const longRow = {
        recordId: 201,
        checkInTime: '08:55',
        checkOutTime: '09:00',
        expectedCheckInAt: at(day, 9).toISOString(),
        expectedCheckOutAt: at(addDays(day, 1), 9).toISOString(),
      };
      let lockedPair: jest.SpyInstance;
      beforeEach(() => {
        lockedPair = jest
          .spyOn(
            service as unknown as Record<string, (...args: any[]) => any>,
            'lockedPair',
          )
          .mockImplementation((_tx, _access, recordId: number) =>
            Promise.resolve(
              recordId === 201
                ? longPair()
                : pairOf(
                    punch(101, at(yesterday, 9)),
                    punch(102, at(yesterday, 18)),
                  ),
            ),
          );
        readPair.mockImplementation((_db, _access, recordId: number) =>
          Promise.resolve(recordId === 201 ? longPair() : savedPair(101)),
        );
      });

      it('빠지면 그 줄만 400(code null) · 기록 그대로, 다른 줄은 저장한다', async () => {
        const result = await service.bulkCorrect(9, {
          items: [
            longRow,
            {
              recordId: 101,
              checkInTime: '09:00',
              checkOutTime: '18:30',
              checkOutNextDay: false,
              expectedCheckInAt: at(yesterday, 9).toISOString(),
              expectedCheckOutAt: at(yesterday, 18).toISOString(),
            },
          ],
          reason: '맞추기',
        });

        expect(result.failed).toEqual([
          {
            index: 0,
            recordId: 201,
            statusCode: 400,
            code: null,
            message: '퇴근이 출근한 날인지 다음 날인지 함께 보내 주세요.',
            // 바뀌지 않은 지금 짝
            pair: {
              checkIn: {
                attendanceRecordId: 201,
                recordedAt: at(day, 9).toISOString(),
                time: '09:00',
              },
              checkOut: {
                attendanceRecordId: 202,
                recordedAt: at(addDays(day, 1), 9).toISOString(),
                time: '09:00',
              },
            },
          },
        ]);
        expect(result.corrected).toEqual([
          expect.objectContaining({ index: 1, recordId: 101 }),
        ]);
        // 201 짝에는 쓰지 않았다 — 기록 · 이력은 101 짝의 것뿐
        const updated = (
          tx.attendanceRecord.update.mock.calls as {
            where: { attendanceRecordId: number };
          }[][]
        ).map(([arg]) => arg.where.attendanceRecordId);
        expect(updated).toEqual([101, 102]);
        expect(tx.attendanceRecord.create).not.toHaveBeenCalled();
        expect(tx.attendanceCorrection.create).toHaveBeenCalledTimes(1);
        expect(firstArg(tx.attendanceCorrection.create, 0)).toMatchObject({
          data: { attendanceRecordId: 101 },
        });
      });

      it('checkOutNextDay true 면 다음 날 09:00 으로 저장한다', async () => {
        const result = await service.bulkCorrect(9, {
          items: [{ ...longRow, checkOutNextDay: true }],
          reason: '맞추기',
        });

        expect(result.corrected).toEqual([
          expect.objectContaining({ index: 0, recordId: 201 }),
        ]);
        expect(firstArg(tx.attendanceRecord.update, 0)).toMatchObject({
          where: { attendanceRecordId: 201 },
          data: { recordedAt: at(day, 8, 55) },
        });
        expect(firstArg(tx.attendanceRecord.update, 1)).toMatchObject({
          where: { attendanceRecordId: 202 },
          data: { recordedAt: at(addDays(day, 1), 9) },
        });
      });

      it('출근 미등록 짝은 checkOutNextDay 없이도 저장한다', async () => {
        lockedPair.mockResolvedValue(
          pairOf(null, punch(302, at(yesterday, 18))),
        );
        readPair.mockResolvedValue(savedPair(301));

        const result = await service.bulkCorrect(9, {
          items: [
            {
              recordId: 302,
              checkInTime: '09:00',
              checkOutTime: '18:00',
              expectedCheckOutAt: at(yesterday, 18).toISOString(),
            },
          ],
          reason: '출근 채우기',
        });

        expect(result.failed).toEqual([]);
        expect(result.corrected).toEqual([
          expect.objectContaining({ index: 0, recordId: 302 }),
        ]);
        expect(firstArg(tx.attendanceRecord.create, 0)).toMatchObject({
          data: { kind: 'CHECK_IN', recordedAt: at(yesterday, 9) },
        });
      });

      it('단건 correct() 는 그대로 — 빠져도 400 이 아니라 예전처럼 짐작한다(퇴근 09:00 이 출근 08:55 보다 늦어 같은 날)', async () => {
        await expect(
          service.correct(9, 201, { ...longRow, reason: '맞추기' }),
        ).resolves.toEqual({ isPayslipConfirmed: false });
        expect(firstArg(tx.attendanceRecord.update, 1)).toMatchObject({
          where: { attendanceRecordId: 202 },
          data: { recordedAt: at(day, 9) },
        });
      });
    });

    describe('일괄은 충돌 비교를 「시각을 입력해 주세요」 400 보다 먼저 본다(계약 리뷰 판단 3 ⓐ)', () => {
      // DB 에는 출근 · 퇴근이 다 있다 — 화면은 한쪽이 미등록인 짝으로 봤다
      const both = () =>
        pairOf(punch(101, at(yesterday, 9)), punch(102, at(yesterday, 18)));
      beforeEach(() => {
        jest
          .spyOn(
            service as unknown as Record<string, (...args: any[]) => any>,
            'lockedPair',
          )
          .mockResolvedValue(both());
        readPair.mockResolvedValue(both());
      });
      const bothPunches = {
        checkIn: {
          attendanceRecordId: 101,
          recordedAt: at(yesterday, 9).toISOString(),
          time: '09:00',
        },
        checkOut: {
          attendanceRecordId: 102,
          recordedAt: at(yesterday, 18).toISOString(),
          time: '18:00',
        },
      };
      const checkInOnly = {
        recordId: 101,
        checkInTime: '09:00',
        expectedCheckInAt: at(yesterday, 9).toISOString(),
      };

      it('퇴근 미등록으로 본 짝에 그사이 퇴근이 생겼으면 409 ATTENDANCE_CHANGED · 지금 짝(퇴근 포함)', async () => {
        const result = await service.bulkCorrect(9, {
          items: [checkInOnly],
          reason: '맞추기',
        });

        expect(result.failed).toEqual([
          {
            index: 0,
            recordId: 101,
            statusCode: 409,
            code: 'ATTENDANCE_CHANGED',
            message:
              '그사이 다른 관리자가 이 기록을 고쳤습니다. 최신 기록을 다시 불러왔습니다.',
            pair: bothPunches,
          },
        ]);
        expect(result.failed[0].pair?.checkOut).not.toBeNull();
        expect(tx.attendanceRecord.update).not.toHaveBeenCalled();
        expect(tx.attendanceCorrection.create).not.toHaveBeenCalled();
      });

      it('출근 미등록으로 본 짝에 그사이 출근이 생겼으면 409 ATTENDANCE_CHANGED', async () => {
        const result = await service.bulkCorrect(9, {
          items: [
            {
              recordId: 102,
              checkOutTime: '18:00',
              expectedCheckOutAt: at(yesterday, 18).toISOString(),
            },
          ],
          reason: '맞추기',
        });

        expect(result.failed).toEqual([
          expect.objectContaining({
            index: 0,
            recordId: 102,
            statusCode: 409,
            code: 'ATTENDANCE_CHANGED',
            pair: bothPunches,
          }),
        ]);
        expect(tx.attendanceRecord.update).not.toHaveBeenCalled();
      });

      it('단건 correct() 는 그대로 — 같은 상황이면 400 「퇴근 시각을 입력해 주세요.」', async () => {
        const error = await service
          .correct(9, 101, { ...checkInOnly, reason: '맞추기' })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: '퇴근 시각을 입력해 주세요.',
        });
      });
    });

    it('단건 correct() 의 「바뀐 값이 없습니다.」 400 은 그대로다', async () => {
      jest
        .spyOn(
          service as unknown as Record<string, (...args: any[]) => any>,
          'lockedPair',
        )
        .mockResolvedValue(
          pairOf(punch(101, at(yesterday, 9)), punch(102, at(yesterday, 18))),
        );

      const error = await service
        .correct(9, 101, { ...sameValues, reason: '맞추기' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: '바뀐 값이 없습니다.',
      });
    });
  });
});
