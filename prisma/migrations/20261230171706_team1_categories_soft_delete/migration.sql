-- 분류 삭제를 지움 표시로 (2026-12-30 사용자 결정)
--
-- 카테고리 리스트와 같이 분류(categories)도 실제로 지우지 않는다(PL-27 의 실제 삭제를 바꿨다). 지운 분류는 is_deleted 만 켜고,
-- 상품 배정(category_products) · 점포 분류 사용 설정(store_category_settings)은 그대로 유지한다. 1단계를 지우면 그 2단계도 함께
-- 지움 표시한다(앱 처리) — 그래서 살아 있는 분류는 그 행의 is_deleted 하나로 판정한다. 지운 분류는 트리 · 상품 화면 · 점포 상품
-- 관리 · 픽업 메뉴 어디에도 보이지 않는다. 분류 코드는 지워도 다시 쓰지 않는다(채번 표, 그대로).

ALTER TABLE "categories" ADD COLUMN "is_deleted" BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN "categories"."is_deleted" IS '삭제 여부 — 지워도 상품 배정 · 점포 분류 사용 설정을 유지한다. 1단계를 지우면 그 2단계도 함께 지움 표시한다(앱 처리)';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "categories" WHERE "is_deleted") THEN
    RAISE EXCEPTION 'categories.is_deleted 가 처음부터 켜진 행이 있습니다';
  END IF;
END $$;
