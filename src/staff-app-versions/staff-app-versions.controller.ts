import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { Public } from '../auth/auth.decorators';
import { StaffAppVersionsResponseDto } from './dto/staff-app-versions.response.dto';
import { StaffAppVersionsService } from './staff-app-versions.service';

// 직원 앱이 로그인 전에 부른다. 스토어에 공개되는 버전 숫자뿐이라 감출 것이 없다.
@Public()
@Controller('public-staff-app-versions')
export class StaffAppVersionsController {
  constructor(private readonly versions: StaffAppVersionsService) {}

  /** 직원 앱 버전 기준 — 안드로이드 · 아이폰 각각의 최소 · 최신 버전 */
  @Get()
  // 값을 고치면 다음에 여는 앱부터 바로 따라야 한다.
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StaffAppVersionsResponseDto })
  find(): Promise<StaffAppVersionsResponseDto> {
    return this.versions.find();
  }
}
