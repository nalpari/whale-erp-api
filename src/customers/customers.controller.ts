import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../auth/auth.decorators';
// 데코레이터가 붙은 시그니처에서만 쓰는 타입이라 import type 이어야 한다.
import type { AuthUser } from '../auth/auth.types';
import { MenuPermission } from '../auth/menu-permission.guard';
import { parseRouteId } from '../common/route-id';
import { CUSTOMER_NOT_FOUND, CustomersService } from './customers.service';
import {
  CustomerDetailResponseDto,
  CustomerListResponseDto,
} from './dto/customer.response.dto';
import { ListCustomersDto } from './dto/list-customers.dto';

/**
 * 픽업오더 회원 정보 관리(메뉴 MN000202). 메뉴는 경로 첫 단계 `/customers` 로 정해지고, 그 위에 플랫폼 계정(플랫폼 BP 의
 * PM · PA)이어야 한다(platformOnly). 보기만 한다.
 */
@ApiBearerAuth()
@ApiForbiddenResponse({ description: '메뉴 권한 없음 · 플랫폼 계정이 아님' })
@UserTypes('admin')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  /** 목록. 가입 일시 최신순, 이름 · 이메일 · 휴대폰번호는 가린다. 탈퇴 회원은 셋 다 null. */
  @Get()
  @MenuPermission('read', { platformOnly: true })
  @ApiBadRequestResponse({ description: '검색 조건 형식' })
  list(@Query() query: ListCustomersDto): Promise<CustomerListResponseDto> {
    return this.customers.list(query);
  }

  /** 상세. 가리지 않는다 — 연 관리자와 시각을 customer_view_logs 에 기록하고, 기록하지 못하면 상세도 주지 않는다. */
  @Get(':id')
  @MenuPermission('read', { platformOnly: true })
  @ApiNotFoundResponse({ description: '없는 회원' })
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<CustomerDetailResponseDto> {
    const id = parseRouteId(rawId);
    if (id === null) throw new NotFoundException(CUSTOMER_NOT_FOUND);
    return this.customers.detail(id, user.id);
  }
}
