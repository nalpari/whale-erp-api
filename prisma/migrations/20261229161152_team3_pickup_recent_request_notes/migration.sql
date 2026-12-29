-- 픽업 회원의 최근 요청사항 (S-PRNOTE · F-PCKREQ). 결제가 승인된 주문의 요청사항을 회원마다 최근 5개까지 둔다.
-- 같은 글(앞뒤 공백을 뗀 글 — 주문 요청 검사가 이미 뗀다)은 한 줄이고, 다시 쓰면 used_at 만 새로 바꿔 맨 위로 올린다.
-- 주문이 나중에 취소되어도 빼지 않는다(2026-12-09 결정). 회원이 [삭제]하거나 탈퇴하면 삭제한다.

CREATE TABLE "pickup_recent_request_notes" (
    "pickup_recent_request_note_id" SERIAL NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "used_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pickup_recent_request_notes_pkey" PRIMARY KEY ("pickup_recent_request_note_id")
);

-- 같은 회원의 같은 글은 한 줄이다. 회원의 목록을 읽을 때도 이 인덱스를 쓴다(customer_id 가 앞).
CREATE UNIQUE INDEX "pickup_recent_request_notes_customer_id_note_key" ON "pickup_recent_request_notes"("customer_id", "note");

-- 주문의 요청사항과 같은 길이다(pickup_orders_request_note_check).
ALTER TABLE "pickup_recent_request_notes" ADD CONSTRAINT "pickup_recent_request_notes_note_check" CHECK (char_length("note") BETWEEN 1 AND 80);

-- 탈퇴는 회원 행을 삭제하지 않고 이 표의 행을 직접 삭제한다. 회원 행이 삭제되면 함께 삭제한다.
ALTER TABLE "pickup_recent_request_notes" ADD CONSTRAINT "pickup_recent_request_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE NO ACTION;
