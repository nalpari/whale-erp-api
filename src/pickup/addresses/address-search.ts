// 주소 검색 · 좌표 — 관리자 웹(whale-erp-front src/lib/address-search.ts)과 같은 바깥 API · 같은 키를 쓴다 (F-LOCSET).
// 키는 서버에만 둔다. 검색어와 고른 주소는 저장하지도 로그에 남기지도 않는다(F-LOCSET:70) — 로그에는 오류 코드와 바깥 API 의 오류 문구만 남긴다.
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AddressItemDto } from './dto/address.dto';

const JUSO_ENDPOINT = 'https://business.juso.go.kr/addrlink/addrLinkApi.do';
const KAKAO_ENDPOINT = 'https://dapi.kakao.com/v2/local/search/address.json';
export const ADDRESS_PAGE_SIZE = 10;
const TIMEOUT_MS = 5_000;

export const SEARCH_UNAVAILABLE = '지금은 주소를 검색할 수 없습니다.';
export const SEARCH_FAILED = '주소를 검색하지 못했습니다.';
export const COORDINATE_UNAVAILABLE = '지금은 주소의 위치를 찾을 수 없습니다.';
/** F-LOCSET 예외 문구 */
export const COORDINATE_NOT_FOUND = '이 주소의 위치를 찾지 못했습니다.';
export const COORDINATE_FAILED = '주소의 위치를 확인하지 못했습니다.';

/**
 * 도로명주소 검색어 오류(E 코드)에 고객이 보는 우리 문구 — 도로명주소가 준 문구는 고객에게 넘기지 않는다.
 * 코드의 뜻은 도로명주소 개발자센터 안내를 따랐다. 표에 없는 E 코드는 KEYWORD_REJECTED 다.
 */
export const KEYWORD_ERRORS: Record<string, string> = {
  E0005: '검색어가 없습니다.',
  E0006: '시·도나 시·군·구 이름만으로는 주소를 찾을 수 없습니다.',
  E0008: '검색어가 한 글자입니다.',
  E0009: '숫자만으로는 주소를 찾을 수 없습니다.',
  E0010: '검색어가 너무 깁니다.',
  E0011: '검색어의 숫자가 너무 깁니다.',
  E0012: '특수문자와 숫자만으로는 주소를 찾을 수 없습니다.',
  E0013: '검색어에 쓸 수 없는 낱말이나 특수문자가 있습니다.',
  E0015: '검색 결과가 너무 많습니다.',
};
export const KEYWORD_REJECTED = '이 검색어로는 주소를 찾을 수 없습니다.';

type JusoResponse = {
  results?: {
    common?: {
      errorCode?: unknown;
      errorMessage?: unknown;
      totalCount?: string;
    };
    juso?: unknown;
  };
};

type JusoItem = Record<
  'zipNo' | 'roadAddr' | 'roadAddrPart1' | 'jibunAddr' | 'bdNm',
  unknown
>;
/** 글자가 아닌 칸은 빈 글자로 준다 */
const text = (value: unknown) => (typeof value === 'string' ? value : '');

@Injectable()
export class AddressSearchService {
  private readonly logger = new Logger(AddressSearchService.name);

  constructor(private readonly config: ConfigService) {}

  /** 도로명주소 API. 다듬은 검색어가 2글자 미만이면 부르지 않고 빈 결과다. 캐시하지 않는다 — 오류도 HTTP 200 으로 온다. */
  async search(
    rawKeyword: string,
    page: number,
  ): Promise<{ items: AddressItemDto[]; total: number }> {
    const key = this.config.get<string>('JUSO_API_KEY');
    if (!key) {
      this.logger.error('JUSO_API_KEY 가 없어 주소를 검색하지 못한다');
      throw new ServiceUnavailableException(SEARCH_UNAVAILABLE);
    }
    const keyword = cleanAddressKeyword(rawKeyword);
    if (keyword.length < 2) return { items: [], total: 0 };
    const params = new URLSearchParams({
      confmKey: key,
      currentPage: String(page),
      countPerPage: String(ADDRESS_PAGE_SIZE),
      keyword,
      resultType: 'json',
    });
    let response: Response;
    try {
      response = await fetch(`${JUSO_ENDPOINT}?${params}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.error(`주소 검색 API 에 닿지 못했다: ${messageOf(error)}`);
      throw new BadGatewayException(SEARCH_FAILED);
    }
    if (!response.ok) {
      this.logger.error(`주소 검색 API 오류 HTTP ${response.status}`);
      throw new BadGatewayException(SEARCH_FAILED);
    }
    const body = (await response.json().catch((error: unknown) => {
      this.logger.error(`주소 검색 응답을 읽지 못했다: ${messageOf(error)}`);
      return null;
    })) as JusoResponse | null;
    const common = body?.results?.common;
    const code = common?.errorCode;
    if (typeof code !== 'string' || !code) {
      this.logger.error('주소 검색 응답 모양이 다르다');
      throw new BadGatewayException(SEARCH_FAILED);
    }
    // 로그에는 코드와 도로명주소 문구만 남긴다 — 문구에 검색어가 실려 와도 가리고, 줄바꿈 · 긴 글은 다듬는다
    const message = common?.errorMessage;
    const detail =
      typeof message === 'string'
        ? `${code} ${message.replaceAll(keyword, '***').replace(/\s+/g, ' ').slice(0, 200)}`
        : code;
    // 승인키 오류(E0001) · 기간이 지난 개발 승인키(E0014) — 고객이 고칠 수 없는 설정 오류다
    if (code === 'E0001' || code === 'E0014') {
      this.logger.error(`주소 검색 승인키 오류 ${detail}`);
      throw new ServiceUnavailableException(SEARCH_UNAVAILABLE);
    }
    // 도로명주소 시스템 오류(-999 등) — 검색어 탓이 아니다
    if (code.startsWith('-')) {
      this.logger.error(`주소 검색 시스템 오류 ${detail}`);
      throw new BadGatewayException(SEARCH_FAILED);
    }
    // E 코드는 검색어 문제다 — 우리 문구로 바꿔 준다
    if (/^E\d{4}$/.test(code)) {
      this.logger.warn(`주소 검색 오류 ${detail}`);
      throw new BadRequestException(KEYWORD_ERRORS[code] ?? KEYWORD_REJECTED);
    }
    const found = body?.results?.juso ?? [];
    const totalCount = common?.totalCount;
    if (
      code !== '0' ||
      typeof totalCount !== 'string' ||
      !/^\d+$/.test(totalCount) ||
      !Array.isArray(found) ||
      found.some(
        (j: unknown) => !j || typeof j !== 'object' || Array.isArray(j),
      )
    ) {
      this.logger.error(`주소 검색 응답 모양이 다르다 ${code}`);
      throw new BadGatewayException(SEARCH_FAILED);
    }
    return {
      total: Number(totalCount),
      items: (found as JusoItem[]).map((j) => ({
        zipCode: text(j.zipNo),
        roadAddress: text(j.roadAddr),
        // 참고항목이 붙은 roadAddr 로 대신하지 않는다(카카오가 못 찾는다) — 없으면 비우고 지번으로 묻는다
        roadAddressBase: text(j.roadAddrPart1),
        jibunAddress: text(j.jibunAddr),
        buildingName: text(j.bdNm),
      })),
    };
  }

  /** 카카오 「주소 검색」 — 참고항목을 뺀 도로명주소를 먼저, 못 찾으면 지번주소로 묻는다. */
  async coordinate(
    queries: string[],
  ): Promise<{ latitude: number; longitude: number }> {
    const key = this.config.get<string>('KAKAO_REST_API_KEY');
    if (!key) {
      this.logger.error('KAKAO_REST_API_KEY 가 없어 좌표를 찾지 못한다');
      throw new ServiceUnavailableException(COORDINATE_UNAVAILABLE);
    }
    for (const query of queries) {
      let response: Response;
      try {
        response = await fetch(
          `${KAKAO_ENDPOINT}?${new URLSearchParams({ query, size: '1' })}`,
          {
            headers: { Authorization: `KakaoAK ${key}` },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
      } catch (error) {
        this.logger.error(
          `카카오 주소 검색에 닿지 못했다: ${messageOf(error)}`,
        );
        throw new BadGatewayException(COORDINATE_FAILED);
      }
      if (!response.ok) {
        // 401 키 오류 · 403 앱에 카카오맵이 꺼짐은 매번 실패하는 설정 오류다. 429 는 사용량 초과(잠시 뒤 풀린다)
        if (response.status === 401 || response.status === 403) {
          this.logger.error(
            `카카오 주소 검색 설정 오류 HTTP ${response.status}`,
          );
          throw new ServiceUnavailableException(COORDINATE_UNAVAILABLE);
        }
        this.logger.warn(`카카오 주소 검색 오류 HTTP ${response.status}`);
        throw new BadGatewayException(COORDINATE_FAILED);
      }
      const coordinate = coordinateOfKakao(
        await response.json().catch((error: unknown) => {
          this.logger.error(
            `카카오 주소 검색 응답을 읽지 못했다: ${messageOf(error)}`,
          );
          return null;
        }),
      );
      if (coordinate.kind === 'found')
        return {
          latitude: coordinate.latitude,
          longitude: coordinate.longitude,
        };
      if (coordinate.kind === 'malformed') {
        this.logger.error('카카오 주소 검색 응답 모양이 다르다');
        throw new BadGatewayException(COORDINATE_FAILED);
      }
    }
    throw new NotFoundException(COORDINATE_NOT_FOUND);
  }
}

/**
 * 검색어 다듬기 — 도로명주소 API 안내대로 특수문자와 SQL 예약어처럼 보이는 낱말은 빼고 보낸다.
 * 그대로 보내면 API 가 오류(E0012 특수문자 · E0013 SQL 예약어)로 돌려준다. 관리자 웹과 같다.
 */
export function cleanAddressKeyword(raw: string): string {
  return raw
    .replace(/[%=><[\]\\'";]/g, ' ')
    .replace(
      /\b(OR|SELECT|INSERT|DELETE|UPDATE|CREATE|DROP|EXEC|UNION|FETCH|DECLARE|TRUNCATE)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

type KakaoCoordinate =
  | { kind: 'found'; latitude: number; longitude: number }
  /** 이 주소로는 찾은 것이 없다 — 다음 주소로 다시 묻는다 */
  | { kind: 'none' }
  /** 응답 모양이 다르다 */
  | { kind: 'malformed' };

/** 십진수 글자만 받는다 — Number() 는 "" 를 0 으로 읽어 (0, 0) 같은 틀린 좌표가 된다. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

function decimalOf(value: unknown, limit: number): number | null {
  if (typeof value !== 'string' || !DECIMAL.test(value)) return null;
  const n = Number(value);
  return Math.abs(n) <= limit ? Number(n.toFixed(6)) : null;
}

/** 카카오 응답은 x 가 경도, y 가 위도다. 소수 6자리(점포 칸과 같다). */
export function coordinateOfKakao(body: unknown): KakaoCoordinate {
  const documents = (body as { documents?: unknown } | null)?.documents;
  if (!Array.isArray(documents)) return { kind: 'malformed' };
  if (!documents.length) return { kind: 'none' };
  const first = documents[0] as { x?: unknown; y?: unknown } | null;
  if (!first || typeof first !== 'object') return { kind: 'malformed' };
  const latitude = decimalOf(first.y, 90);
  const longitude = decimalOf(first.x, 180);
  if (latitude === null || longitude === null) return { kind: 'malformed' };
  return { kind: 'found', latitude, longitude };
}

/** 오류 이름만 남긴다 — JSON 해석 오류의 메시지에는 응답 본문 일부가 실린다. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
