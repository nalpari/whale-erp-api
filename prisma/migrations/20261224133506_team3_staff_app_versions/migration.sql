-- 직원 앱(안드로이드 · 아이폰) 버전 기준. 명세 F-WVSHAP, 2026-12-24 재영 확정.
-- 앱이 켜질 때 읽는다. 최소 버전보다 낮으면 앱이 막히고, 최신 버전보다 낮으면 안내만 뜬다.
-- 값은 배포 없이 이 표의 행을 고쳐 바꾼다(방법은 okf api/staff-app-versions.md).
-- 3팀 논리 카탈로그에 아직 없어 생성기 밖에서 손으로 썼다.

CREATE TYPE "staff_app_platform" AS ENUM ('ANDROID', 'IOS');
COMMENT ON TYPE "staff_app_platform" IS '안드로이드 · 아이폰';

CREATE TABLE "staff_app_versions" (
    "platform" "staff_app_platform" NOT NULL,
    "min_version" TEXT NOT NULL,
    "latest_version" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "staff_app_versions_pkey" PRIMARY KEY ("platform"),
    CONSTRAINT "staff_app_versions_min_version_format" CHECK ("min_version" ~ '^(0|[1-9][0-9]{0,3})(\.(0|[1-9][0-9]{0,3})){2}$'),
    CONSTRAINT "staff_app_versions_latest_version_format" CHECK ("latest_version" ~ '^(0|[1-9][0-9]{0,3})(\.(0|[1-9][0-9]{0,3})){2}$'),
    -- 최소가 최신보다 높으면 스토어에 없는 버전을 요구해 모든 직원이 막힌다. 글자가 아니라 숫자로 비교한다(1.10.0 > 1.9.0)
    CONSTRAINT "staff_app_versions_min_not_above_latest" CHECK (string_to_array("min_version", '.')::int[] <= string_to_array("latest_version", '.')::int[])
);
COMMENT ON TABLE "staff_app_versions" IS '직원 앱 버전 기준';
COMMENT ON COLUMN "staff_app_versions"."min_version" IS '최소 버전 — 이보다 낮은 앱은 업데이트할 때까지 막힌다';
COMMENT ON COLUMN "staff_app_versions"."latest_version" IS '최신 버전 — 이보다 낮은 앱은 안내만 본다';

INSERT INTO "staff_app_versions" ("platform", "min_version", "latest_version") VALUES
    ('ANDROID', '1.0.0', '1.0.0'),
    ('IOS', '1.0.0', '1.0.0');

DO $$
BEGIN
    IF (SELECT count(*) FROM "staff_app_versions") <> 2 THEN
        RAISE EXCEPTION 'staff_app_versions 는 2행이어야 한다';
    END IF;
END $$;
