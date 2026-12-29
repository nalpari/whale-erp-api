import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Public, UserTypes } from '../../auth/auth.decorators';
import { parseRouteId } from '../../common/route-id';
import {
  CurrentCustomer,
  type CustomerPrincipal,
} from '../customers/current-customer.decorator';
import { CartsService } from './carts.service';
import { CartDto } from './dto/cart.dto';
import {
  AddCartItemDto,
  ChangeCartOptionsDto,
  ChangeCartQuantityDto,
  DeviceCartDto,
} from './dto/cart.request.dto';

/**
 * 내 장바구니 (F-CRTEDT) — 로그인한 회원만(고객 토큰).
 * 쓰는 경로는 모두 바뀐 장바구니를 장바구니 열기와 같은 값으로 준다.
 */
@ApiBearerAuth()
@UserTypes('customer')
@ApiUnauthorizedResponse({
  description: '고객 토큰이 없거나 끝난 접속 · 탈퇴한 회원',
})
@Controller('pickup/me/cart')
export class CartsController {
  constructor(private readonly carts: CartsService) {}

  @ApiOperation({
    summary: '장바구니 열기',
    description:
      '앱에 보이지 않는 점포 · 지워진 메뉴 · 운영을 멈춘 옵션을 정리하고 notices 로 알린다. 품절 · 주문받기 · 가격은 보지 않는다.',
  })
  @Get()
  open(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
  ): Promise<CartDto> {
    return this.carts.open(customerId);
  }

  @ApiOperation({
    summary: '로그인 때 기기 장바구니 옮기기',
    description:
      '기기 장바구니가 비었으면 서버 장바구니를 그대로 쓴다. 둘 다 있으면 기기 장바구니로 바꾸고 CART_REPLACED 를 알린다.',
  })
  @Put()
  replace(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Body() body: DeviceCartDto,
  ): Promise<CartDto> {
    return this.carts.replace(customerId, body);
  }

  @ApiOperation({ summary: '담기' })
  @ApiNotFoundResponse({
    description: 'STORE_NOT_FOUND — 앱에 보이지 않는 점포',
  })
  @ApiConflictResponse({
    description:
      'CART_OTHER_STORE(cartStoreId) · CART_FULL · STORE_NOT_OPEN · LINE_NOT_ORDERABLE(issues)',
  })
  @Post('items')
  @HttpCode(200)
  add(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Body() { replaceOtherStore, ...line }: AddCartItemDto,
  ): Promise<CartDto> {
    const { storeId, ...rest } = line;
    return this.carts.add(customerId, {
      storeId,
      line: rest,
      replaceOtherStore: replaceOtherStore ?? false,
    });
  }

  @ApiOperation({ summary: '수량 바꾸기' })
  @ApiNotFoundResponse({ description: 'CART_ITEM_NOT_FOUND' })
  @Patch('items/:cartItemId')
  changeQuantity(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('cartItemId') cartItemId: string,
    @Body() { quantity }: ChangeCartQuantityDto,
  ): Promise<CartDto> {
    return this.carts.changeQuantity(customerId, idOf(cartItemId), quantity);
  }

  @ApiOperation({
    summary: '옵션 바꾸기',
    description: '바꾼 결과가 다른 줄과 같으면 그 줄을 이 줄에 합친다.',
  })
  @ApiNotFoundResponse({ description: 'CART_ITEM_NOT_FOUND · STORE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'LINE_NOT_ORDERABLE(issues)' })
  @Put('items/:cartItemId/options')
  changeOptions(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('cartItemId') cartItemId: string,
    @Body() { options }: ChangeCartOptionsDto,
  ): Promise<CartDto> {
    return this.carts.changeOptions(customerId, idOf(cartItemId), options);
  }

  @ApiOperation({ summary: '지우기' })
  @ApiNotFoundResponse({ description: 'CART_ITEM_NOT_FOUND' })
  @Delete('items/:cartItemId')
  remove(
    @CurrentCustomer() { id: customerId }: CustomerPrincipal,
    @Param('cartItemId') cartItemId: string,
  ): Promise<CartDto> {
    return this.carts.remove(customerId, idOf(cartItemId));
  }
}

/** 비회원 장바구니 확인 — 로그인 없이 연다. 기기 장바구니를 열 때 부른다 */
@Public()
@Controller('pickup/cart')
export class GuestCartController {
  constructor(private readonly carts: CartsService) {}

  @ApiOperation({
    summary: '비회원 장바구니 확인',
    description:
      '회원 장바구니를 열 때와 같은 정리를 한 줄을 준다. 아무것도 저장하지 않는다.',
  })
  @Post('check')
  @HttpCode(200)
  check(@Body() body: DeviceCartDto): Promise<CartDto> {
    return this.carts.inspect(body);
  }
}

function idOf(raw: string): number {
  const id = parseRouteId(raw);
  if (id === null)
    throw new NotFoundException({
      statusCode: 404,
      code: 'CART_ITEM_NOT_FOUND',
      message: '장바구니에 없는 메뉴입니다.',
    });
  return id;
}
