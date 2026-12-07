import { ApiPropertyOptional } from '@nestjs/swagger';
import { ContractStatus } from '@prisma/client';
import { IsEnum, IsISO8601, IsOptional, Matches } from 'class-validator';

/**
 * 종료(POST /contracts/:contractId/end) 본문 — 화면이 본 계약 상태 · 마지막 발송 시각. 비워도 된다(옛 화면, 종료할 수 있는 상태면
 * 닫는다, null 도 비운 것과 같다). 보낸 값이 지금 계약과 다르면 409 CONTRACT_STATUS_CONFLICT 다 — 종료할 수 있는 상태가 셋(서명 요청 전 · 직원 서명 대기 ·
 * 직원 수정 요청)이라, 열어 둔 화면의 확인창이 안내한 것과 다른 계약(그사이 가입해 서명 대기가 됨 · 수정 요청을 고쳐 다시 보냄 ·
 * 다른 관리자가 같은 상태로 다시 보냄)을 모르고 닫지 않게(WHALEERP-800 리뷰). 재발송 본문(SendContractDto)과 같은 대조다.
 */
export class EndContractDto {
  /** 화면이 본 계약 상태 */
  @ApiPropertyOptional({
    enum: ContractStatus,
    enumName: 'ContractStatus',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(ContractStatus)
  expectedStatus?: ContractStatus | null;

  /**
   * 화면이 본 마지막 발송 시각(상세 lastSentAt, ISO 8601). 다시 보내면 바뀐다 — 상태가 그대로인 서명 대기를 그사이 다시 보냈으면
   * 상태만으로는 잡히지 않는다. 아직 보낸 적 없으면(lastSentAt null) 비운다
   */
  @ApiPropertyOptional({ format: 'date-time', nullable: true, type: String })
  @IsOptional()
  @IsISO8601({ strict: true })
  // 시간대가 없는 시각은 서버 시간대에 따라 다른 순간이 된다 — Z 나 ±hh:mm 이 있어야 한다(재발송과 같다)
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/, {
    message:
      'expectedSentAt 은 시간대(Z 또는 ±hh:mm)가 있는 ISO 8601 일시여야 합니다.',
  })
  expectedSentAt?: string | null;
}
