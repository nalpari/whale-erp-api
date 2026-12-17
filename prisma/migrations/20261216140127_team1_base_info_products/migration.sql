-- 기초정보관리 — 단위 상품 · 상품 리스트 · 카테고리 · 가격 · 점포 적용의 표 22개. 표만 만든다(데이터 · 메뉴 없음).
-- 근거(모두 whale-erp-new-front): docs/erd/team1/README.md 「기초정보관리 · 상품」 · 「기초정보관리 · 카테고리 · 가격 · 점포 적용」,
-- docs/raw/2026-11-26-기초정보-정책서.md(PL-번호), okf/master.md. 옵션 상품 · 즐겨찾기 · 상품 뱃지는 20261216095746 에 있다.
--
-- BP 마다 하나인 표준 상품 리스트 · 표준 카테고리와 점포마다 하나인 기본 노출 줄은 여기서 넣지 않는다. 새 BP · 새 점포에 넣는
-- 코드가 아직 없어, 지금 넣으면 그 뒤에 생긴 것만 빠진다 — 그 코드를 만드는 api 작업의 마이그레이션이 기존 것을 함께 채운다.
--
-- 「앱 검사」라고 적은 규칙(같은 BP 인지, 세트에는 단일 상품만 등)은 DB 가 막지 않는다.

CREATE TYPE "product_type" AS ENUM ('SINGLE', 'SET');
COMMENT ON TYPE "product_type" IS '단일 상품 · 세트 상품';
CREATE TYPE "product_tax_type" AS ENUM ('TAXABLE', 'EXEMPT', 'NON_TAXABLE');
COMMENT ON TYPE "product_tax_type" IS '과세 · 면세 · 비과세';
CREATE TYPE "product_image_file_type" AS ENUM ('JPG', 'PNG');
COMMENT ON TYPE "product_image_file_type" IS 'JPG · PNG';
CREATE TYPE "price_list_type" AS ENUM ('GENERAL', 'PROMOTION');
COMMENT ON TYPE "price_list_type" IS '일반 · 프로모션';
CREATE TYPE "product_list_role" AS ENUM ('DEFAULT', 'PERIOD');
COMMENT ON TYPE "product_list_role" IS '기본 · 기간';

-- 단위 상품
CREATE TABLE "products" (
    "product_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "product_code" TEXT NOT NULL,
    "product_type" "product_type" NOT NULL DEFAULT 'SINGLE',
    "name" TEXT NOT NULL,
    "name_en" TEXT,
    "name_zh_hans" TEXT,
    "name_zh_hant" TEXT,
    "name_ja" TEXT,
    "description" TEXT NOT NULL,
    "tax_type" "product_tax_type" NOT NULL DEFAULT 'TAXABLE',
    "standard_price_amount" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "is_all_stores" BOOLEAN NOT NULL DEFAULT true,
    "first_activated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "products_pkey" PRIMARY KEY ("product_id")
);
ALTER TABLE "products" ADD CONSTRAINT "products_product_code_format" CHECK ("product_code" ~ '^PD[0-9]{6}$');
ALTER TABLE "products" ADD CONSTRAINT "products_name_length" CHECK (char_length("name") BETWEEN 1 AND 50);
ALTER TABLE "products" ADD CONSTRAINT "products_translated_names_length" CHECK (char_length("name_en") BETWEEN 1 AND 100 AND char_length("name_zh_hans") BETWEEN 1 AND 100 AND char_length("name_zh_hant") BETWEEN 1 AND 100 AND char_length("name_ja") BETWEEN 1 AND 100);
ALTER TABLE "products" ADD CONSTRAINT "products_description_length" CHECK (char_length("description") BETWEEN 1 AND 200);
ALTER TABLE "products" ADD CONSTRAINT "products_standard_price_amount_range" CHECK ("standard_price_amount" BETWEEN 0 AND 999999999);
ALTER TABLE "products" ADD CONSTRAINT "products_is_active_first_activated_at" CHECK (NOT "is_active" OR "first_activated_at" IS NOT NULL);
CREATE UNIQUE INDEX "products_bp_code_id_product_code_key" ON "products" ("bp_code_id", "product_code");
COMMENT ON TABLE "products" IS '단위 상품 — 새 상품은 비활성이고(PL-13), 한 번도 활성화하지 않은 상품만 행을 지운다(PL-14) — 그래서 is_deleted 가 없다.';
COMMENT ON COLUMN "products"."product_id" IS '단위 상품 ID';
COMMENT ON COLUMN "products"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "products"."product_code" IS '상품 코드 — PD+6자리, 자동 채번, 변경 불가, BP 안 고유. 지운 코드도 다시 쓰지 않는다(앱 채번)';
COMMENT ON COLUMN "products"."product_type" IS '상품 유형 — 단일 · 세트. 세트는 연결 상품이 1줄 이상(앱 검사)';
COMMENT ON COLUMN "products"."name" IS '상품명 — 1~50자';
COMMENT ON COLUMN "products"."name_en" IS '영어 이름 — 선택, 100자까지';
COMMENT ON COLUMN "products"."name_zh_hans" IS '중국어 간체 이름 — 선택, 100자까지';
COMMENT ON COLUMN "products"."name_zh_hant" IS '중국어 번체 이름 — 선택, 100자까지';
COMMENT ON COLUMN "products"."name_ja" IS '일본어 이름 — 선택, 100자까지';
COMMENT ON COLUMN "products"."description" IS '설명 — 1~200자, 필수';
COMMENT ON COLUMN "products"."tax_type" IS '과세 구분 — 과세(가격에 VAT 포함) · 면세 · 비과세';
COMMENT ON COLUMN "products"."standard_price_amount" IS '표준가격 — 0 이상 원 단위 정수, 9자리까지. 0 은 무료. 가격 적용 순서의 마지막(PL-34)';
COMMENT ON COLUMN "products"."is_active" IS '활성 여부 — 처음 false(PL-13)';
COMMENT ON COLUMN "products"."is_all_stores" IS '전체 점포 여부 — 대상 점포(PL-15). true 면 표준 상품 리스트를 쓰는 모든 점포, false 면 product_store_mappings 의 점포만';
COMMENT ON COLUMN "products"."first_activated_at" IS '처음 활성화 일시 — 비어 있을 때만 행을 지울 수 있다(PL-14)';
COMMENT ON COLUMN "products"."created_at" IS '등록 일시';
COMMENT ON COLUMN "products"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "products"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "products"."updated_by" IS '수정자 — admin_accounts FK';

-- 단위 상품 이미지
CREATE TABLE "product_image_files" (
    "product_image_file_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_id" INTEGER NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_type" "product_image_file_type" NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_image_files_pkey" PRIMARY KEY ("product_image_file_id")
);
ALTER TABLE "product_image_files" ADD CONSTRAINT "product_image_files_file_name_length" CHECK (char_length("file_name") BETWEEN 1 AND 255);
ALTER TABLE "product_image_files" ADD CONSTRAINT "product_image_files_size_bytes_range" CHECK ("size_bytes" BETWEEN 1 AND 5242880);
CREATE UNIQUE INDEX "product_image_files_storage_key_key" ON "product_image_files" ("storage_key");
CREATE UNIQUE INDEX "product_image_files_product_id_key" ON "product_image_files" ("product_id") WHERE NOT "is_deleted";
CREATE INDEX "product_image_files_product_id_idx" ON "product_image_files" ("product_id");
COMMENT ON TABLE "product_image_files" IS '단위 상품 이미지 — 목록 이미지 1장(PL-11). 바꾸면 기존 행을 삭제 처리하고 새 행을 만든다.';
COMMENT ON COLUMN "product_image_files"."product_image_file_id" IS '이미지 ID';
COMMENT ON COLUMN "product_image_files"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "product_image_files"."file_name" IS '파일 이름 — 1~255자';
COMMENT ON COLUMN "product_image_files"."file_type" IS '파일 종류 — JPG · PNG';
COMMENT ON COLUMN "product_image_files"."size_bytes" IS '파일 크기 — 5MB 이하';
COMMENT ON COLUMN "product_image_files"."storage_key" IS '저장 위치 — 파일 저장소 키, 행마다 고유';
COMMENT ON COLUMN "product_image_files"."is_deleted" IS '삭제 여부 — 교체 · 빼기 시 true';
COMMENT ON COLUMN "product_image_files"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_image_files"."created_by" IS '등록자 — admin_accounts FK';

-- 단위 상품 뱃지 매핑
CREATE TABLE "product_badge_mappings" (
    "product_id" INTEGER NOT NULL,
    "product_badge_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_badge_mappings_pkey" PRIMARY KEY ("product_id", "product_badge_id")
);
CREATE INDEX "product_badge_mappings_product_badge_id_idx" ON "product_badge_mappings" ("product_badge_id");
COMMENT ON TABLE "product_badge_mappings" IS '단위 상품 뱃지 매핑 — 상품에 단 뱃지 한 줄. 빼면 행을 지운다.';
COMMENT ON COLUMN "product_badge_mappings"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "product_badge_mappings"."product_badge_id" IS '상품 뱃지 — product_badges FK, 같은 BP 의 뱃지. 새로 고르는 것은 활성만(앱 검사)';
COMMENT ON COLUMN "product_badge_mappings"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_badge_mappings"."created_by" IS '등록자 — admin_accounts FK';

-- 연결 상품
CREATE TABLE "product_components" (
    "product_component_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_id" INTEGER NOT NULL,
    "component_product_id" INTEGER NOT NULL,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_components_pkey" PRIMARY KEY ("product_component_id")
);
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_component_product_id_not_self" CHECK ("component_product_id" <> "product_id");
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_display_order_positive" CHECK ("display_order" >= 1);
CREATE INDEX "product_components_product_id_idx" ON "product_components" ("product_id");
CREATE INDEX "product_components_component_product_id_idx" ON "product_components" ("component_product_id");
COMMENT ON TABLE "product_components" IS '연결 상품 — 세트 상품을 이루는 단일 상품 한 줄(PL-46). 수량 칸이 없어 같은 상품이 두 개면 두 줄이다. 줄을 빼면 행과 그 줄의 옵션 SET 을 지운다.';
COMMENT ON COLUMN "product_components"."product_component_id" IS '연결 상품 ID';
COMMENT ON COLUMN "product_components"."product_id" IS '세트 상품 — products FK, product_type = SET(앱 검사)';
COMMENT ON COLUMN "product_components"."component_product_id" IS '연결 상품 — products FK, product_type = SINGLE 만(앱 검사)';
COMMENT ON COLUMN "product_components"."display_order" IS '표시 순서 — 1부터. 같은 상품의 묶음 번호(「아메리카노 1」)를 이 순서로 매긴다';
COMMENT ON COLUMN "product_components"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_components"."created_by" IS '등록자 — admin_accounts FK';

-- 옵션 SET
CREATE TABLE "product_option_sets" (
    "product_option_set_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_id" INTEGER NOT NULL,
    "product_component_id" INTEGER,
    "name" TEXT NOT NULL,
    "is_required" BOOLEAN NOT NULL DEFAULT false,
    "is_multiple" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "product_option_sets_pkey" PRIMARY KEY ("product_option_set_id")
);
ALTER TABLE "product_option_sets" ADD CONSTRAINT "product_option_sets_name_length" CHECK (char_length("name") BETWEEN 1 AND 30);
ALTER TABLE "product_option_sets" ADD CONSTRAINT "product_option_sets_display_order_positive" CHECK ("display_order" >= 1);
CREATE INDEX "product_option_sets_product_id_idx" ON "product_option_sets" ("product_id");
CREATE INDEX "product_option_sets_product_component_id_idx" ON "product_option_sets" ("product_component_id");
COMMENT ON TABLE "product_option_sets" IS '옵션 SET — 단위 상품의 옵션 묶음(PL-12). 세트 상품은 연결 줄을 비우면 세트 공통, 채우면 그 연결 줄의 묶음이다(PL-47).';
COMMENT ON COLUMN "product_option_sets"."product_option_set_id" IS '옵션 SET ID';
COMMENT ON COLUMN "product_option_sets"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "product_option_sets"."product_component_id" IS '연결 상품 — product_components FK, 비면 세트 공통(단일 상품은 늘 비움). 그 상품의 연결 줄이어야 한다(앱 검사)';
COMMENT ON COLUMN "product_option_sets"."name" IS 'SET 이름 — 1~30자';
COMMENT ON COLUMN "product_option_sets"."is_required" IS '필수선택 여부';
COMMENT ON COLUMN "product_option_sets"."is_multiple" IS '다중선택 여부 — false 면 한 옵션만 고른다';
COMMENT ON COLUMN "product_option_sets"."display_order" IS '노출 순서 — 1부터';
COMMENT ON COLUMN "product_option_sets"."is_active" IS '사용 여부';
COMMENT ON COLUMN "product_option_sets"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_option_sets"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "product_option_sets"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "product_option_sets"."updated_by" IS '수정자 — admin_accounts FK';

-- 옵션
CREATE TABLE "product_options" (
    "product_option_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_option_set_id" INTEGER NOT NULL,
    "option_product_id" INTEGER NOT NULL,
    "extra_price_amount" INTEGER NOT NULL,
    "is_price_overridden" BOOLEAN NOT NULL DEFAULT false,
    "max_quantity" INTEGER,
    "default_quantity" INTEGER,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "product_options_pkey" PRIMARY KEY ("product_option_id")
);
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_extra_price_amount_range" CHECK ("extra_price_amount" BETWEEN 0 AND 999999999);
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_max_quantity_range" CHECK ("max_quantity" BETWEEN 1 AND 99);
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_default_quantity_fields" CHECK ("default_quantity" IS NULL OR ("max_quantity" IS NOT NULL AND "default_quantity" BETWEEN 1 AND "max_quantity" AND "is_default"));
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_display_order_positive" CHECK ("display_order" >= 1);
CREATE UNIQUE INDEX "product_options_product_option_set_id_option_product_id_key" ON "product_options" ("product_option_set_id", "option_product_id");
-- 기본 선택을 다른 옵션으로 옮길 때 줄을 어떤 순서로 저장해도 되게 커밋 때 본다(DEFERRED).
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_product_option_set_id_default_excl"
  EXCLUDE USING btree ("product_option_set_id" WITH =) WHERE ("is_default") DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX "product_options_option_product_id_idx" ON "product_options" ("option_product_id");
COMMENT ON TABLE "product_options" IS '옵션 — 옵션 SET 안의 옵션 한 줄 — 어떤 옵션 상품을 얼마에 넣는지(PL-12 · 44 · 45).';
COMMENT ON COLUMN "product_options"."product_option_id" IS '옵션 ID';
COMMENT ON COLUMN "product_options"."product_option_set_id" IS '옵션 SET — product_option_sets FK';
COMMENT ON COLUMN "product_options"."option_product_id" IS '옵션 상품 — option_products FK, 한 SET 안 고유';
COMMENT ON COLUMN "product_options"."extra_price_amount" IS '추가 가격 — 0 이상, 9자리까지. 옵션 상품의 기본 추가 가격을 복사해 채우고 비우면 0원';
COMMENT ON COLUMN "product_options"."is_price_overridden" IS '추가 가격 직접 수정 여부 — false 인 줄만 옵션 상품의 기본 추가 가격을 바꿀 때 함께 바뀐다(PL-45 잠정)';
COMMENT ON COLUMN "product_options"."max_quantity" IS '최대 수량 — 1~99(잠정). 비면 수량 선택 없음';
COMMENT ON COLUMN "product_options"."default_quantity" IS '기본 수량 — 최대 수량이 있는 기본 선택 옵션만, 1~최대 수량. 이만큼은 상품 금액에 들어 있다';
COMMENT ON COLUMN "product_options"."is_default" IS '기본 선택 여부 — SET 마다 하나';
COMMENT ON COLUMN "product_options"."display_order" IS '노출 순서 — 1부터';
COMMENT ON COLUMN "product_options"."is_active" IS '사용 여부 — 끄면 부가서비스에 보이지 않는다';
COMMENT ON COLUMN "product_options"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_options"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "product_options"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "product_options"."updated_by" IS '수정자 — admin_accounts FK';

-- 단위 상품 점포 매핑
CREATE TABLE "product_store_mappings" (
    "product_id" INTEGER NOT NULL,
    "store_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_store_mappings_pkey" PRIMARY KEY ("product_id", "store_id")
);
CREATE INDEX "product_store_mappings_store_id_idx" ON "product_store_mappings" ("store_id");
COMMENT ON TABLE "product_store_mappings" IS '단위 상품 점포 매핑 — 단위 상품의 대상 점포(PL-15). products.is_all_stores 가 false 일 때만 행을 둔다. 풀면 행을 지운다.';
COMMENT ON COLUMN "product_store_mappings"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "product_store_mappings"."store_id" IS '점포 — stores FK. 본사 점포(is_hq)는 넣지 않고, 폐점 점포는 새로 넣지 않는다 — 폐점 전 행은 남는다(앱 검사, PL-3)';
COMMENT ON COLUMN "product_store_mappings"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_store_mappings"."created_by" IS '등록자 — admin_accounts FK';

-- 상품 리스트
CREATE TABLE "product_lists" (
    "product_list_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "is_standard" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "product_lists_pkey" PRIMARY KEY ("product_list_id")
);
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_name_length" CHECK (char_length("name") BETWEEN 1 AND 50);
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_is_standard_fields" CHECK (NOT "is_standard" OR ("is_active" AND NOT "is_deleted"));
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_created_by_required" CHECK ("is_standard" OR "created_by" IS NOT NULL);
CREATE UNIQUE INDEX "product_lists_bp_code_id_is_standard_key" ON "product_lists" ("bp_code_id") WHERE "is_standard";
CREATE INDEX "product_lists_bp_code_id_idx" ON "product_lists" ("bp_code_id");
COMMENT ON TABLE "product_lists" IS '상품 리스트 — 단위 상품을 묶어 점포에 통째로 적용하는 단위(PL-16). 표준 상품 리스트(is_standard)는 BP 마다 한 줄이고 늘 활성, 지울 수 없다.';
COMMENT ON COLUMN "product_lists"."product_list_id" IS '상품 리스트 ID';
COMMENT ON COLUMN "product_lists"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "product_lists"."is_standard" IS '표준 상품 리스트 여부 — true 인 행은 BP 마다 하나';
COMMENT ON COLUMN "product_lists"."name" IS '리스트명 — 1~50자';
COMMENT ON COLUMN "product_lists"."is_active" IS '활성 여부 — 처음 false. 표준은 늘 true';
COMMENT ON COLUMN "product_lists"."is_deleted" IS '삭제 여부 — 점포에 매핑된 리스트는 지울 수 없다(PL-19, 앱 검사)';
COMMENT ON COLUMN "product_lists"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_lists"."created_by" IS '등록자 — admin_accounts FK. BP 가 생길 때 만든 표준 상품 리스트는 NULL';
COMMENT ON COLUMN "product_lists"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "product_lists"."updated_by" IS '수정자 — admin_accounts FK';

-- 상품 리스트 상품
CREATE TABLE "product_list_items" (
    "product_list_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "product_list_items_pkey" PRIMARY KEY ("product_list_id", "product_id")
);
CREATE INDEX "product_list_items_product_id_idx" ON "product_list_items" ("product_id");
COMMENT ON TABLE "product_list_items" IS '상품 리스트 상품 — 상품 리스트에 담은 단위 상품(N:N). 빼면 행과 그 리스트의 가격 줄 · 카테고리 배정을 지운다(PL-18).';
COMMENT ON COLUMN "product_list_items"."product_list_id" IS '상품 리스트 — product_lists FK';
COMMENT ON COLUMN "product_list_items"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "product_list_items"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_list_items"."created_by" IS '등록자 — admin_accounts FK';

-- 카테고리 리스트
CREATE TABLE "category_lists" (
    "category_list_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "is_standard" BOOLEAN NOT NULL DEFAULT false,
    "product_list_id" INTEGER,
    "category_list_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "category_lists_pkey" PRIMARY KEY ("category_list_id")
);
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_category_list_code_format" CHECK ("category_list_code" ~ '^CT[0-9]{6}$');
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_name_length" CHECK (char_length("name") BETWEEN 1 AND 30);
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_is_standard_product_list_id" CHECK ("is_standard" = ("product_list_id" IS NULL));
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_created_by_required" CHECK ("is_standard" OR "created_by" IS NOT NULL);
CREATE UNIQUE INDEX "category_lists_bp_code_id_category_list_code_key" ON "category_lists" ("bp_code_id", "category_list_code");
CREATE UNIQUE INDEX "category_lists_product_list_id_key" ON "category_lists" ("product_list_id");
CREATE UNIQUE INDEX "category_lists_bp_code_id_is_standard_key" ON "category_lists" ("bp_code_id") WHERE "is_standard";
CREATE UNIQUE INDEX "category_lists_bp_code_id_name_key" ON "category_lists" ("bp_code_id", "name");
COMMENT ON TABLE "category_lists" IS '카테고리 리스트 — 분류 트리 한 벌. 표준 카테고리는 BP 마다 하나(PL-23), 나머지는 상품 리스트와 1:1(PL-25). 지우면 행과 분류 · 배정을 지운다(PL-27).';
COMMENT ON COLUMN "category_lists"."category_list_id" IS '카테고리 리스트 ID';
COMMENT ON COLUMN "category_lists"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "category_lists"."is_standard" IS '표준 카테고리 여부 — true 인 행은 BP 마다 하나';
COMMENT ON COLUMN "category_lists"."product_list_id" IS '상품 리스트 — product_lists FK, 고유(1:1). 표준 카테고리면 비움, 아니면 필수. 표준 상품 리스트는 넣지 않는다 — 표준 카테고리를 쓴다(앱 검사)';
COMMENT ON COLUMN "category_lists"."category_list_code" IS '리스트 코드 — CT+6자리, 자동 채번, 변경 불가, BP 안 고유. 지운 코드도 다시 쓰지 않는다(앱 채번)';
COMMENT ON COLUMN "category_lists"."name" IS '리스트명 — 1~30자, BP 안 고유(글자 그대로 비교). 표준은 「표준 카테고리」';
COMMENT ON COLUMN "category_lists"."is_active" IS '사용 여부';
COMMENT ON COLUMN "category_lists"."created_at" IS '등록 일시';
COMMENT ON COLUMN "category_lists"."created_by" IS '등록자 — admin_accounts FK. BP 가 생길 때 만든 표준 카테고리는 NULL';
COMMENT ON COLUMN "category_lists"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "category_lists"."updated_by" IS '수정자 — admin_accounts FK';

-- 분류
CREATE TABLE "categories" (
    "category_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "category_list_id" INTEGER NOT NULL,
    "parent_category_id" INTEGER,
    "depth" INTEGER NOT NULL,
    "category_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("category_id")
);
ALTER TABLE "categories" ADD CONSTRAINT "categories_depth_parent_category_id" CHECK (("depth" = 1 AND "parent_category_id" IS NULL) OR ("depth" = 2 AND "parent_category_id" IS NOT NULL));
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_category_id_not_self" CHECK ("parent_category_id" <> "category_id");
ALTER TABLE "categories" ADD CONSTRAINT "categories_category_code_format" CHECK ("category_code" ~ '^(SC|CL)[0-9]{4}$');
ALTER TABLE "categories" ADD CONSTRAINT "categories_name_length" CHECK (char_length("name") BETWEEN 1 AND 30);
ALTER TABLE "categories" ADD CONSTRAINT "categories_display_order_positive" CHECK ("display_order" >= 1);
CREATE UNIQUE INDEX "categories_category_list_id_category_code_key" ON "categories" ("category_list_id", "category_code");
CREATE INDEX "categories_parent_category_id_idx" ON "categories" ("parent_category_id");
COMMENT ON TABLE "categories" IS '분류 — 카테고리 리스트 안의 분류 하나. 2단계까지(PL-20). 지우면 행과 하위 분류 · 배정을 지운다(PL-27).';
COMMENT ON COLUMN "categories"."category_id" IS '분류 ID';
COMMENT ON COLUMN "categories"."category_list_id" IS '카테고리 리스트 — category_lists FK';
COMMENT ON COLUMN "categories"."parent_category_id" IS '상위 분류 — categories FK, 1단계는 비움. 같은 리스트의 1단계만(앱 검사)';
COMMENT ON COLUMN "categories"."depth" IS '단계 — 1 · 2';
COMMENT ON COLUMN "categories"."category_code" IS '분류 코드 — 표준 카테고리 SC+4자리, 카테고리 리스트 CL+4자리. 자동 채번, 변경 불가. BP 안 모든 리스트에 걸쳐 이어 세고, 지운 코드도 다시 쓰지 않는다(앱 채번)';
COMMENT ON COLUMN "categories"."name" IS '분류명 — 1~30자';
COMMENT ON COLUMN "categories"."is_active" IS '사용 여부 — 미사용 분류에도 배정할 수 있다';
COMMENT ON COLUMN "categories"."display_order" IS '노출 순서 — 형제 분류 사이, 1부터';
COMMENT ON COLUMN "categories"."created_at" IS '등록 일시';
COMMENT ON COLUMN "categories"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "categories"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "categories"."updated_by" IS '수정자 — admin_accounts FK';

-- 분류 상품 배정
CREATE TABLE "category_products" (
    "category_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "category_products_pkey" PRIMARY KEY ("category_id", "product_id")
);
ALTER TABLE "category_products" ADD CONSTRAINT "category_products_display_order_positive" CHECK ("display_order" >= 1);
CREATE INDEX "category_products_product_id_idx" ON "category_products" ("product_id");
COMMENT ON TABLE "category_products" IS '분류 상품 배정 — 분류에 배정한 단위 상품(PL-22, N:N). 빼면 행을 지운다.';
COMMENT ON COLUMN "category_products"."category_id" IS '분류 — categories FK';
COMMENT ON COLUMN "category_products"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "category_products"."display_order" IS '노출 순서 — 분류 안 상품 순서, 1부터. 새로 배정한 상품은 맨 아래';
COMMENT ON COLUMN "category_products"."created_at" IS '등록 일시';
COMMENT ON COLUMN "category_products"."created_by" IS '등록자 — admin_accounts FK';

-- 가격 리스트
CREATE TABLE "price_lists" (
    "price_list_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "product_list_id" INTEGER NOT NULL,
    "price_list_type" "price_list_type" NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "reference_price_list_id" INTEGER,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "price_lists_pkey" PRIMARY KEY ("price_list_id")
);
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_name_length" CHECK (char_length("name") BETWEEN 1 AND 30);
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_price_list_type_fields" CHECK (("price_list_type" = 'GENERAL' AND "start_date" IS NULL AND "end_date" IS NULL AND "reference_price_list_id" IS NULL) OR ("price_list_type" = 'PROMOTION' AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "end_date" >= "start_date"));
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_reference_price_list_id_not_self" CHECK ("reference_price_list_id" <> "price_list_id");
CREATE INDEX "price_lists_bp_code_id_idx" ON "price_lists" ("bp_code_id");
CREATE INDEX "price_lists_product_list_id_idx" ON "price_lists" ("product_list_id");
CREATE INDEX "price_lists_reference_price_list_id_idx" ON "price_lists" ("reference_price_list_id");
COMMENT ON TABLE "price_lists" IS '가격 리스트 — 상품 리스트 하나에 붙는 가격표(PL-31). 상품 리스트 · 유형은 등록 뒤 바꾸지 않는다. 논리 삭제.';
COMMENT ON COLUMN "price_lists"."price_list_id" IS '가격 리스트 ID';
COMMENT ON COLUMN "price_lists"."bp_code_id" IS 'BP — bp_codes FK';
COMMENT ON COLUMN "price_lists"."product_list_id" IS '상품 리스트 — product_lists FK, 변경 불가. 표준 상품 리스트에는 프로모션만(앱 검사)';
COMMENT ON COLUMN "price_lists"."price_list_type" IS '가격 리스트 유형 — 일반 · 프로모션, 변경 불가';
COMMENT ON COLUMN "price_lists"."name" IS '가격 리스트 이름 — 1~30자';
COMMENT ON COLUMN "price_lists"."start_date" IS '시작일 — 프로모션만 필수, 일반은 비움';
COMMENT ON COLUMN "price_lists"."end_date" IS '종료일 — 프로모션만 필수, 시작일 이후(같은 날 포함). 상태는 기간으로 셈한다(PL-35)';
COMMENT ON COLUMN "price_lists"."reference_price_list_id" IS '기준 가격 리스트 — price_lists FK. 프로모션만, 같은 상품 리스트의 일반(앱 검사). 비면 표준가격';
COMMENT ON COLUMN "price_lists"."is_deleted" IS '삭제 여부';
COMMENT ON COLUMN "price_lists"."created_at" IS '등록 일시';
COMMENT ON COLUMN "price_lists"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "price_lists"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "price_lists"."updated_by" IS '수정자 — admin_accounts FK';

-- 가격 줄
CREATE TABLE "price_list_items" (
    "price_list_item_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "price_list_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "base_price_amount" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "price_list_items_pkey" PRIMARY KEY ("price_list_item_id")
);
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_base_price_amount_range" CHECK ("base_price_amount" BETWEEN 0 AND 999999999);
CREATE UNIQUE INDEX "price_list_items_price_list_id_product_id_key" ON "price_list_items" ("price_list_id", "product_id");
CREATE INDEX "price_list_items_product_id_idx" ON "price_list_items" ("product_id");
COMMENT ON TABLE "price_list_items" IS '가격 줄 — 가격 리스트의 상품 하나의 기본 가격(PL-32). 가격을 적어 저장해야 행이 생긴다(PL-18).';
COMMENT ON COLUMN "price_list_items"."price_list_item_id" IS '가격 줄 ID';
COMMENT ON COLUMN "price_list_items"."price_list_id" IS '가격 리스트 — price_lists FK';
COMMENT ON COLUMN "price_list_items"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "price_list_items"."base_price_amount" IS '기본 가격 — 0 이상, 9자리까지. 비면 다음 순위 가격, 0 은 무료(PL-33)';
COMMENT ON COLUMN "price_list_items"."created_at" IS '등록 일시';
COMMENT ON COLUMN "price_list_items"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "price_list_items"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "price_list_items"."updated_by" IS '수정자 — admin_accounts FK';

-- 부가서비스별 가격
CREATE TABLE "price_list_item_service_prices" (
    "price_list_item_id" INTEGER NOT NULL,
    "service_code" TEXT NOT NULL,
    "price_amount" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER NOT NULL,

    CONSTRAINT "price_list_item_service_prices_pkey" PRIMARY KEY ("price_list_item_id", "service_code")
);
ALTER TABLE "price_list_item_service_prices" ADD CONSTRAINT "price_list_item_service_prices_price_amount_range" CHECK ("price_amount" BETWEEN 0 AND 999999999);
ALTER TABLE "price_list_item_service_prices" ADD CONSTRAINT "price_list_item_service_prices_service_code_format" CHECK ("service_code" ~ '^[A-Z][A-Z0-9_]{0,19}$');
COMMENT ON TABLE "price_list_item_service_prices" IS '부가서비스별 가격 — 프로모션 가격 줄의 부가서비스별 칸(PL-32, 일반은 없음 — 앱 검사). 비우면 행을 지운다.';
COMMENT ON COLUMN "price_list_item_service_prices"."price_list_item_id" IS '가격 줄 — price_list_items FK';
COMMENT ON COLUMN "price_list_item_service_prices"."service_code" IS '부가서비스 코드 — 공통코드 SERVICE';
COMMENT ON COLUMN "price_list_item_service_prices"."price_amount" IS '가격 — 0 이상, 9자리까지. 0 은 무료';
COMMENT ON COLUMN "price_list_item_service_prices"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "price_list_item_service_prices"."updated_by" IS '수정자 — admin_accounts FK';

-- 가격 변경 이력
CREATE TABLE "price_change_histories" (
    "price_change_history_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "product_id" INTEGER NOT NULL,
    "price_list_id" INTEGER,
    "service_code" TEXT,
    "before_amount" INTEGER,
    "after_amount" INTEGER,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" INTEGER NOT NULL,

    CONSTRAINT "price_change_histories_pkey" PRIMARY KEY ("price_change_history_id")
);
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_amounts_range" CHECK ("before_amount" BETWEEN 0 AND 999999999 AND "after_amount" BETWEEN 0 AND 999999999);
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_amounts_changed" CHECK ("before_amount" IS DISTINCT FROM "after_amount");
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_service_code_price_list_id" CHECK ("service_code" IS NULL OR "price_list_id" IS NOT NULL);
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_service_code_format" CHECK ("service_code" ~ '^[A-Z][A-Z0-9_]{0,19}$');
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_after_amount_required" CHECK ("price_list_id" IS NOT NULL OR "after_amount" IS NOT NULL);
CREATE INDEX "price_change_histories_product_id_changed_at_idx" ON "price_change_histories" ("product_id", "changed_at");
CREATE INDEX "price_change_histories_price_list_id_changed_at_idx" ON "price_change_histories" ("price_list_id", "changed_at");
COMMENT ON TABLE "price_change_histories" IS '가격 변경 이력 — 표준가격 · 가격 리스트 가격이 바뀔 때마다 칸마다 한 행(PL-37). 지우지 않는다 — 한 번도 활성화하지 않은 상품을 지울 때만 그 상품 것을 함께 지운다.';
COMMENT ON COLUMN "price_change_histories"."price_change_history_id" IS '변경 이력 ID';
COMMENT ON COLUMN "price_change_histories"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "price_change_histories"."price_list_id" IS '가격 리스트 — price_lists FK, 비면 표준가격 변경';
COMMENT ON COLUMN "price_change_histories"."service_code" IS '부가서비스 코드 — 공통코드 SERVICE, 비면 기본 가격(표준가격)';
COMMENT ON COLUMN "price_change_histories"."before_amount" IS '이전 값 — 비면 빈 칸이었다';
COMMENT ON COLUMN "price_change_histories"."after_amount" IS '새 값 — 비면 빈 칸으로 바꿨다. 표준가격은 비울 수 없어 늘 있다';
COMMENT ON COLUMN "price_change_histories"."changed_at" IS '변경 일시';
COMMENT ON COLUMN "price_change_histories"."changed_by" IS '변경자 — admin_accounts FK';

-- 점포 적용
CREATE TABLE "store_master_data_settings" (
    "store_id" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "store_master_data_settings_pkey" PRIMARY KEY ("store_id")
);
COMMENT ON TABLE "store_master_data_settings" IS '점포 적용 — 점포의 점포 적용 한 줄(점포와 1:1, PL-40). 칸이 수정 기록뿐이라 둘지는 1팀 확인이 남아 있다(front ERD).';
COMMENT ON COLUMN "store_master_data_settings"."store_id" IS '점포 — stores FK. 본사 점포(is_hq)는 넣지 않는다(앱 검사)';
COMMENT ON COLUMN "store_master_data_settings"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "store_master_data_settings"."updated_by" IS '수정자 — admin_accounts FK';

-- 점포 상품 리스트
CREATE TABLE "store_product_lists" (
    "store_product_list_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "store_id" INTEGER NOT NULL,
    "product_list_id" INTEGER NOT NULL,
    "is_category_used" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "store_product_lists_pkey" PRIMARY KEY ("store_product_list_id")
);
CREATE UNIQUE INDEX "store_product_lists_store_id_product_list_id_key" ON "store_product_lists" ("store_id", "product_list_id");
CREATE INDEX "store_product_lists_product_list_id_idx" ON "store_product_lists" ("product_list_id");
COMMENT ON TABLE "store_product_lists" IS '점포 상품 리스트 — 점포가 쓸 수 있는 상품 리스트 매핑(PL-17). 표준 상품 리스트는 매핑이 필요 없어 넣지 않는다(앱 검사). 풀면 행을 지운다.';
COMMENT ON COLUMN "store_product_lists"."store_product_list_id" IS '점포 상품 리스트 ID';
COMMENT ON COLUMN "store_product_lists"."store_id" IS '점포 — stores FK. 본사 점포(is_hq)는 넣지 않고, 폐점 점포는 새로 넣지 않는다 — 폐점 전 행은 남는다(앱 검사, PL-3)';
COMMENT ON COLUMN "store_product_lists"."product_list_id" IS '상품 리스트 — product_lists FK';
COMMENT ON COLUMN "store_product_lists"."is_category_used" IS '카테고리 사용 여부 — false 면 그 리스트 상품을 분류 없이 보인다(쟁점 3)';
COMMENT ON COLUMN "store_product_lists"."created_at" IS '등록 일시';
COMMENT ON COLUMN "store_product_lists"."created_by" IS '등록자 — admin_accounts FK';

-- 점포 상품 리스트 노출
CREATE TABLE "product_list_schedules" (
    "product_list_schedule_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "store_id" INTEGER NOT NULL,
    "product_list_id" INTEGER NOT NULL,
    "list_role" "product_list_role" NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "general_price_list_id" INTEGER,
    "promotion_price_list_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER,

    CONSTRAINT "product_list_schedules_pkey" PRIMARY KEY ("product_list_schedule_id")
);
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_list_role_fields" CHECK (("list_role" = 'DEFAULT' AND "start_date" IS NULL AND "end_date" IS NULL) OR ("list_role" = 'PERIOD' AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "end_date" >= "start_date"));
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_created_by_required" CHECK ("list_role" = 'DEFAULT' OR "created_by" IS NOT NULL);
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_price_lists_not_same" CHECK ("general_price_list_id" <> "promotion_price_list_id");
CREATE UNIQUE INDEX "product_list_schedules_store_id_default_key" ON "product_list_schedules" ("store_id") WHERE "list_role" = 'DEFAULT';
CREATE INDEX "product_list_schedules_store_id_idx" ON "product_list_schedules" ("store_id");
CREATE INDEX "product_list_schedules_product_list_id_idx" ON "product_list_schedules" ("product_list_id");
CREATE INDEX "product_list_schedules_general_price_list_id_idx" ON "product_list_schedules" ("general_price_list_id");
CREATE INDEX "product_list_schedules_promotion_price_list_id_idx" ON "product_list_schedules" ("promotion_price_list_id");
COMMENT ON TABLE "product_list_schedules" IS '점포 상품 리스트 노출 — 점포의 기본 상품 리스트 하나와 기간 상품 리스트들, 줄마다 일반 · 프로모션 가격 리스트(PL-17 · 36).';
COMMENT ON COLUMN "product_list_schedules"."product_list_schedule_id" IS '노출 ID';
COMMENT ON COLUMN "product_list_schedules"."store_id" IS '점포 — stores FK. 본사 점포(is_hq)는 넣지 않고, 폐점 점포는 새로 넣지 않는다 — 폐점 전 행은 남는다(앱 검사, PL-3)';
COMMENT ON COLUMN "product_list_schedules"."product_list_id" IS '상품 리스트 — product_lists FK. 표준이거나 그 점포에 매핑된 리스트(앱 검사)';
COMMENT ON COLUMN "product_list_schedules"."list_role" IS '노출 역할 — 기본은 점포마다 하나, 기간은 여럿';
COMMENT ON COLUMN "product_list_schedules"."start_date" IS '시작일 — 기간만 필수';
COMMENT ON COLUMN "product_list_schedules"."end_date" IS '종료일 — 기간만 필수, 시작일 이후(같은 날 포함)';
COMMENT ON COLUMN "product_list_schedules"."general_price_list_id" IS '일반 가격 리스트 — price_lists FK, 그 상품 리스트의 일반(앱 검사). 비면 표준가격';
COMMENT ON COLUMN "product_list_schedules"."promotion_price_list_id" IS '프로모션 가격 리스트 — price_lists FK, 그 상품 리스트의 프로모션(앱 검사). 비면 일반 가격';
COMMENT ON COLUMN "product_list_schedules"."created_at" IS '등록 일시';
COMMENT ON COLUMN "product_list_schedules"."created_by" IS '등록자 — admin_accounts FK. 자동으로 넣은 기본 줄은 NULL';
COMMENT ON COLUMN "product_list_schedules"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "product_list_schedules"."updated_by" IS '수정자 — admin_accounts FK';

-- 점포 상품 설정
CREATE TABLE "store_product_settings" (
    "store_product_setting_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "store_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "product_option_id" INTEGER,
    "is_sold_out" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER NOT NULL,

    CONSTRAINT "store_product_settings_pkey" PRIMARY KEY ("store_product_setting_id")
);
CREATE UNIQUE INDEX "store_product_settings_store_product_option_key" ON "store_product_settings" ("store_id", "product_id", "product_option_id") NULLS NOT DISTINCT;
CREATE INDEX "store_product_settings_product_id_idx" ON "store_product_settings" ("product_id");
CREATE INDEX "store_product_settings_product_option_id_idx" ON "store_product_settings" ("product_option_id");
COMMENT ON TABLE "store_product_settings" IS '점포 상품 설정 — 점포가 상품 · 옵션마다 정하는 품절(PL-41). 행이 없으면 판매 중 · 품절 아님이다.';
COMMENT ON COLUMN "store_product_settings"."store_product_setting_id" IS '점포 상품 설정 ID';
COMMENT ON COLUMN "store_product_settings"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "store_product_settings"."product_id" IS '단위 상품 — products FK';
COMMENT ON COLUMN "store_product_settings"."product_option_id" IS '옵션 — product_options FK, 비면 상품 줄 · 채우면 그 상품의 옵션 줄(앱 검사). 옵션 상품 id(option_product_id)가 아니다';
COMMENT ON COLUMN "store_product_settings"."is_sold_out" IS '품절 여부 — 모든 부가서비스에 같이 적용';
COMMENT ON COLUMN "store_product_settings"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "store_product_settings"."updated_by" IS '수정자 — admin_accounts FK';

-- 부가서비스별 판매 상태
CREATE TABLE "store_product_service_settings" (
    "store_product_setting_id" INTEGER NOT NULL,
    "service_code" TEXT NOT NULL,
    "is_on_sale" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER NOT NULL,

    CONSTRAINT "store_product_service_settings_pkey" PRIMARY KEY ("store_product_setting_id", "service_code")
);
ALTER TABLE "store_product_service_settings" ADD CONSTRAINT "store_product_service_settings_service_code_format" CHECK ("service_code" ~ '^[A-Z][A-Z0-9_]{0,19}$');
COMMENT ON TABLE "store_product_service_settings" IS '부가서비스별 판매 상태 — 점포 상품 설정 한 줄의 부가서비스별 판매 상태(PL-41). 행이 없으면 판매다.';
COMMENT ON COLUMN "store_product_service_settings"."store_product_setting_id" IS '점포 상품 설정 — store_product_settings FK';
COMMENT ON COLUMN "store_product_service_settings"."service_code" IS '부가서비스 코드 — 공통코드 SERVICE';
COMMENT ON COLUMN "store_product_service_settings"."is_on_sale" IS '판매 여부 — false 면 판매 중지';
COMMENT ON COLUMN "store_product_service_settings"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "store_product_service_settings"."updated_by" IS '수정자 — admin_accounts FK';

-- 점포 분류 사용
CREATE TABLE "store_category_settings" (
    "store_id" INTEGER NOT NULL,
    "category_id" INTEGER NOT NULL,
    "is_used" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" INTEGER NOT NULL,

    CONSTRAINT "store_category_settings_pkey" PRIMARY KEY ("store_id", "category_id")
);
CREATE INDEX "store_category_settings_category_id_idx" ON "store_category_settings" ("category_id");
COMMENT ON TABLE "store_category_settings" IS '점포 분류 사용 — 점포가 분류마다 정하는 사용 여부(PL-41). 행이 없으면 사용이다.';
COMMENT ON COLUMN "store_category_settings"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "store_category_settings"."category_id" IS '분류 — categories FK';
COMMENT ON COLUMN "store_category_settings"."is_used" IS '사용 여부';
COMMENT ON COLUMN "store_category_settings"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "store_category_settings"."updated_by" IS '수정자 — admin_accounts FK';

-- 외래키 — 모두 RESTRICT. 함께 지울 행(연결 줄의 옵션 SET 등)은 앱이 먼저 지운다.
ALTER TABLE "products" ADD CONSTRAINT "products_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "products" ADD CONSTRAINT "products_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_image_files" ADD CONSTRAINT "product_image_files_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_image_files" ADD CONSTRAINT "product_image_files_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_badge_mappings" ADD CONSTRAINT "product_badge_mappings_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_badge_mappings" ADD CONSTRAINT "product_badge_mappings_product_badge_id_fkey" FOREIGN KEY ("product_badge_id") REFERENCES "product_badges" ("product_badge_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_badge_mappings" ADD CONSTRAINT "product_badge_mappings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_component_product_id_fkey" FOREIGN KEY ("component_product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_components" ADD CONSTRAINT "product_components_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_option_sets" ADD CONSTRAINT "product_option_sets_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_option_sets" ADD CONSTRAINT "product_option_sets_product_component_id_fkey" FOREIGN KEY ("product_component_id") REFERENCES "product_components" ("product_component_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_option_sets" ADD CONSTRAINT "product_option_sets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_option_sets" ADD CONSTRAINT "product_option_sets_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_product_option_set_id_fkey" FOREIGN KEY ("product_option_set_id") REFERENCES "product_option_sets" ("product_option_set_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_option_product_id_fkey" FOREIGN KEY ("option_product_id") REFERENCES "option_products" ("option_product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_store_mappings" ADD CONSTRAINT "product_store_mappings_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_store_mappings" ADD CONSTRAINT "product_store_mappings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_store_mappings" ADD CONSTRAINT "product_store_mappings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_items" ADD CONSTRAINT "product_list_items_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_items" ADD CONSTRAINT "product_list_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_items" ADD CONSTRAINT "product_list_items_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_lists" ADD CONSTRAINT "category_lists_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "categories" ADD CONSTRAINT "categories_category_list_id_fkey" FOREIGN KEY ("category_list_id") REFERENCES "category_lists" ("category_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_category_id_fkey" FOREIGN KEY ("parent_category_id") REFERENCES "categories" ("category_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "categories" ADD CONSTRAINT "categories_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "categories" ADD CONSTRAINT "categories_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_products" ADD CONSTRAINT "category_products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("category_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_products" ADD CONSTRAINT "category_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "category_products" ADD CONSTRAINT "category_products_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_reference_price_list_id_fkey" FOREIGN KEY ("reference_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_item_service_prices" ADD CONSTRAINT "price_list_item_service_prices_price_list_item_id_fkey" FOREIGN KEY ("price_list_item_id") REFERENCES "price_list_items" ("price_list_item_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_list_item_service_prices" ADD CONSTRAINT "price_list_item_service_prices_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "price_change_histories" ADD CONSTRAINT "price_change_histories_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_master_data_settings" ADD CONSTRAINT "store_master_data_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_master_data_settings" ADD CONSTRAINT "store_master_data_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_lists" ADD CONSTRAINT "store_product_lists_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_lists" ADD CONSTRAINT "store_product_lists_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_lists" ADD CONSTRAINT "store_product_lists_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_product_list_id_fkey" FOREIGN KEY ("product_list_id") REFERENCES "product_lists" ("product_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_general_price_list_id_fkey" FOREIGN KEY ("general_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_promotion_price_list_id_fkey" FOREIGN KEY ("promotion_price_list_id") REFERENCES "price_lists" ("price_list_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "product_list_schedules" ADD CONSTRAINT "product_list_schedules_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_settings" ADD CONSTRAINT "store_product_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_settings" ADD CONSTRAINT "store_product_settings_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products" ("product_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_settings" ADD CONSTRAINT "store_product_settings_product_option_id_fkey" FOREIGN KEY ("product_option_id") REFERENCES "product_options" ("product_option_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_settings" ADD CONSTRAINT "store_product_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_service_settings" ADD CONSTRAINT "store_product_service_settings_store_product_setting_id_fkey" FOREIGN KEY ("store_product_setting_id") REFERENCES "store_product_settings" ("store_product_setting_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_product_service_settings" ADD CONSTRAINT "store_product_service_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_category_settings" ADD CONSTRAINT "store_category_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_category_settings" ADD CONSTRAINT "store_category_settings_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("category_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_category_settings" ADD CONSTRAINT "store_category_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- 먼저 만든 두 표의 설명 — 「표가 생기면」이던 매핑 표가 이 마이그레이션으로 생겼다.
COMMENT ON COLUMN "option_products"."is_deleted" IS '삭제 여부 — 쓰는 단위 상품(product_options)이 있으면 삭제할 수 없다(앱 검사 — 단위 상품 API 와 함께 넣는다)';
COMMENT ON COLUMN "product_badges"."is_deleted" IS '삭제 여부 — 단 상품(product_badge_mappings)이 있으면 삭제할 수 없다(앱 검사 — 단위 상품 API 와 함께 넣는다)';
