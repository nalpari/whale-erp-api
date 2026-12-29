import { OmitType } from '@nestjs/swagger';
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

/**
 * 토스 POS 플러그인 로그인 — 웨일ERP 아이디 · 비밀번호와, 플러그인이 토스 SDK(`merchant.getMerchant()`)에서 읽은 가맹점 값.
 * 점포코드는 처음 연결할 때 같은 번호 관리 점포가 여럿이면 선택한 점포, 연결된 가맹점이면 바꿀 점포(첫 매출 전 · 같은 BP ·
 * 같은 사업자등록번호)다.
 */
export class PosTossLoginDto extends OmitType(PosErpLoginDto, [
  'storeCode',
] as const) {
  /**
   * 점포코드(ST000001). 비면(`null` 도 같다) 연결된 점포, 처음이면 토스 사업자등록번호로 점포를 찾는다. 보내면 처음 연결할
   * 점포이거나, 첫 매출 전 점포 변경의 새 점포다.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(NO_NUL)
  storeCode?: string;

  /** 토스 가맹점 ID — SDK `merchant.getMerchant().id`(숫자)를 글자로 */
  @Matches(/^[0-9]{1,20}$/)
  tossMerchantId: string;

  /** 토스 가맹점의 사업자등록번호 — 숫자 10자리, 하이픈은 있어도 된다 */
  @Matches(/^[0-9]{3}-?[0-9]{2}-?[0-9]{5}$/)
  tossBusinessNumber: string;

  /** 토스 가맹점 상호명 */
  @IsOptional()
  @IsString()
  @Matches(/^.{0,100}$/su)
  @Matches(NO_NUL)
  tossMerchantName?: string;
}
