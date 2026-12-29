// 고객 앱 요청사항 바텀시트의 최근 요청사항 (S-PRNOTE).

export class RecentRequestNoteDto {
  /** [삭제]에 쓰는 번호 */
  requestNoteId: number;
  /** 요청사항(1~80자) @example 얼음 많이 넣어 주세요 */
  note: string;
}

export class RecentRequestNoteListDto {
  /** 최근 것이 위, 최대 5개. 쓴 적이 없으면 빈 배열(「저장된 요청사항이 없습니다.」) */
  items: RecentRequestNoteDto[];
}
