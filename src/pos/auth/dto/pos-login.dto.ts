import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { NO_NUL } from '../../../common/no-nul';

export class PosErpLoginDto {
  /** 관리자 로그인ID. 대소문자를 구분한다. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(NO_NUL)
  loginId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;

  /** 점포코드(ST000001). 앞뒤 공백과 대소문자는 가리지 않는다. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(NO_NUL)
  storeCode: string;

  /** PC 식별값 — 매장 프로그램이 처음 실행 때 만들어 저장한다. */
  @IsUUID()
  deviceUid: string;

  /** Windows 컴퓨터 이름. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  // MaxLength 는 U+FE0F 를 세지 않는다. DB CHECK(char_length)와 같게 코드 포인트로 다시 센다.
  @Matches(/^.{0,64}$/su)
  @Matches(NO_NUL)
  deviceName?: string | null;
}
