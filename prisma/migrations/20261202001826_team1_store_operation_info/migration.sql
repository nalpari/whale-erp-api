-- 점포 운영정보 — 점포 소개 · 서브 이미지 · 영업시간 · 편의시설 (front 요청 2026-12-02, spec-store 제안 S-STRINF · S-MNRZOM)
--
-- 1팀 ERD 생성기(whale-erp-new-front docs/erd/team1/_build_physical.py)에 아직 없다 — 시설물 · 본사 점포처럼 이 저장소에
-- 먼저 쓰고 schema.prisma 를 손으로 맞춘다.
--
-- 1. stores.introduction — 점포 소개, 선택, 500자, 줄바꿈을 그대로 담는다.
-- 2. store_image_files 에 대표(MAIN) · 서브(SUB) 구분과 서브 순서를 더한다. 있던 행은 모두 대표다.
--    부분 고유 「지우지 않은 행 점포당 1개」를 「지우지 않은 대표 점포당 1개」로 바꾸고, 서브 순서는 지우지 않은 서브끼리
--    점포 안에서 겹치지 않게 한다. 서브 순서 고유는 EXCLUDE … DEFERRABLE 이다 — 순서 바꾸기가 한 UPDATE 로 값을 맞바꾸므로
--    행마다 보는 고유 인덱스는 중간 상태에서 걸린다(DEFERRABLE 은 문장 끝에 본다). 순서 CHECK(1~9)와 순서 고유가 함께
--    지우지 않은 서브를 9장으로 묶는다 — 앱은 409 문구를 주려고 먼저 센다. 상한을 바꾸면 이 CHECK 도 바꾼다.
-- 3. store_business_hours — 요일마다 한 행. 정기 휴무 요일도 시각을 둘 수 있다. 브레이크 타임은 평일 · 주말 묶음으로 받아
--    그 요일 행마다 같은 값을 넣는다. 자정을 넘기는 영업은 아직 정하지 않아 막는다(끝 > 시작).
-- 4. store_amenities — 점포마다 고른 편의시설. 고칠 때 지우고 다시 넣는다(post_audiences 방식) — is_deleted 가 없다.
--    바뀐 것은 점포 변경 이력이 남긴다.

-- ── 1. 점포 소개 ─────────────────────────────────────────────────────────────
ALTER TABLE "stores" ADD COLUMN "introduction" TEXT;
ALTER TABLE "stores" ADD CONSTRAINT "stores_introduction_length" CHECK (char_length("introduction") <= 500);
COMMENT ON COLUMN "stores"."introduction" IS '점포 소개 — 선택, 500자, 줄바꿈 보존';

-- ── 2. 대표 · 서브 이미지 ─────────────────────────────────────────────────────
CREATE TYPE "store_image_kind" AS ENUM ('MAIN', 'SUB');
COMMENT ON TYPE "store_image_kind" IS '대표 · 서브';

ALTER TABLE "store_image_files"
  ADD COLUMN "image_kind" "store_image_kind" NOT NULL DEFAULT 'MAIN',
  ADD COLUMN "display_order" INTEGER;
-- IS NOT NULL 을 따로 쓴다 — BETWEEN 은 NULL 이면 NULL 이고, CHECK 는 NULL 을 통과로 본다.
ALTER TABLE "store_image_files" ADD CONSTRAINT "store_image_files_display_order_range" CHECK (
  ("image_kind" = 'MAIN' AND "display_order" IS NULL)
  OR ("image_kind" = 'SUB' AND "display_order" IS NOT NULL AND "display_order" BETWEEN 1 AND 9)
);

DROP INDEX "store_image_files_store_id_key";
CREATE UNIQUE INDEX "store_image_files_store_id_main_key" ON "store_image_files" ("store_id")
  WHERE "image_kind" = 'MAIN' AND "is_deleted" = false;  -- 삭제되지 않은 대표 이미지는 점포당 하나
ALTER TABLE "store_image_files" ADD CONSTRAINT "store_image_files_store_id_display_order_excl"
  EXCLUDE USING btree ("store_id" WITH =, "display_order" WITH =)
  WHERE ("image_kind" = 'SUB' AND "is_deleted" = false)
  DEFERRABLE INITIALLY IMMEDIATE;  -- 삭제되지 않은 서브 이미지의 순서는 점포 안에서 하나

COMMENT ON TABLE "store_image_files" IS '점포 이미지 파일 — 대표 1장 · 서브 9장까지';
COMMENT ON COLUMN "store_image_files"."store_id" IS '점포 — stores FK, 삭제되지 않은 대표는 점포당 1개';
COMMENT ON COLUMN "store_image_files"."image_kind" IS '이미지 구분 — MAIN 대표 · SUB 서브, 기본 MAIN';
COMMENT ON COLUMN "store_image_files"."display_order" IS '서브 순서 — SUB 만 1~9, 지우지 않은 서브끼리 점포 안에서 고유. MAIN 은 NULL';

-- ── 3. 영업시간 ──────────────────────────────────────────────────────────────
CREATE TABLE "store_business_hours" (
    "store_id" INTEGER NOT NULL,
    "day_of_week" "weekday" NOT NULL,
    "is_regular_holiday" BOOLEAN NOT NULL DEFAULT false,
    "open_time" TIME(6),
    "close_time" TIME(6),
    "break_start_time" TIME(6),
    "break_end_time" TIME(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "created_by" INTEGER,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_by" INTEGER,

    CONSTRAINT "store_business_hours_pkey" PRIMARY KEY ("store_id", "day_of_week")
);
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_open_close_pair" CHECK (
  ("open_time" IS NULL) = ("close_time" IS NULL) AND ("open_time" IS NULL OR "close_time" > "open_time")
);
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_break_pair" CHECK (
  ("break_start_time" IS NULL) = ("break_end_time" IS NULL)
  AND ("break_start_time" IS NULL OR "break_end_time" > "break_start_time")
);
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_business_hours" ADD CONSTRAINT "store_business_hours_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

COMMENT ON TABLE "store_business_hours" IS '점포 영업시간 — 요일마다 한 행';
COMMENT ON COLUMN "store_business_hours"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "store_business_hours"."day_of_week" IS '요일 — MON~SUN';
COMMENT ON COLUMN "store_business_hours"."is_regular_holiday" IS '정기 휴무 여부 — 휴무 요일도 시각을 둘 수 있다';
COMMENT ON COLUMN "store_business_hours"."open_time" IS '영업 시작 — 10분 단위, 끝과 함께';
COMMENT ON COLUMN "store_business_hours"."close_time" IS '영업 끝 — 시작보다 뒤, 같은 날 안(자정을 넘기는 영업은 아직 받지 않는다)';
COMMENT ON COLUMN "store_business_hours"."break_start_time" IS '브레이크 타임 시작 — 평일(월~금) · 주말(토 · 일) 묶음 값을 요일마다 넣는다';
COMMENT ON COLUMN "store_business_hours"."break_end_time" IS '브레이크 타임 끝';
COMMENT ON COLUMN "store_business_hours"."created_at" IS '등록 일시';
COMMENT ON COLUMN "store_business_hours"."created_by" IS '등록자 — admin_accounts FK';
COMMENT ON COLUMN "store_business_hours"."updated_at" IS '최근 수정 일시';
COMMENT ON COLUMN "store_business_hours"."updated_by" IS '수정자 — admin_accounts FK';

-- ── 4. 편의시설 ──────────────────────────────────────────────────────────────
CREATE TYPE "store_amenity" AS ENUM (
  'PARKING', 'VALET_PARKING', 'WIFI', 'RESTROOM', 'SEPARATE_RESTROOMS', 'POWER_OUTLET',
  'GROUP_SEATING', 'OUTDOOR_SEATING', 'HIGH_CHAIR', 'PET_FRIENDLY', 'NO_KIDS_ZONE',
  'WHEELCHAIR_ACCESSIBLE', 'DELIVERY', 'DRIVE_THROUGH', 'RESERVATION', 'CORKAGE', 'PRIVATE_ROOM_RENTAL'
);
COMMENT ON TYPE "store_amenity" IS '주차 · 발렛파킹 · 무선 인터넷 · 화장실 · 남녀 화장실 구분 · 콘센트 · 단체석 · 야외 좌석 · 유아의자 · 반려동물 동반 · 노키즈존 · 휠체어 이용 · 배달 · 드라이브스루 · 예약 · 콜키지 · 대관';

CREATE TABLE "store_amenities" (
    "store_id" INTEGER NOT NULL,
    "amenity" "store_amenity" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "created_by" INTEGER,

    CONSTRAINT "store_amenities_pkey" PRIMARY KEY ("store_id", "amenity")
);
ALTER TABLE "store_amenities" ADD CONSTRAINT "store_amenities_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "store_amenities" ADD CONSTRAINT "store_amenities_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

COMMENT ON TABLE "store_amenities" IS '점포 편의시설 — 고칠 때 지우고 다시 넣는다(변경은 점포 변경 이력)';
COMMENT ON COLUMN "store_amenities"."store_id" IS '점포 — stores FK';
COMMENT ON COLUMN "store_amenities"."amenity" IS '편의시설 — store_amenity';
COMMENT ON COLUMN "store_amenities"."created_at" IS '등록 일시';
COMMENT ON COLUMN "store_amenities"."created_by" IS '등록자 — admin_accounts FK';
