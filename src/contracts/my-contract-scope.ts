import { ContractDocumentKind, ContractStatus, Prisma } from '@prisma/client';

/**
 * 직원 앱의 「내 계약」 — 날인 · 거부 · 수정 요청(WHALEERP-145)과 조회(610)가 같은 기준을 쓴다. 내 계정에 이어진 직원
 * 레코드의 계약 중 서명 대기 이후다. 임시저장 · 발송 대기는 아직 직원에게 간 계약이 아니고(목업 「발송 대기는 목록에
 * 없다」), 소속 확인 대기 계약(후보 계정만)과 남의 계약도 없는 것과 같다 — 모두 같은 404 본문.
 */
export const MY_CONTRACT_STATUSES: ContractStatus[] = [
  'PENDING_SIGNATURE',
  'CORRECTION_REQUESTED',
  'SIGNED',
  'REJECTED',
  'EXPIRED',
  'ENDED',
];

export const myContractWhere = (accountId: number) =>
  ({
    status: { in: MY_CONTRACT_STATUSES },
    staffMember: { accountId },
  }) satisfies Prisma.ContractWhereInput;

/**
 * 직원 앱이 보여 주는 내 계약 — 목록 · 상세 · 파일 · 알림 링크(WHALEERP-800, 2026-12-07 결정). 체결을 거치지 않고 닫힌 종료(관리자
 * [종료] · 대체 · 퇴직으로 서명 전에 닫힘)는 직원에게 받은 적 없는 것처럼 뺀다 — 남기면 「계약 기간이 종료된」 계약처럼 보인다.
 * 종료 줄이 체결 완료가 아닌 상태에서 왔으면(fromStatus ≠ SIGNED) 뺀다 — 종료는 끝 상태라 계약마다 종료 줄이 하나다. 이력이 아예
 * 없는 옛 종료는 체결된 것으로 보고 남긴다(my-contract-documents executed() 와 같다). 날인 · 거부 · 수정 요청은 myContractWhere 그대로라
 * 열어 둔 서명 화면에서 보내면 404 가 아니라 409(이미 종료된 근로계약)다.
 */
export const myVisibleContractWhere = (accountId: number) =>
  ({
    ...myContractWhere(accountId),
    // AND 로 감싼다 — 부르는 쪽이 펼친 뒤 자기 NOT 을 더해도 덮이지 않게
    AND: [
      {
        NOT: {
          status: 'ENDED',
          contractStatusHistories: {
            some: {
              toStatus: 'ENDED',
              // 종료 줄의 전 상태가 비었으면(옛 데이터 · 수동 보정) 체결을 거치지 않은 것으로 본다 — executed() 와 같다
              OR: [{ fromStatus: null }, { fromStatus: { not: 'SIGNED' } }],
            },
          },
        },
      },
    ],
  }) satisfies Prisma.ContractWhereInput;

/** 직원 앱이 쓰는 파일 종류 — 처리 완료본 · 종이 계약 날인본 · 임금계약서(whale-erp-staff contract-rules signedCopyOf · paperDocuments) */
export const MY_DOCUMENT_KINDS: ContractDocumentKind[] = [
  'SIGNED_COPY',
  'PAPER_EMPLOYMENT_CONTRACT',
  'WAGE_CONTRACT',
];

/**
 * 직원 앱에 보이는 그 계약의 파일 — 상세 documents 와 내려받기가 같이 쓴다. 쓰는 종류만 연다(새 종류가 생겨도 저절로 열리지
 * 않게). 필기 서명은 처리 완료본의 재료이고, 보낸 원본은 관리자가 근로자 정보를 고쳐 다시 보내기 전 원본이나 재발송이 실패해
 * 발송 일시가 앞 발송으로 되돌아간 계약의 원본에 다른 사람의 이름 · 생년월일 · 번호가 들어 있을 수 있다(api #211 리뷰 두 번).
 * 관리자 상세는 기록이라 모두 본다.
 */
export const myDocumentWhere = (contractId: number) =>
  ({
    contractId,
    kind: { in: MY_DOCUMENT_KINDS },
  }) satisfies Prisma.ContractDocumentWhereInput;

export const MY_CONTRACT_NOT_FOUND = '근로계약을 찾을 수 없습니다.';
