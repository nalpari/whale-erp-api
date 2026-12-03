import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AdminAuthService } from './admin-auth.service';
import { AdminLoginIdFindService } from './admin-login-id-find.service';
import { AdminLoginInfoService } from './admin-login-info.service';
import { AdminMyPasswordService } from './admin-my-password.service';
import { AdminPasswordChangeService } from './admin-password-change.service';
import { AdminTermsReagreementService } from './admin-terms-reagreement.service';
import { AdminProfileService } from './admin-profile.service';
import { AdminWithdrawalService } from './admin-withdrawal.service';
import { AdminTemporaryPasswordService } from './admin-temporary-password.service';
import { BpProfileService } from './bp-profile.service';
import {
  AllowPasswordChangePending,
  CurrentUser,
  Public,
  UserTypes,
} from './auth.decorators';
// 데코레이터가 붙은 시그니처에서만 쓰는 타입이라 import type 이어야 한다(TS1272).
import type { AuthUser } from './auth.types';
import { AdminLoginDto } from './dto/admin-login.dto';
import { AdminLoginIdFindDto } from './dto/admin-login-id-find.dto';
import { AdminLoginIdFindResponseDto } from './dto/admin-login-id-find.response.dto';
import {
  AdminLoginResponseDto,
  AdminRefreshResponseDto,
} from './dto/admin-login.response.dto';
import { AdminLoginInfoResponseDto } from './dto/admin-login-info.response.dto';
import { AdminLoginInfoVersionResponseDto } from './dto/admin-login-info-version.response.dto';
import { AdminStoreListResponseDto } from './dto/admin-store-list.response.dto';
import { AdminMyPasswordChangeDto } from './dto/admin-my-password-change.dto';
import { AdminPasswordVerificationDto } from './dto/admin-password-verification.dto';
import { AdminPasswordChangeDto } from './dto/admin-password-change.dto';
import { AdminTermsReagreementDto } from './dto/admin-terms-reagreement.dto';
import { AdminProfileEmailAvailabilityQueryDto } from './dto/admin-profile-email-availability-query.dto';
import { AdminProfileEmailAvailabilityResponseDto } from './dto/admin-profile-email-availability.response.dto';
import { AdminProfileUpdateDto } from './dto/admin-profile-update.dto';
import { AdminProfileResponseDto } from './dto/admin-profile.response.dto';
import { AdminSignupSessionDto } from './dto/admin-signup-session.dto';
import { AdminTemporaryPasswordDto } from './dto/admin-temporary-password.dto';
import { AdminTemporaryPasswordResponseDto } from './dto/admin-temporary-password.response.dto';
import { WithdrawEligibilityResponseDto } from './dto/admin-withdrawal-eligibility.response.dto';
import { CreateWithdrawalDto } from './dto/admin-withdrawal.dto';
import { BpBusinessVerificationDto } from './dto/bp-business-verification.dto';
import { BpBusinessVerificationResponseDto } from './dto/bp-business-verification.response.dto';
import { BpProfileUpdateDto } from './dto/bp-profile-update.dto';
import { BpProfileResponseDto } from './dto/bp-profile.response.dto';
import { RefreshDto } from './dto/refresh.dto';
import {
  EMAIL_FIND_IP_LIMIT,
  REFRESH_IP_LIMIT,
  signedInUserTracker,
} from './throttle';

// 관리자 웹(whale-erp-front) 로그인. 직원 앱(/auth/account)과 같은 모양이고, 요청 제한도 같은 두 축이다.
@UseGuards(ThrottlerGuard)
@Controller('auth/admin')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly loginInfo: AdminLoginInfoService,
    private readonly loginIdFind: AdminLoginIdFindService,
    private readonly temporaryPasswords: AdminTemporaryPasswordService,
    private readonly passwordChange: AdminPasswordChangeService,
    private readonly myPassword: AdminMyPasswordService,
    private readonly withdrawal: AdminWithdrawalService,
    private readonly bpProfile: BpProfileService,
    private readonly profile: AdminProfileService,
    private readonly termsReagreement: AdminTermsReagreementService,
  ) {}

  /** 관리자 웹 로그인. 잠금 → 아이디 · 비밀번호 → 계정 상태 순으로 판정한다. 잠김 429, 미사용 403. */
  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(
    @Body() dto: AdminLoginDto,
    @Ip() ip: string | undefined,
  ): Promise<AdminLoginResponseDto> {
    return this.auth.login(dto, ip ?? null);
  }

  /**
   * 비밀번호 찾기. 이름 · 아이디 · 이메일이 모두 맞는 사용 중 계정에 임시 비밀번호(1시간)를 메일로 보낸다.
   * 받으면 잠금이 풀리고, 그 비밀번호로 들어오면 강제 변경 대상이다.
   */
  @ApiNotFoundResponse({
    description:
      '맞는 사용 중 계정이 없음. 미사용 · 탈퇴 · 삭제와만 맞아도 아이디 찾기와 같은 문구',
  })
  @ApiTooManyRequestsResponse({
    description:
      '같은 계정 1시간 5번(한글 문구) 또는 요청 제한 — 같은 IP 1분 30번, 같은 이메일 10분 10번',
  })
  @ApiBadRequestResponse({
    description:
      '이름 · 아이디가 비었거나 20자를 넘음 · 이메일 형식이 아니거나 254자를 넘음 · 모르는 칸이 있음',
  })
  @ApiServiceUnavailableResponse({
    description:
      'SMTP 로 메일을 보내지 못함 · 메일 설정 없음. `code: TEMPORARY_PASSWORD_SEND_FAILED`, 임시 비밀번호는 저장하지 않는다. 템플릿이 꺼진 것처럼 다시 시도해도 풀리지 않는 실패는 500',
  })
  // 404 · 503 으로 일치 여부가 드러나게 되어(front 요청, 2026-10-20) 아이디 찾기와 같은 IP 한도로 낮춘다.
  @Throttle({ ip: EMAIL_FIND_IP_LIMIT })
  @Public()
  @Post('temporary-passwords')
  @HttpCode(HttpStatus.ACCEPTED)
  issueTemporaryPassword(
    @Body() dto: AdminTemporaryPasswordDto,
  ): Promise<AdminTemporaryPasswordResponseDto> {
    return this.temporaryPasswords.issue(dto);
  }

  /**
   * 아이디 찾기. 이름 · 이메일이 맞는 사용 중 계정의 아이디를 가려서 준다(메일로 보내지 않는다). 맞는 계정이
   * 없거나 미사용 · 탈퇴 · 삭제 계정과만 맞으면 같은 문구의 404 다.
   */
  @ApiBadRequestResponse({
    description:
      '이름이 비었거나 20자를 넘음 · 이메일 형식이 아니거나 254자를 넘음 · 모르는 칸이 있음',
  })
  @ApiNotFoundResponse({
    description: '맞는 사용 중 계정이 없음. 어느 경우든 같은 문구',
  })
  @ApiTooManyRequestsResponse({
    description: '요청 제한 — 같은 IP 1분 30번, 같은 이메일 10분 10번',
  })
  // 횟수 제한은 IP 1분 30번 + 기본 계정 축(본문 이메일, 10분 10번), 연속 실패 잠금은 없다(WHALEERP-398, 2026-10-20).
  // 계정 축은 넣은 이메일마다 새 버킷이라, 이메일을 바꿔 가며 이름을 맞혀 보는 것은 IP 축만 늦춘다.
  @Throttle({ ip: EMAIL_FIND_IP_LIMIT })
  @Public()
  @Post('login-id-find-attempts')
  @HttpCode(HttpStatus.OK)
  findLoginId(
    @Body() dto: AdminLoginIdFindDto,
  ): Promise<AdminLoginIdFindResponseDto> {
    return this.loginIdFind.find(dto);
  }

  /** 접근 토큰 재발급. 세션은 마지막 사용부터 1시간으로 밀린다. 만료 · 종료 · 미사용 계정이면 401. */
  @Public()
  @Throttle({ ip: REFRESH_IP_LIMIT })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshDto): Promise<AdminRefreshResponseDto> {
    return this.auth.refresh(dto.refreshToken);
  }

  /**
   * 가입 완료 화면의 「웨일ERP 시작하기」. 비밀번호 없이 signupToken(가입 응답, 10분)으로 로그인 접속을
   * 낸다. 토큰이 만료·위조됐거나 그 사이 계정 상태가 바뀌면 401 · 403 — front 는 로그인 화면으로 보낸다.
   */
  @Public()
  @Post('signup-session')
  @HttpCode(HttpStatus.OK)
  signupSession(
    @Body() dto: AdminSignupSessionDto,
    @Ip() ip: string | undefined,
  ): Promise<AdminLoginResponseDto> {
    return this.auth.loginFromSignupToken(
      dto.signupToken,
      dto.deviceInformation,
      ip ?? null,
    );
  }

  /** 이 브라우저의 세션을 종료한다. 다른 브라우저는 그대로다. */
  @ApiBearerAuth()
  @UserTypes('admin')
  @AllowPasswordChangePending()
  @SkipThrottle({ ip: true })
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentUser() user: AuthUser): Promise<void> {
    // @UserTypes('admin') 가 막지만 타입은 그것을 모른다.
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.auth.logout(user.sid);
  }

  /**
   * 화면을 그릴 정보 — 계정 · 메뉴(+권한) · 관리 점포 · 공통코드. 부르는 시점의 값이다. 관리자 웹은 로그인
   * 직후 받아 쓰고, 로그인 정보 버전(`me/login-info-version`)이 바뀌면 다시 받는다. 업무 API 의 판정은 요청마다
   * 현재 값으로 한다. 지운 계정 401, 사용중지 · 탈퇴 계정 403.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @AllowPasswordChangePending()
  @ApiForbiddenResponse({ description: '사용할 수 없는 관리자 계정' })
  // 로그인 경로가 아니라 요청 제한 두 축을 모두 끈다(인증된 조회).
  @SkipThrottle({ ip: true, account: true })
  @Get('login-info')
  getLoginInfo(
    @CurrentUser() user: AuthUser,
  ): Promise<AdminLoginInfoResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.loginInfo.get(user.id);
  }

  /**
   * 관리 점포만 — 로그인 정보의 `stores` 와 같은 목록을 `{ items, total }` 로. 관리자 웹이 점포 목록 버전
   * (`GET /bp-codes/:id/stores-version`)이 바뀌었을 때 메뉴 · 공통코드 없이 점포만 다시 받는다. 버전 경로와 같이
   * 강제 비밀번호 변경 중에는 403 이다 — 그동안은 팝업만 열려 점포를 다시 받을 화면이 없다. 플랫폼 계정은 빈 목록,
   * 없거나 삭제된 계정은 401.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @SkipThrottle({ ip: true, account: true })
  @Get('me/stores')
  async getMyStores(
    @CurrentUser() user: AuthUser,
  ): Promise<AdminStoreListResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    const items = await this.loginInfo.stores(user.id);
    return { items, total: items.length };
  }

  /**
   * 로그인 정보 버전 — 내 계정 행 · 권한 그룹 · 메뉴 권한 · 메뉴 · 소속 BP 가 바뀌었는지. 관리자 웹이 새로고침 · 메뉴
   * 이동 · 창 포커스 때 점포 목록 버전과 같이 묻고, 바뀌었으면 login-info 를 다시 받는다. `me/stores` 와 같이 강제
   * 비밀번호 변경 중에는 403 이다. 지웠거나 사용 중이 아닌 계정은 403.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @SkipThrottle({ ip: true, account: true })
  @ApiForbiddenResponse({ description: '사용할 수 없는 관리자 계정' })
  @Get('me/login-info-version')
  getMyLoginInfoVersion(
    @CurrentUser() user: AuthUser,
  ): Promise<AdminLoginInfoVersionResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.loginInfo.version(user.id);
  }

  /**
   * 강제 비밀번호 변경 — 초기 · 임시 비밀번호로 들어온 계정이 새 비밀번호를 정한다. 현재 비밀번호는 묻지 않는다.
   * 정책 위반은 400 과 정책 문구 하나, 약관이 필요한 계정이 동의하지 않으면 400, 대상이 아니면 409, 로그인에 쓴
   * 비밀번호가 만료됐으면 401. 바꿔도 모든 기기의 로그인은 이어진다. 끝나기 전에는 이 경로 · 로그인 정보 ·
   * 로그아웃 말고는 403 이다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @AllowPasswordChangePending()
  @ApiBadRequestResponse({
    description: '비밀번호 정책 위반 · 필수 약관 미동의',
  })
  @ApiConflictResponse({ description: '강제 변경 대상이 아님' })
  @Post('password-change')
  @HttpCode(HttpStatus.NO_CONTENT)
  changeRequiredPassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: AdminPasswordChangeDto,
    @Ip() ip: string | undefined,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.passwordChange.changeRequired(user.id, dto, ip);
  }

  /**
   * 약관 재동의 — 로그인 정보의 `account.reagreementTerms` 가 비어 있지 않을 때 관리자 웹이 동의 팝업을 띄우고 보인 약관 버전 id 들을
   * 보낸다(재동의 버전이 시행됐거나 미사용이던 계정이 다시 쓰게 된 경우). 동의 버전 · 일시를 옮기고 경로 「재동의」 · 접속 IP 로 이력을
   * 남긴다. 보인 버전이 다시 동의할 약관과 다르면 409(code TERMS_CHANGED — login-info 를 다시 받아 팝업을 다시 그린다), 다시 동의할
   * 것이 없으면 409(code TERMS_ALREADY_AGREED — 팝업을 내린다). 강제 비밀번호 변경 중에도 열려 있다 — 약관 동의만 하는 경로이고,
   * 미사용이던 계정은 임시 비밀번호로 돌아오기 쉬워 두 팝업이 어느 순서로 떠도 막히지 않게 한다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @AllowPasswordChangePending()
  @ApiConflictResponse({
    description:
      '보인 약관이 다시 동의할 약관과 다름(TERMS_CHANGED) · 다시 동의할 약관이 없음(TERMS_ALREADY_AGREED)',
  })
  @ApiForbiddenResponse({ description: '사용할 수 없는 관리자 계정' })
  @Post('me/terms-reagreements')
  @HttpCode(HttpStatus.NO_CONTENT)
  agreeTermsAgain(
    @CurrentUser() user: AuthUser,
    @Body() dto: AdminTermsReagreementDto,
    @Ip() ip: string | undefined,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.termsReagreement.agree(user.id, dto, ip);
  }

  /**
   * 마이페이지 내 정보 (S-JXKHCM). 플랫폼 · BP 여섯 역할 모두 쓴다. AllowPasswordChangePending 을
   * 달지 않는다 — 강제 비밀번호 변경 대상이면 이 경로도 403 이다(위 changeRequiredPassword 주석과 같다).
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @SkipThrottle({ ip: true, account: true })
  @ApiForbiddenResponse({ description: '사용할 수 없는 관리자 계정' })
  @Get('me')
  getProfile(@CurrentUser() user: AuthUser): Promise<AdminProfileResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.profile.get(user.id);
  }

  /**
   * 내 기본정보 저장 — 이름 · 연락처 · 이메일만. 이메일을 바꿔도 지금 비밀번호는 보지 않는다
   * (S-JXKHCM 사용자 결정, 2026-10-23 — 서비스 update 주석 참고). 이메일이 다른 관리자 계정과 겹치면 409.
   * 계정 축 기본 추적은 본문의 email 로 센다(throttle.ts accountTracker) — 저장할 새 이메일을
   * 호출자가 그대로 고를 수 있어, 매번 다른 값을 보내면 버킷을 계속 새로 만들어 계정 한도를
   * 비울 수 있었다(코드 리뷰로 찾음, 2026-10-21). my-profile.controller.ts 의 비밀번호 · 이메일
   * 변경과 같이 signedInUserTracker 로 로그인한 계정 자신으로 고정한다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiBadRequestResponse({
    description: '형식 위반 · 동시 수정 토큰 형식 오류',
  })
  @ApiConflictResponse({
    description: '이미 등록된 이메일 · 동시 수정(다른 관리자가 먼저 저장)',
  })
  @Throttle({
    account: { limit: 10, ttl: 600_000, getTracker: signedInUserTracker },
  })
  @Patch('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: AdminProfileUpdateDto,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.profile.update(user.id, dto);
  }

  /**
   * 내 비밀번호 변경(마이페이지, 1팀 S-PTWREE). 현재 비밀번호를 확인한 뒤 새 비밀번호로 바꾼다. 강제 비밀번호
   * 변경(POST password-change)과 달리 로그인한 상태에서 스스로 비밀번호를 아는 채로 바꾸는 것이라
   * AllowPasswordChangePending 을 달지 않는다 — 강제 변경 대상이면 이 경로도 403 이다(updateProfile 과
   * 같다). 바꿔도 이 기기 · 다른 기기의 로그인은 모두 이어진다(서비스 주석 참고).
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiBadRequestResponse({
    description:
      '현재 비밀번호 불일치 · 비밀번호 정책 위반 · 새 비밀번호가 현재와 같음 · 확인 불일치',
  })
  @Throttle({
    account: { limit: 10, ttl: 600_000, getTracker: signedInUserTracker },
  })
  @Post('me/password-change')
  @HttpCode(HttpStatus.NO_CONTENT)
  changeMyPassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: AdminMyPasswordChangeDto,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.myPassword.change(user.id, dto);
  }

  /**
   * 현재 비밀번호 확인(마이페이지 회원 탈퇴 1단계, S-JHQQNR). 맞아야 front 가 탈퇴 화면을 연다 — 맞으면 204, 틀리면
   * 400. 로그인한 관리자 아무나 받는다(지금은 탈퇴에서만 쓰지만 다른 확인에도 쓸 수 있게). 탈퇴 실행의 비밀번호
   * 확인은 그대로 둔다(이중 확인). 비밀번호를 받는 경로라 내 비밀번호 변경 · 탈퇴 실행과 같은 한도를 건다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiBadRequestResponse({
    description: '현재 비밀번호 불일치 · 빈 값',
  })
  @ApiNotFoundResponse({ description: '관리자 계정을 찾을 수 없음' })
  @Throttle({
    account: { limit: 10, ttl: 600_000, getTracker: signedInUserTracker },
  })
  @Post('me/password-verifications')
  @HttpCode(HttpStatus.NO_CONTENT)
  verifyMyPassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: AdminPasswordVerificationDto,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.myPassword.verify(user.id, dto.currentPassword);
  }

  /**
   * 회원 탈퇴 조건 조회(마이페이지, S-JHQQNR). 탈퇴 버튼을 누르기 전에 보여줄 영향 범위 — BP명 · 함께 미사용(개인정보 지움)될
   * 하위 관리자 수 · 함께 강제 폐점될 점포 수 · 그 점포들의 폐점 확인(closing). 탈퇴를 막는 조건은 퇴근 기록이 없는 출근(closing.isBlocked) 하나다. BP 마스터만 받는다 — 그 밖의
   * 권한은 403, 계정이 지워졌으면 404. 조회만 하고 실제 탈퇴는 하지 않는다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiForbiddenResponse({ description: 'BP 마스터가 아님 · 플랫폼 BP' })
  @ApiNotFoundResponse({ description: '관리자 계정을 찾을 수 없음' })
  @SkipThrottle({ ip: true, account: true })
  @Get('me/withdraw-eligibility')
  getWithdrawEligibility(
    @CurrentUser() user: AuthUser,
  ): Promise<WithdrawEligibilityResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.withdrawal.getEligibility(user.id);
  }

  /**
   * 회원 탈퇴 실행(마이페이지, S-JHQQNR). BP 마스터가 현재 비밀번호와 사유를 보내면 본인은 탈퇴, 같은 BP 의 하위 관리자는
   * 미사용(개인정보는 지움)이 되고 점포는 모두 폐점된다. 퇴근 기록이 없는 출근이 있으면 막는다(조건 조회의 closing.isBlocked 와 같은 기준). 비밀번호를
   * 받는 경로라 내 비밀번호 변경과 같은 한도를 건다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiBadRequestResponse({
    description: '현재 비밀번호 불일치 · 직접입력 사유 상세 누락',
  })
  @ApiForbiddenResponse({ description: 'BP 마스터가 아님 · 플랫폼 BP' })
  @ApiNotFoundResponse({ description: '관리자 계정을 찾을 수 없음' })
  @ApiConflictResponse({
    description:
      '폐점이 막힘 — 퇴근 기록이 없는 출근(code OPEN_CHECK_IN + storeId) · 다른 처리와 교착. 탈퇴 전체를 되돌린다',
  })
  @ApiServiceUnavailableResponse({
    description:
      '폐점 트랜잭션이 시간을 넘김(code STORE_CLOSING_TIMEOUT). 탈퇴 전체를 되돌린다',
  })
  @Throttle({
    account: { limit: 10, ttl: 600_000, getTracker: signedInUserTracker },
  })
  @Post('me/withdraw')
  @HttpCode(HttpStatus.NO_CONTENT)
  withdraw(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateWithdrawalDto,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.withdrawal.execute(user.id, dto);
  }

  /**
   * 이메일 중복 확인 — 칸을 벗어나거나 Enter 를 칠 때 부른다. 원래 이메일 그대로면 화면이 부르지 않는다.
   * 중복 확인 경로는 한도를 끄지 않는다 — 가입(admin-signup)의 같은 종류 경로도 기본 한도를 그대로
   * 쓰기로 정했다(api #37 머지, 2026-10-15). SkipThrottle 을 달았던 것을 걷는다(코드 리뷰로 찾음,
   * 2026-10-21) — 이 경로는 다른 관리자 계정의 이메일 등록 여부를 그대로 알려줘 한도까지 꺼두면
   * 플랫폼 전체를 대상으로 쓸어볼 수 있다. GET 이라 본문이 없어 기본 계정 축(AUTH_THROTTLERS)은
   * Bearer 토큰으로 센다(10분 10건, 토큰은 15분마다 바뀌어 매번 새 버킷) — IP 축(분당 60건)만
   * 걸린다던 주석은 틀렸었다(코드 리뷰로 찾음). 정상 사용자가 10분 안에 11번 넘게 고쳐 볼 일은
   * 드물다고 보고 지금은 그대로 둔다.
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @Get('me/email-availability')
  async checkProfileEmail(
    @CurrentUser() user: AuthUser,
    @Query() query: AdminProfileEmailAvailabilityQueryDto,
  ): Promise<AdminProfileEmailAvailabilityResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return {
      available: await this.profile.checkEmailAvailable(user.id, query.email),
    };
  }

  /** 내 BP 사업자정보(마이페이지, S-UOJVUR). BP 마스터만 받는다 — 그 밖의 권한은 403, 계정이 지워졌으면
   * 404. GET me 와 같이 인증된 조회라 한도를 끈다(코드 리뷰로 찾음, 2026-10-22 — 탭 전환·저장 뒤
   * 재조회가 로그인성 한도에 걸릴 수 있었다). */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiForbiddenResponse({ description: 'BP 마스터가 아님' })
  @ApiNotFoundResponse({ description: '관리자 계정을 찾을 수 없음' })
  @SkipThrottle({ ip: true, account: true })
  @Get('me/bp')
  getBpProfile(@CurrentUser() user: AuthUser): Promise<BpProfileResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.bpProfile.get(user.id);
  }

  /**
   * 바로 고칠 수 있는 항목 저장(상호명 · 대표자 연락처 · 대표자 이메일 · 사업장주소 · 업태 · 종목).
   * 사업자등록번호 · 대표자명 · 개업일자는 여기 보내지 않는다 — business-verification 이 돌려준
   * businessVerificationToken 을 이 PATCH 에 실어야 그 세 값이 바뀐다(검사와 저장이 나뉜 두 단계).
   * clearBusinessVerification 을 true 로 보내면 그 세 값과 인증일시를 지운다(점포와 달리 BP 자신은
   * 지울 수 있다, 2026-10-23 사용자 결정) — businessVerificationToken 과 함께 보내면 400.
   * 계정 축은 PATCH me 와 같이 signedInUserTracker 로 로그인한 계정 자신으로 고정한다(코드 리뷰로
   * 찾음, 2026-10-22).
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiForbiddenResponse({ description: 'BP 마스터가 아님' })
  @ApiNotFoundResponse({ description: '관리자 계정을 찾을 수 없음' })
  @ApiConflictResponse({ description: '동시 수정 — updatedAt 이 최신이 아님' })
  @ApiBadRequestResponse({
    description:
      'clearBusinessVerification 과 businessVerificationToken 을 함께 보냄',
  })
  @Throttle({
    account: { limit: 10, ttl: 600_000, getTracker: signedInUserTracker },
  })
  @Patch('me/bp')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateBpProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: BpProfileUpdateDto,
  ): Promise<void> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.bpProfile.update(user.id, dto);
  }

  /**
   * 사업자 번호 인증 — 검사만(최초 · 재인증 공통). 다른 BP · 점포가 쓰는 번호면 409, 국세청과 다르면 422,
   * 국세청 연동 장애면 503. 저장은 하지 않는다 — 받은 토큰을 PATCH /me/bp 의 businessVerificationToken 으로
   * 보내야 사업자등록번호 · 대표자명 · 개업일자 · 인증일시가 반영된다(점포 사업자정보와 같은 패턴, 2026-10-22).
   * IP · 계정마다 시간당 10건 — 점포 사업자정보 인증(stores.controller.ts)과 같은 기준이다. 국세청을 실제로
   * 부르는 횟수는 BpProfileService 가 관리자별로 따로 센다(countNtsCall, StoreManagementService 와 같은
   * 방식) — 국세청 키 · 하루 할당량을 모든 BP 가 함께 쓰므로, 한 관리자가 반복해 부르면 그날 모든 BP 의
   * 가입 · 점포 · 마이페이지 인증이 503 이 된다(코드 리뷰로 찾음, 2026-10-22 — 점포 쪽에만 있던 보호가
   * 빠져 있었다).
   */
  @ApiBearerAuth()
  @UserTypes('admin')
  @ApiForbiddenResponse({ description: 'BP 마스터가 아님' })
  @ApiConflictResponse({ description: '다른 BP · 점포가 쓰는 사업자등록번호' })
  @ApiUnprocessableEntityResponse({ description: '국세청 정보와 불일치' })
  @ApiServiceUnavailableResponse({ description: '국세청 연동 장애' })
  @Throttle({
    ip: { limit: 10, ttl: 3_600_000 },
    account: { limit: 10, ttl: 3_600_000, getTracker: signedInUserTracker },
  })
  @ApiTooManyRequestsResponse({ description: 'IP · 계정의 시간당 한도(10건)' })
  @Post('me/bp/business-verification')
  @HttpCode(HttpStatus.OK)
  requestBpBusinessVerification(
    @CurrentUser() user: AuthUser,
    @Body() dto: BpBusinessVerificationDto,
  ): Promise<BpBusinessVerificationResponseDto> {
    if (user.type !== 'admin') throw new UnauthorizedException();
    return this.bpProfile.requestVerification(user.id, dto);
  }
}
