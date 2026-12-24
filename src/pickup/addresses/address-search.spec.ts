import {
  BadGatewayException,
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  AddressSearchService,
  cleanAddressKeyword,
  COORDINATE_NOT_FOUND,
  coordinateOfKakao,
  KEYWORD_ERRORS,
  KEYWORD_REJECTED,
  SEARCH_UNAVAILABLE,
} from './address-search';

// 바깥 API 는 가짜 fetch 로 바꾼다 — 응답 모양 · 오류 코드에 따른 갈래를 본다
describe('AddressSearchService', () => {
  const keys: Record<string, string | undefined> = {
    JUSO_API_KEY: 'juso-key',
    KAKAO_REST_API_KEY: 'kakao-key',
  };
  const service = new AddressSearchService({
    get: (k: string) => keys[k],
  } as unknown as ConfigService);
  let fetchMock: jest.SpyInstance;
  let errorLog: jest.SpyInstance;

  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  const juso = (errorCode: string, juso: unknown[] = [], errorMessage = '') =>
    json({
      results: { common: { errorCode, errorMessage, totalCount: '23' }, juso },
    });

  beforeEach(() => {
    keys.JUSO_API_KEY = 'juso-key';
    keys.KAKAO_REST_API_KEY = 'kakao-key';
    fetchMock = jest.spyOn(global, 'fetch');
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('search — 도로명주소 API', () => {
    it('검색어를 다듬어 10건씩 묻고, 결과를 옮겨 준다', async () => {
      fetchMock.mockImplementation(() =>
        juso('0', [
          {
            zipNo: '04524',
            roadAddr: '서울특별시 중구 세종대로 110 (태평로1가)',
            roadAddrPart1: '서울특별시 중구 세종대로 110',
            jibunAddr: '서울특별시 중구 태평로1가 31',
            bdNm: '서울특별시청',
          },
        ]),
      );
      await expect(service.search(' 세종대로; 110 ', 2)).resolves.toEqual({
        total: 23,
        items: [
          {
            zipCode: '04524',
            roadAddress: '서울특별시 중구 세종대로 110 (태평로1가)',
            roadAddressBase: '서울특별시 중구 세종대로 110',
            jibunAddress: '서울특별시 중구 태평로1가 31',
            buildingName: '서울특별시청',
          },
        ],
      });
      const [first] = fetchMock.mock.calls[0] as [string];
      const url = new URL(first);
      expect(url.searchParams.get('keyword')).toBe('세종대로 110');
      expect(url.searchParams.get('currentPage')).toBe('2');
      expect(url.searchParams.get('countPerPage')).toBe('10');
    });

    it('결과 목록이 null 이면 빈 결과이고, 글자가 아닌 칸은 빈 글자다', async () => {
      fetchMock
        .mockImplementationOnce(() =>
          json({
            results: {
              common: { errorCode: '0', totalCount: '0' },
              juso: null,
            },
          }),
        )
        .mockImplementationOnce(() =>
          juso('0', [
            { zipNo: 4524, roadAddr: '서울특별시 중구 세종대로 110' },
          ]),
        );
      await expect(service.search('세종대로', 1)).resolves.toEqual({
        total: 0,
        items: [],
      });
      await expect(service.search('세종대로', 1)).resolves.toEqual({
        total: 23,
        items: [
          {
            zipCode: '',
            roadAddress: '서울특별시 중구 세종대로 110',
            roadAddressBase: '',
            jibunAddress: '',
            buildingName: '',
          },
        ],
      });
    });

    it('다듬은 검색어가 2글자 미만이면 부르지 않는다', async () => {
      await expect(service.search(' ;가 ', 1)).resolves.toEqual({
        items: [],
        total: 0,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('승인키 오류(E0001 · E0014)와 키가 없을 때는 원인 대신 503 이고 error 로그를 남긴다 — 검색어는 남기지 않는다', async () => {
      for (const code of ['E0001', 'E0014']) {
        fetchMock.mockImplementationOnce(() => juso(code, [], '승인키 오류'));
        await expect(service.search('세종대로 비밀', 1)).rejects.toEqual(
          new ServiceUnavailableException(SEARCH_UNAVAILABLE),
        );
      }
      keys.JUSO_API_KEY = undefined;
      await expect(service.search('세종대로', 1)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(errorLog).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('비밀');
    });

    it('검색어 오류(E 코드)는 도로명주소 문구 대신 우리 문구로 400 이고, 로그에는 코드와 원래 문구만 남긴다', async () => {
      const warnLog = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      fetchMock
        .mockImplementationOnce(() =>
          juso('E0006', [], '주소를 상세히 입력해 주시기 바랍니다.'),
        )
        .mockImplementationOnce(() =>
          juso('E0099', [], '새 오류\n서울특별시 검색 불가'),
        );
      await expect(service.search('서울특별시', 1)).rejects.toEqual(
        new BadRequestException(KEYWORD_ERRORS.E0006),
      );
      await expect(service.search('서울특별시', 1)).rejects.toEqual(
        new BadRequestException(KEYWORD_REJECTED),
      );
      expect(warnLog.mock.calls).toEqual([
        ['주소 검색 오류 E0006 주소를 상세히 입력해 주시기 바랍니다.'],
        // 문구에 실려 온 검색어는 가린다
        ['주소 검색 오류 E0099 새 오류 *** 검색 불가'],
      ]);
    });

    it('시스템 오류(- 로 시작) · 연결 실패 · 다른 응답 모양은 502 다', async () => {
      fetchMock
        .mockImplementationOnce(() => juso('-999'))
        .mockImplementationOnce(() => Promise.reject(new Error('timeout')))
        .mockImplementationOnce(() => json({}))
        .mockImplementationOnce(() => json({}, 500))
        .mockImplementationOnce(() => json({ results: { common: {} } }))
        // 오류 코드가 글자가 아니다
        .mockImplementationOnce(() =>
          json({ results: { common: { errorCode: 0 } } }),
        )
        // 결과 목록이 배열이 아니거나 빈 칸이 섞였다
        .mockImplementationOnce(() =>
          json({ results: { common: { errorCode: '0' }, juso: {} } }),
        )
        .mockImplementationOnce(() => juso('0', [null]))
        .mockImplementationOnce(() => juso('0', [[]]))
        .mockImplementationOnce(() => juso(''))
        // E 코드도 시스템 오류도 아닌 코드 · 전체 수가 숫자가 아님
        .mockImplementationOnce(() => juso('X1'))
        .mockImplementationOnce(() =>
          json({ results: { common: { errorCode: '0' }, juso: [] } }),
        );
      for (let i = 0; i < 12; i += 1)
        await expect(service.search('세종대로', 1)).rejects.toBeInstanceOf(
          BadGatewayException,
        );
    });
  });

  describe('coordinate — 카카오 주소 검색', () => {
    it('도로명으로 못 찾으면 지번으로 묻고, 키는 헤더로만 보낸다', async () => {
      fetchMock
        .mockImplementationOnce(() => json({ documents: [] }))
        .mockImplementationOnce(() =>
          json({ documents: [{ x: '126.9783882', y: '37.5666103' }] }),
        );
      await expect(
        service.coordinate(['세종대로 110', '태평로1가 31']),
      ).resolves.toEqual({ latitude: 37.56661, longitude: 126.978388 });
      const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(new URL(url).searchParams.get('query')).toBe('태평로1가 31');
      expect(url).not.toContain('kakao-key');
      expect(init.headers).toEqual({ Authorization: 'KakaoAK kakao-key' });
    });

    it('둘 다 못 찾으면 F-LOCSET 문구로 404 다', async () => {
      fetchMock.mockImplementation(() => json({ documents: [] }));
      await expect(service.coordinate(['a', 'b'])).rejects.toEqual(
        new NotFoundException(COORDINATE_NOT_FOUND),
      );
    });

    it('401 · 403 · 키 없음은 503, 429 · 연결 실패 · 다른 모양은 502 다', async () => {
      fetchMock
        .mockImplementationOnce(() => json({}, 401))
        .mockImplementationOnce(() => json({}, 403));
      for (let i = 0; i < 2; i += 1)
        await expect(service.coordinate(['a'])).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
      fetchMock
        .mockImplementationOnce(() => json({}, 429))
        .mockImplementationOnce(() => Promise.reject(new Error('down')))
        .mockImplementationOnce(() => json({ documents: 'x' }));
      for (let i = 0; i < 3; i += 1)
        await expect(service.coordinate(['a'])).rejects.toBeInstanceOf(
          BadGatewayException,
        );
      keys.KAKAO_REST_API_KEY = undefined;
      await expect(service.coordinate(['a'])).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });
});

describe('cleanAddressKeyword', () => {
  it('특수문자 · SQL 예약어를 빼고 공백을 하나로, 80자까지', () => {
    expect(cleanAddressKeyword(` 세종대로'; DROP  110 `)).toBe('세종대로 110');
    expect(cleanAddressKeyword('가'.repeat(100))).toHaveLength(80);
  });
});

describe('coordinateOfKakao — x 가 경도, y 가 위도', () => {
  it('십진수 글자만 받고 범위를 넘거나 비면 모양이 다른 것이다', () => {
    expect(coordinateOfKakao({ documents: [] })).toEqual({ kind: 'none' });
    expect(coordinateOfKakao({ documents: [null] })).toEqual({
      kind: 'malformed',
    });
    expect(coordinateOfKakao(null)).toEqual({ kind: 'malformed' });
    expect(coordinateOfKakao({ documents: [{ x: '', y: '' }] })).toEqual({
      kind: 'malformed',
    });
    expect(coordinateOfKakao({ documents: [{ x: '127', y: '91' }] })).toEqual({
      kind: 'malformed',
    });
  });
});
