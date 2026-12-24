import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public, UserTypes } from '../../auth/auth.decorators';
import { RefreshDto } from '../../auth/dto/refresh.dto';
import { EMAIL_FIND_IP_LIMIT, REFRESH_IP_LIMIT } from '../../auth/throttle';
import { CustomerAuthService } from './customer-auth.service';
import { CurrentCustomer } from './current-customer.decorator';
import type { CustomerPrincipal } from './current-customer.decorator';
import { CustomerPasswordResetService } from './customer-password-reset.service';
import {
  CustomerEmailDto,
  CustomerEmailFindDto,
  CustomerLoginDto,
  CustomerPasswordResetDto,
  CustomerResetCodeVerifyDto,
  CustomerSignupDto,
} from './dto/customer-auth.dto';
import {
  CustomerAccessTokenResponseDto,
  CustomerEmailAvailabilityResponseDto,
  CustomerEmailFindResponseDto,
  CustomerErrorResponseDto,
  CustomerLoginResponseDto,
  CustomerResponseDto,
} from './dto/customer.response.dto';

const error = (description: string) => ({
  description,
  type: CustomerErrorResponseDto,
});

/**
 * 픽업오더 고객 앱의 로그인 · 가입 · 아이디 / 비밀번호 찾기. 비밀번호를 확인하는 공개 경로라 요청 제한을 건다
 * (IP · 이메일이나 휴대폰번호, auth/throttle.ts). 요청 제한의 429 에는 `code` 가 없다.
 */
@UseGuards(ThrottlerGuard)
@Controller('pickup/auth')
export class CustomerAuthController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly resets: CustomerPasswordResetService,
  ) {}

  @ApiOperation({ summary: '고객 로그인' })
  @ApiUnauthorizedResponse(error('LOGIN_FAILED'))
  @ApiTooManyRequestsResponse(
    error('LOGIN_LOCKED(연속 5회 실패, 5분) 또는 요청 제한'),
  )
  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: CustomerLoginDto): Promise<CustomerLoginResponseDto> {
    return this.auth.login(dto);
  }

  /** 갱신 토큰은 바뀌지 않는다. 만료 · 로그아웃 · 탈퇴한 접속은 401 이고 앱은 로그인 화면을 연다. */
  @ApiOperation({ summary: '고객 액세스 토큰 갱신' })
  @Public()
  @Throttle({ ip: REFRESH_IP_LIMIT })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshDto): Promise<CustomerAccessTokenResponseDto> {
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiOperation({ summary: '로그인한 고객' })
  @ApiBearerAuth()
  @UserTypes('customer')
  @SkipThrottle({ ip: true, account: true })
  @Get('me')
  me(@CurrentCustomer() user: CustomerPrincipal): Promise<CustomerResponseDto> {
    return this.auth.me(user.id);
  }

  @ApiOperation({ summary: '이 기기 로그아웃' })
  @ApiBearerAuth()
  @UserTypes('customer')
  @SkipThrottle({ ip: true, account: true })
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentCustomer() user: CustomerPrincipal): Promise<void> {
    return this.auth.logout(user.sid);
  }

  /** 이메일이 주소(URL) 기록에 저장되지 않게 POST 로 받는다. */
  @ApiOperation({ summary: '가입할 이메일 중복확인' })
  @Public()
  @Post('email-availability')
  @HttpCode(HttpStatus.OK)
  async emailAvailability(
    @Body() dto: CustomerEmailDto,
  ): Promise<CustomerEmailAvailabilityResponseDto> {
    return { available: await this.auth.isEmailAvailable(dto.email) };
  }

  @ApiOperation({ summary: '고객 가입 — 가입하면 로그인된다' })
  @ApiConflictResponse(error('EMAIL_TAKEN · TERMS_CHANGED'))
  @Public()
  @Post('signup')
  signUp(@Body() dto: CustomerSignupDto): Promise<CustomerLoginResponseDto> {
    return this.auth.signUp(dto);
  }

  @ApiOperation({ summary: '아이디(이메일) 찾기' })
  @ApiNotFoundResponse(error('MEMBER_NOT_FOUND'))
  @ApiTooManyRequestsResponse(
    error('FIND_LOCKED(연속 5회 불일치, 5분) 또는 요청 제한'),
  )
  @Public()
  @Throttle({ ip: EMAIL_FIND_IP_LIMIT })
  @Post('email-find')
  @HttpCode(HttpStatus.OK)
  async findEmail(
    @Body() dto: CustomerEmailFindDto,
  ): Promise<CustomerEmailFindResponseDto> {
    return { maskedEmail: await this.auth.findEmail(dto) };
  }

  /** 가입하지 않은 이메일이어도 똑같이 답한다(MBR-27). 메일을 보낼 수 없는 환경이면 503 이다. */
  @ApiOperation({ summary: '비밀번호 찾기 인증번호 발송' })
  @ApiTooManyRequestsResponse(
    error('CODE_TOO_SOON(1분) · CODE_DAILY_LIMIT(10회) 또는 요청 제한'),
  )
  @Public()
  @Post('password-reset-codes')
  @HttpCode(HttpStatus.NO_CONTENT)
  sendResetCode(@Body() dto: CustomerEmailDto): Promise<void> {
    return this.resets.sendCode(dto.email);
  }

  @ApiOperation({ summary: '비밀번호 찾기 인증번호 확인' })
  @ApiBadRequestResponse(error('CODE_MISMATCH · CODE_EXPIRED · CODE_LOCKED'))
  @Public()
  @Post('password-reset-codes/verify')
  @HttpCode(HttpStatus.NO_CONTENT)
  verifyResetCode(@Body() dto: CustomerResetCodeVerifyDto): Promise<void> {
    return this.resets.verify(dto.email, dto.code);
  }

  /** 다른 기기를 모두 로그아웃하고 이 기기를 로그인한다(MBR-29). */
  @ApiOperation({ summary: '인증번호로 비밀번호 바꾸기' })
  @ApiBadRequestResponse(error('CODE_MISMATCH · CODE_EXPIRED · CODE_LOCKED'))
  @Public()
  @Post('password-reset')
  @HttpCode(HttpStatus.OK)
  resetPassword(
    @Body() dto: CustomerPasswordResetDto,
  ): Promise<CustomerLoginResponseDto> {
    return this.resets.reset(dto);
  }
}
