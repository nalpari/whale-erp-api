import { ApiProperty } from '@nestjs/swagger';

/** 종이 계약 직원 가입 초대 재발송 결과(WHALEERP-803) */
export class ResendInvitationResponseDto {
  contractId: number;

  /** 보낸 것 — 가입 초대(계정 없는 번호) · 소속 추가 확인 요청 · 복귀 확인 요청(계정이 있는 번호) */
  @ApiProperty({
    enum: ['SIGNUP_INVITE', 'AFFILIATION_CONFIRM', 'RETURN_CONFIRM'],
  })
  draftAction: 'SIGNUP_INVITE' | 'AFFILIATION_CONFIRM' | 'RETURN_CONFIRM';

  /** 이번 발송 일시 — 초대 코드 · 링크 · 요청은 이때부터 30일 쓸 수 있다 */
  sentAt: string;
}
