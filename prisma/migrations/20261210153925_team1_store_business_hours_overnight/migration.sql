-- 점포 영업시간 — 24시간 영업 · 익일 마감(2026-12-10 front 요청, 점포 운영정보 S-STRINF).
--
-- 지금까지 영업시간은 요일마다 「끝 > 시작」(같은 날 안)만 받아, 24시간 영업과 자정을 넘기는 영업(18:00 ~ 익일 02:00)을
-- 넣을 수 없었다. 요일 행에 두 칸을 더한다.
-- 1. is_open_24_hours — 그 요일 24시간 영업. 시각(open_time · close_time)은 비운다.
-- 2. closes_next_day — 끝 시각이 다음 날. 이때만 끝 < 시작을 받는다(끝 = 시작은 24시간 영업으로 넣는다).
-- 기존 행은 둘 다 false 로 채워져 뜻이 바뀌지 않는다.
--
-- 제약: store_business_hours_open_close_pair 를 같은 이름으로 다시 걸어 익일 마감의 끝 < 시작을 받고, 두 칸의 짝을 CHECK 둘로
-- 묶는다 — 24시간이면 시각 없음 · 익일 마감 아님(둘이 함께 true 가 되지 않는다), 익일 마감이면 시각 있음.
-- 브레이크 타임도 자정을 넘을 수 있다(2026-12-10 사용자 결정) — 칸을 따로 두지 않고 끝 < 시작이면 자정을 넘는 것으로 본다.
-- store_business_hours_break_pair 를 같은 이름으로 다시 걸어 끝 ≠ 시작만 본다. 묶음 값이라 시각 없는 요일 행에도 자정을 넘는
-- 브레이크가 들어간다. 자정을 넘는 브레이크를 받는 조건(묶음의 영업 요일이 모두 익일 마감 · 24시간, 24시간 요일이면 다음 날
-- 새벽도 영업)과 전날 익일 마감이 다음 날 영업 시작을 넘지 않는 것은 행 사이 규칙이라 api 가 본다(planBusinessHours).

ALTER TABLE "store_business_hours"
  ADD COLUMN "is_open_24_hours" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "closes_next_day" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "store_business_hours" DROP CONSTRAINT "store_business_hours_open_close_pair";
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_open_close_pair" CHECK (
  ("open_time" IS NULL) = ("close_time" IS NULL)
  AND (
    "open_time" IS NULL
    OR ("closes_next_day" AND "close_time" < "open_time")
    OR (NOT "closes_next_day" AND "close_time" > "open_time")
  )
);
ALTER TABLE "store_business_hours" DROP CONSTRAINT "store_business_hours_break_pair";
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_break_pair" CHECK (
  ("break_start_time" IS NULL) = ("break_end_time" IS NULL)
  AND ("break_start_time" IS NULL OR "break_end_time" <> "break_start_time")
);
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_is_open_24_hours_fields" CHECK (
  NOT "is_open_24_hours" OR ("open_time" IS NULL AND NOT "closes_next_day")
);
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_closes_next_day_fields" CHECK (
  NOT "closes_next_day" OR "open_time" IS NOT NULL
);

COMMENT ON COLUMN "store_business_hours"."close_time" IS '영업 끝 — 시작보다 뒤(같은 날 안). 익일 마감이면 다음 날 시각이라 시작보다 이르다';
COMMENT ON COLUMN "store_business_hours"."is_open_24_hours" IS '24시간 영업 — 시각은 비우고 익일 마감과 함께 쓰지 않는다';
COMMENT ON COLUMN "store_business_hours"."break_end_time" IS '브레이크 타임 끝 — 시작보다 이르면 자정을 넘는 브레이크. 묶음의 영업 요일이 모두 익일 마감 · 24시간일 때만 받고, 그 묶음의 시각 없는 요일 행에도 같은 값이 들어간다';
COMMENT ON COLUMN "store_business_hours"."closes_next_day" IS '익일 마감 — 끝 시각이 다음 날(예: 18:00 ~ 익일 02:00). 끝 = 시작은 받지 않는다(24시간 영업으로 넣는다)';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "store_business_hours" WHERE "is_open_24_hours" OR "closes_next_day") THEN
    RAISE EXCEPTION '기존 영업시간 행이 24시간 영업 · 익일 마감으로 채워졌습니다';
  END IF;
END $$;
