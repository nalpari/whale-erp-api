import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { UserTypes } from '../../auth/auth.decorators';
import { signedInUserTracker } from '../../auth/throttle';
import { CurrentCustomer } from './current-customer.decorator';
import type { CustomerPrincipal } from './current-customer.decorator';
import { CustomerProfileService } from './customer-profile.service';
import {
  CustomerConsentUpdateDto,
  CustomerPasswordChangeDto,
  CustomerPasswordVerificationDto,
  CustomerWithdrawalDto,
} from './dto/customer-profile.dto';
import {
  CustomerConsentsResponseDto,
  CustomerConsentUpdateResponseDto,
  CustomerErrorResponseDto,
} from './dto/customer.response.dto';

/** 로그인한 회원마다 10분에 10번 — 열린 휴대전화로 현재 비밀번호를 맞혀 보는 것을 막는다. */
const PasswordThrottle = () =>
  Throttle({
    account: { limit: 10, ttl: 600_000, getTracker: signedInUserTracker },
  });

/** 픽업오더 고객 앱의 내 정보 · 환경설정 · 탈퇴. */
@ApiBearerAuth()
@UserTypes('customer')
@UseGuards(ThrottlerGuard)
@Controller('pickup/me')
export class CustomerProfileController {
  constructor(private readonly profile: CustomerProfileService) {}

  @ApiOperation({ summary: '현재 비밀번호 확인' })
  @ApiBadRequestResponse({
    description: 'PASSWORD_MISMATCH',
    type: CustomerErrorResponseDto,
  })
  @PasswordThrottle()
  @Post('password-verification')
  @HttpCode(HttpStatus.NO_CONTENT)
  async verifyPassword(
    @CurrentCustomer() user: CustomerPrincipal,
    @Body() dto: CustomerPasswordVerificationDto,
  ): Promise<void> {
    await this.profile.checkPassword(user.id, dto.password);
  }

  /** 다른 기기는 모두 로그아웃된다(MBR-29). */
  @ApiOperation({ summary: '비밀번호 변경' })
  @ApiBadRequestResponse({
    description: 'PASSWORD_MISMATCH 또는 비밀번호 규칙 위반',
    type: CustomerErrorResponseDto,
  })
  @PasswordThrottle()
  @Put('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  changePassword(
    @CurrentCustomer() user: CustomerPrincipal,
    @Body() dto: CustomerPasswordChangeDto,
  ): Promise<void> {
    return this.profile.changePassword(
      user.id,
      user.sid,
      dto.currentPassword,
      dto.newPassword,
    );
  }

  @ApiOperation({ summary: '마케팅 · 위치 동의 조회' })
  @SkipThrottle({ ip: true, account: true })
  @Get('consents')
  consents(
    @CurrentCustomer() user: CustomerPrincipal,
  ): Promise<CustomerConsentsResponseDto> {
    return this.profile.consents(user.id);
  }

  @ApiOperation({ summary: '마케팅 · 위치 동의 변경' })
  @ApiConflictResponse({
    description: 'TERMS_CHANGED',
    type: CustomerErrorResponseDto,
  })
  @SkipThrottle({ account: true })
  @Patch('consents')
  async saveConsent(
    @CurrentCustomer() user: CustomerPrincipal,
    @Body() dto: CustomerConsentUpdateDto,
  ): Promise<CustomerConsentUpdateResponseDto> {
    return { changedAt: await this.profile.saveConsent(user.id, dto) };
  }

  @ApiOperation({ summary: '회원탈퇴' })
  @ApiConflictResponse({
    description: 'ORDER_IN_PROGRESS',
    type: CustomerErrorResponseDto,
  })
  @SkipThrottle({ account: true })
  @Post('withdrawal')
  @HttpCode(HttpStatus.NO_CONTENT)
  withdraw(
    @CurrentCustomer() user: CustomerPrincipal,
    @Body() dto: CustomerWithdrawalDto,
  ): Promise<void> {
    return this.profile.withdraw(user.id, user.sid, dto);
  }
}
