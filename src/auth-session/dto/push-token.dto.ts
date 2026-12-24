import { ApiProperty } from '@nestjs/swagger';
import { StaffAppPlatform } from '@prisma/client';
import { IsEnum, IsString, Matches, MaxLength } from 'class-validator';

export class RegisterPushTokenDto {
  /** 앱 브리지 `pushToken` 이 준 Firebase 기기 토큰. 값의 모양은 Firebase 가 정하므로 공백 없는 글자인지만 본다. */
  @IsString()
  // 고유 인덱스 한 칸의 상한(약 2,700바이트)을 넘으면 저장이 500 이 된다. 실제 토큰은 200자 안팎이다.
  @MaxLength(2048)
  @Matches(/^[\x21-\x7e]+$/)
  token: string;

  /** 토큰을 준 앱 */
  @ApiProperty({ enum: StaffAppPlatform, enumName: 'StaffAppPlatform' })
  @IsEnum(StaffAppPlatform)
  platform: StaffAppPlatform;
}
