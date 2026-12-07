import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../auth/auth.decorators';
import type { AuthUser } from '../auth/auth.types';
import {
  MenuPermission,
  TargetBp,
  type TargetBpContext,
} from '../auth/menu-permission.guard';
import { ContractIdPipe } from './contract-id.pipe';
import {
  BP_FORBIDDEN_DESCRIPTION,
  BP_MISSING_DESCRIPTION,
  BP_NOT_FOUND_DESCRIPTION,
} from './contracts-swagger';
import { SendContractDto } from './dto/send-contract.dto';
import { EndContractDto } from './dto/end-contract.dto';
import { ContractSendService, type EndResult } from './contract-send.service';
import { SendContractResponseDto } from './dto/send-contract.response.dto';
import { ResendInvitationResponseDto } from './dto/resend-invitation.response.dto';

// 근로계약 재발송(WHALEERP-136). 보내기는 저장할 때 곧바로 한다(2026-10-19 재영) — 따로 부르는 것은 재발송뿐이다.
// 근로계약 관리(ContractsController)와 같은 경로 · 권한이다 — 재발송은 기존 계약을 바꾸므로 수정 권한(WHALEERP-592).
// 대상 BP 도 같다(`@TargetBp()`, WHALEERP-618).
@ApiBearerAuth()
@ApiForbiddenResponse({
  description: `근로계약 관리 수정 권한 없음 · 직원 앱 토큰 · 사용 중인 관리자 계정이 아님 · ${BP_FORBIDDEN_DESCRIPTION}`,
})
@ApiBadRequestResponse({ description: BP_MISSING_DESCRIPTION })
@UserTypes('admin')
@Controller('contracts')
export class ContractSendController {
  constructor(private readonly sender: ContractSendService) {}

  /**
   * 재발송 — 서명 요청 전 · 서명 대기 · 서명 거절 · 계약 기간 만료(WHALEERP-153)에서 새 서명 기한(30일)으로 다시 보낸다. 가입 전 · 계정 없는 번호는 가입 초대 알림톡을 새
   * 초대 코드로(상태 그대로, 앞서 나간 초대 코드는 무효), 가입한 직원은 앱 알림(근로계약서 발송 알림)으로 보낸다 — 서명 요청 전이었으면
   * 서명 대기로 넘긴다(WHALEERP-611). 가입한 직원의 알림은 알림함 알림이고(앱 푸시는 #261 전까지 나가지 않는다), 알림 템플릿을
   * 쓸 수 없거나 탈퇴 계정이면 알림 없이 기한만 새로 잡는다. 계정은 있고 이 점포에 가입하지 않은 번호(소속 추가 확인 · 복귀
   * 확인)는 소속 추가 확인 요청 알림톡 · 메일을 새로 보내고 서명 요청 전으로 둔다 — 서명 기한은 직원이 수락한 때부터라 응답의 기한은
   * null 이다(WHALEERP-130).
   */
  @Post(':contractId/send')
  @MenuPermission('update')
  @HttpCode(200)
  // 본문은 비워도 된다(옛 화면) — 생성 문서가 필수로 표시하지 않게(셀프 code-review)
  @ApiBody({ type: SendContractDto, required: false })
  // 본문을 받는 경로라 클래스의 400(BP 누락)을 덮으므로 함께 다시 적는다
  @ApiBadRequestResponse({
    description: `본문 형식(expectedStatus · expectedSentAt) · ${BP_MISSING_DESCRIPTION}`,
  })
  @ApiOkResponse({
    type: SendContractResponseDto,
    description:
      'status — 가입 초대는 그대로 PENDING_SEND · PENDING_SIGNATURE, 가입한 직원은 PENDING_SIGNATURE, 소속 추가 확인 요청은 PENDING_SEND(signDeadlineAt null — 수락부터 30일). 서명 거절 · 계약 기간 만료(WHALEERP-153)는 가입한 직원이면 PENDING_SIGNATURE, 그 밖에는 PENDING_SEND 로 되살린다. 가입한 직원은 알림함 알림(앱 푸시는 #261 전까지 나가지 않음) — 알림 템플릿을 쓸 수 없거나 탈퇴 계정이면 알림 없이 기한만 새로',
  })
  @ApiNotFoundResponse({
    description: `없는 계약 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description:
      'CONTRACT_STATUS_CONFLICT(서명 요청 전 · 직원 서명 대기 · 서명 거절 · 계약 기간 만료가 아님, 또는 본문 expectedStatus · expectedSentAt 이 지금 계약과 다름 — 그사이 서명을 거절했거나 서명 기한이 지나 만료되었거나 다른 탭에서 먼저 보냄) · REOPEN_BLOCKED(서명 거절 · 계약 기간 만료를 되살릴 수 없음 — 퇴직 · 퇴직일 있음, 폐점 · 삭제 점포, 같은 점포 · 번호의 다른 진행 중 계약, 계약 종료일이 지남, 기간이 겹치거나 더 늦게 시작한 다른 서명 완료, 같은 직전 계약의 다른 재계약. message 에 까닭) · SEND_PHONE_NOT_MOBILE(휴대폰 번호가 아님) · 코드 없음 「이 점포에 이미 재직 중인 직원입니다.」(가입 전 레코드인데 그 번호의 계정이 이 점포에 재직 중) · 다른 요청이 먼저 고침 · STORE_NOT_OPERATING(근무지 점포가 운영 중이 아니라 — 미운영 · 폐점 · 사업주 정보 없음 — 보내지 않음)',
  })
  @ApiBadGatewayResponse({
    description:
      '가입 초대 · 소속 추가 확인 요청 알림톡일 때만(본문 contractId · delivery INVITE | AFFILIATION) — SEND_FAILED(나가지 않음 — 거절 · 토큰 단계 · 요청 전 오류, 되돌렸고 다시 보낼 수 있음, 본문 status · failure REJECTED 비즈뿌리오 거절 | NOT_SENT 보내기 전 실패) · SEND_UNCONFIRMED(접수 여부 모름 또는 되돌리기 실패 — 상세를 다시 읽을 것). 소속 추가 확인 요청 메일 실패는 오류가 아니다',
  })
  @ApiServiceUnavailableResponse({
    description:
      '가입 초대 · 소속 추가 확인 요청 알림톡일 때만 — 직원 앱 주소(STAFF_APP_URL)가 없거나 https 가 아님(두 초대 모두 — 알림톡 버튼 링크) · 대체 문자 발신번호(BIZPPURIO_SMS_FROM)가 없음 · 그 알림톡 템플릿이 없거나 꺼졌거나 버튼 설정이 맞지 않음',
  })
  send(
    @Param('contractId', ContractIdPipe) contractId: number,
    @Body() dto: SendContractDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<SendContractResponseDto> {
    return this.sender.send(
      user.id,
      contractId,
      new Date(),
      { status: dto.expectedStatus, sentAt: dto.expectedSentAt },
      bp,
    );
  }

  /**
   * 가입 초대 재발송(WHALEERP-803, CTR-23) — 가입 전 재직 직원의 서명 완료 종이 계약에서 직원 근무 앱 가입 초대를 다시 보낸다. 그
   * 번호에 계정이 없으면 새 초대 코드로 가입 초대 알림톡, 계정이 있으면 소속 추가 확인 요청(알림톡 · 메일)이다. 앞서 나간 초대는 무효다.
   * 계약은 서명 완료 그대로다. 기존 직원에게 보내므로 수정 권한이다(재발송과 같다).
   */
  @Post(':contractId/invitation')
  @MenuPermission('update')
  @HttpCode(200)
  @ApiOkResponse({ type: ResendInvitationResponseDto })
  @ApiNotFoundResponse({
    description: `없는 계약 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description:
      'INVITATION_NOT_RESENDABLE(종이 계약 · 서명 완료 · 가입 전 · 재직 중이 아님 — 그사이 가입했거나 퇴직 처리됨, canResendInvitation) · SEND_PHONE_NOT_MOBILE(휴대폰 번호가 아님) · 코드 없음 「이 점포에 이미 재직 중인 직원입니다.」(그 번호의 계정이 이 점포에 재직 중) · 다른 요청이 먼저 고침 · STORE_NOT_OPERATING(근무지 점포가 운영 중이 아님)',
  })
  @ApiBadGatewayResponse({
    description:
      '본문 contractId · delivery INVITE | AFFILIATION — SEND_FAILED(나가지 않음, 되돌렸고 다시 보낼 수 있음 — 본문 status 는 SIGNED 그대로) · SEND_UNCONFIRMED(접수 여부 모름 또는 되돌리기 실패 — 상세를 다시 읽을 것)',
  })
  @ApiServiceUnavailableResponse({
    description:
      '직원 앱 주소(STAFF_APP_URL)가 없거나 https 가 아님 · 대체 문자 발신번호(BIZPPURIO_SMS_FROM)가 없음 · 그 알림톡 템플릿이 없거나 꺼졌거나 버튼 설정이 맞지 않음',
  })
  resendInvitation(
    @Param('contractId', ContractIdPipe) contractId: number,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<ResendInvitationResponseDto> {
    return this.sender.resendInvitation(user.id, contractId, new Date(), bp);
  }

  /**
   * 보낸 계약 종료(WHALEERP-327 · 800). 서명 요청 전 · 직원 서명 대기 · 직원 수정 요청 계약을 채용을 접거나 잘못 보냈을 때 종료로
   * 닫고 나간 초대(코드 · 링크)를 무효로 한다. 직원이 열어 둔 서명 화면의 날인 · 거부 · 수정 요청은 409 로 막히고, 체결 없이 닫힌
   * 계약은 직원 앱에서 빠진다. 행은 남고 상태 이력에 남는다. 기존 계약을 바꾸므로 수정 권한이다.
   */
  @Post(':contractId/end')
  @MenuPermission('update')
  @HttpCode(200)
  @ApiBody({ type: EndContractDto, required: false })
  @ApiOkResponse({ description: '{ contractId, status: ENDED }' })
  @ApiNotFoundResponse({
    description: `없는 계약 · 업무 범위 밖 · ${BP_NOT_FOUND_DESCRIPTION}`,
  })
  @ApiConflictResponse({
    description:
      'CONTRACT_STATUS_CONFLICT(서명 요청 전 · 직원 서명 대기 · 직원 수정 요청이 아님, 또는 본문 expectedStatus · expectedSentAt 이 지금 계약과 다름 — 그사이 상태가 바뀌었거나 다른 탭에서 다시 보냄. 지금 상태를 싣는다) · 다른 요청이 먼저 고침',
  })
  end(
    @Param('contractId', ContractIdPipe) contractId: number,
    // 본문은 선택이다 — 타입은 EndContractDto 그대로 둬야 ValidationPipe 가 검증한다(유니언은 메타데이터가 Object 라 건너뛴다).
    // 없이 불러도(옛 화면) 500 이 아니게 아래에서 dto?. 로 읽는다
    @Body() dto: EndContractDto,
    @CurrentUser() user: AuthUser,
    @TargetBp() bp: TargetBpContext,
  ): Promise<EndResult> {
    return this.sender.end(user.id, contractId, new Date(), bp, {
      status: dto?.expectedStatus,
      sentAt: dto?.expectedSentAt,
    });
  }
}
