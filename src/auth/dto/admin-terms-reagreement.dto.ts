import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import { ADMIN_TERMS_TYPES } from '../../terms-versions/terms-version-rules';

const SHOWN = '동의할 약관을 보내 주세요.';

/** 관리자 약관 재동의 — 팝업이 보인 약관 버전 id 들(login-info 의 reagreementTerms[].termsVersionId 그대로) */
export class AdminTermsReagreementDto {
  /** 보인 약관 버전 id — 다시 동의할 약관과 정확히 같아야 한다. @example [12] */
  @IsArray({ message: SHOWN })
  @ArrayMinSize(1, { message: SHOWN })
  @ArrayMaxSize(ADMIN_TERMS_TYPES.length, { message: SHOWN })
  @IsInt({ each: true, message: SHOWN })
  @Min(1, { each: true, message: SHOWN })
  @Max(2_147_483_647, { each: true, message: SHOWN })
  termsVersionIds: number[];
}
