import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseEnumPipe,
} from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiParam } from '@nestjs/swagger';
import { Public } from '../../auth/auth.decorators';
import {
  CustomerTermsService,
  PICKUP_TERMS_TYPES,
} from './customer-terms.service';
import type { PickupTermsType } from './customer-terms.service';
import { PickupTermsResponseDto } from './dto/customer.response.dto';

/** 고객 앱 약관 본문. 로그인하지 않아도 볼 수 있다(MBR-48). */
@Public()
@Controller('pickup/terms')
export class PickupTermsController {
  constructor(private readonly terms: CustomerTermsService) {}

  @ApiOperation({ summary: '지금 시행 중인 고객 앱 약관' })
  @ApiParam({ name: 'type', enum: PICKUP_TERMS_TYPES })
  @ApiNotFoundResponse({ description: '시행 중인 버전 없음' })
  @Get(':type')
  async findOne(
    @Param('type', new ParseEnumPipe(PICKUP_TERMS_TYPES))
    type: PickupTermsType,
  ): Promise<PickupTermsResponseDto> {
    const terms = await this.terms.current(type);
    if (!terms) throw new NotFoundException('약관을 찾을 수 없습니다.');
    const { title, version, content } = terms;
    return { title, version, content };
  }
}
