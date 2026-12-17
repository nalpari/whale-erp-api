-- 상품 뱃지 분류(마케팅 · 속성) 삭제 · 기본 뱃지 EVENT → 「추천」 (2026-12-16 사용자 지정).
--
-- 1. product_badges.badge_class 와 enum product_badge_class 를 없앤다. 명칭은 전부터 분류와 상관없이 BP 안에서 고유라
--    부분 고유 인덱스(product_badges_bp_code_id_name_key)는 그대로다.
-- 2. 기존 BP 의 EVENT 중 시스템이 넣은 뒤 아무도 고치지 않은 행만 이름을 「추천」으로 바꾼다(색은 그대로). 고쳤거나 · 껐거나 ·
--    지웠거나 · 직접 등록한 것은 등록자나 수정자가 남아 있어 건드리지 않는다. 그 BP 에 「추천」이 이미 있으면 건너뛴다.
--    새 BP 는 src/product-badges/default-badges.ts 의 다섯(NEW · BEST · 추천 · ICED · HOT)으로 시작한다.
--
-- 되돌릴 수 없다 — 분류 값은 사라진다. 이 칸을 읽고 쓰는 이전 버전 api 는 적용한 순간부터 상품 뱃지 기능과 회원가입 · BP 등록
-- (기본 뱃지를 같은 트랜잭션에서 넣는다)이 실패하므로 적용 직후 api 를 바꾼다.

-- 칸을 먼저 지운다 — 이때 잡는 표 잠금이 커밋까지 남아, 아래 「이미 있는지」 확인과 이름 변경 사이에 다른 저장이 끼지 못한다.
ALTER TABLE "product_badges" DROP COLUMN "badge_class";
DROP TYPE "product_badge_class";

COMMENT ON COLUMN "product_badges"."name" IS '명칭 — 1~10자. 공백 · 대소문자를 뺀 이름이 BP 안에서 겹치지 않는다(지운 것은 빼고)';

-- 이름의 같음은 부분 고유 인덱스의 식으로 본다(「추 천」도 이미 있는 것이다).
UPDATE "product_badges" e
   SET "name" = '추천', "updated_at" = CURRENT_TIMESTAMP
 WHERE e."name" = 'EVENT' AND e."color" = '#af5fd7'
   AND e."created_by" IS NULL AND e."updated_by" IS NULL AND NOT e."is_deleted"
   AND NOT EXISTS (
     SELECT 1 FROM "product_badges" r
      WHERE r."bp_code_id" = e."bp_code_id" AND NOT r."is_deleted"
        AND lower(regexp_replace(r."name", '\s+', '', 'g')) = '추천');

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "product_badges" e
     WHERE e."name" = 'EVENT' AND e."color" = '#af5fd7'
       AND e."created_by" IS NULL AND e."updated_by" IS NULL AND NOT e."is_deleted"
       AND NOT EXISTS (
         SELECT 1 FROM "product_badges" r
          WHERE r."bp_code_id" = e."bp_code_id" AND NOT r."is_deleted"
            AND lower(regexp_replace(r."name", '\s+', '', 'g')) = '추천')) THEN
    RAISE EXCEPTION '고치지 않은 기본 뱃지 EVENT 가 「추천」으로 바뀌지 않고 남았다';
  END IF;
END $$;
