import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Injectable,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../../auth/auth.decorators';
import { AddressSearchService } from './address-search';
import {
  AddressCoordinateRequestDto,
  AddressCoordinateResponseDto,
  AddressSearchRequestDto,
  AddressSearchResponseDto,
} from './dto/address.dto';

/** 한도를 넘었을 때의 문구만 바꾼다. */
@Injectable()
export class AddressThrottlerGuard extends ThrottlerGuard {
  protected getErrorMessage(): Promise<string> {
    return Promise.resolve('요청이 많아 잠시 뒤에 다시 검색할 수 있습니다.');
  }
}

/**
 * 위치 설정의 주소 검색 (F-LOCSET) — 승인키를 숨기고 도로명주소 API · 카카오 주소 검색을 대신 부른다.
 * 로그인 없이 바깥의 한도 있는 키를 쓰고, 그 키를 관리자 웹과 나눠 쓰므로 같은 IP 는 분당 30건까지다.
 * 계정 축은 로그인용이라 뺀다. IP 는 TRUST_PROXY 가 믿을 때만 앞단이 넘긴 실제 IP 다.
 * 검색어와 고른 주소는 주소(URL)가 아니라 요청 본문으로 받는다 — 앞단 접속 기록에 남지 않게. 조회라 200 이다.
 */
@Public()
@UseGuards(AddressThrottlerGuard)
@Throttle({ ip: { limit: 30, ttl: 60_000 } })
@SkipThrottle({ account: true })
@ApiTooManyRequestsResponse({ description: '같은 IP 의 분당 한도(30건)' })
@Controller('pickup/addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressSearchService) {}

  @ApiOperation({ summary: '주소 검색 (픽업 API 11)' })
  @Post('search')
  @HttpCode(200)
  search(
    @Body() { keyword, page }: AddressSearchRequestDto,
  ): Promise<AddressSearchResponseDto> {
    return this.addresses.search(keyword, page ?? 1);
  }

  @ApiOperation({ summary: '주소의 좌표 (픽업 API 11)' })
  @Post('coordinates')
  @HttpCode(200)
  coordinates(
    @Body() { roadAddress, jibunAddress }: AddressCoordinateRequestDto,
  ): Promise<AddressCoordinateResponseDto> {
    const queries = [roadAddress, jibunAddress]
      .map((q) => q?.trim())
      .filter((q): q is string => !!q);
    if (!queries.length)
      throw new BadRequestException('도로명주소나 지번주소가 없습니다.');
    return this.addresses.coordinate(queries);
  }
}
