import { ApiPropertyOptional } from '@nestjs/swagger';
import { ContractStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

/**
 * 종료(POST /contracts/:contractId/end) 본문 — 화면이 본 계약 상태. 비워도 된다(옛 화면, 종료할 수 있는 상태면 닫는다). 보낸 값이
 * 지금 계약과 다르면 409 CONTRACT_STATUS_CONFLICT 다 — 종료할 수 있는 상태가 셋(서명 요청 전 · 직원 서명 대기 · 직원 수정 요청)이라,
 * 열어 둔 화면의 확인창이 안내한 것과 다른 상태(그사이 가입해 서명 대기가 됨 · 다른 관리자가 고쳐 다시 보냄)를 모르고 닫지
 * 않게(WHALEERP-800 리뷰). 재발송 본문(SendContractDto)과 같은 원칙이다.
 */
export class EndContractDto {
  @ApiPropertyOptional({ enum: ContractStatus, enumName: 'ContractStatus' })
  @IsOptional()
  @IsEnum(ContractStatus)
  expectedStatus?: ContractStatus;
}
