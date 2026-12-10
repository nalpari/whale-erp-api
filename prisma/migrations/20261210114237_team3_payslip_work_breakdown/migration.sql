-- 파트타이머 급여명세서 일자별 근무 내역 payslip_work_days · payslip_work_weeks (WHALEERP-794 · 운영 정책 PAY-23 · 명세 S-DOVWAR).
--
-- 파트타이머 명세서의 기본급 · 연장근로수당 · 주휴수당은 날마다(기본분 · 연장분 각각) · 주마다(주휴) 원 단위 HALF_UP 한 값의 합이다(PAY-23).
-- 그 줄을 계산에 쓴 원 단위 값 그대로 저장해 관리자 웹 · 직원 앱 · 명세서 PDF 가 같은 표를 보인다. 초안 생성 · 「출퇴근으로 다시 계산」 ·
-- 가산 스위치 변경 때 지우고 새로 쓰고, 손수정 · 확정 · 발송 · 출퇴근 보정으로는 바뀌지 않는다. 정직원 · 세 금액 미계산(고용 형태 섞임 ·
-- 시급 없음) 명세서와 이 기능 전에 만든 명세서는 행이 없다(되채우지 않는다). 주 소계 · 주휴 시간(÷ 5) · 급여 소계 · 요일은 저장하지
-- 않고 api 가 응답 때 셈한다.
--
-- 3팀 논리 카탈로그(front docs/erd/README.md)에 아직 없어 물리 생성기(_model.py · schema.sql)를 거치지 않고 손으로 썼다(bulk_exports 와 같다).
-- 공용 DB 는 main 병합 뒤 `pnpm db:deploy` 하고 바로 컨테이너를 바꾼다 — 새 코드는 상세 조회에서 이 표를 읽어, 표보다 먼저 돌면 상세 ·
-- 작성 · 다시 계산이 500 이다.

CREATE TYPE "payslip_weekly_holiday_status" AS ENUM ('PAID', 'UNDER_15_HOURS', 'ABSENT', 'OUTSIDE_CONTRACT', 'PAID_IN_PREVIOUS_MONTH', 'COUNTED_IN_NEXT_MONTH');
-- GET /enums 한글의 유일한 출처. 「·」로 나누므로 한글 안에 「·」를 넣지 않는다(build-enum-labels.mjs)
COMMENT ON TYPE "payslip_weekly_holiday_status" IS '지급 · 소정 주 15시간 미만 · 소정근로일 결근 · 근로계약 기간 밖 날 포함 · 앞 달 명세서에서 지급 · 다음 달 명세서에서 셈';

CREATE TABLE "payslip_work_days" (
    "payslip_work_day_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "payslip_id" INTEGER NOT NULL,
    "work_date" DATE NOT NULL,
    "worked_minutes" INTEGER NOT NULL,
    "overtime_minutes" INTEGER NOT NULL,
    "hourly_wage" INTEGER NOT NULL,
    "base_amount" INTEGER NOT NULL,
    "overtime_amount" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "payslip_work_days_pkey" PRIMARY KEY ("payslip_work_day_id")
);

CREATE TABLE "payslip_work_weeks" (
    "payslip_work_week_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "payslip_id" INTEGER NOT NULL,
    "week_start_date" DATE NOT NULL,
    "worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "prior_month_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
    "prior_month_overtime_hourly_wage" INTEGER,
    "prior_month_overtime_amount" INTEGER NOT NULL DEFAULT 0,
    "weekly_holiday_status" "payslip_weekly_holiday_status" NOT NULL,
    "prior_month_worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "weekly_holiday_base_minutes" INTEGER NOT NULL DEFAULT 0,
    "weekly_holiday_hourly_wage" INTEGER,
    "weekly_holiday_amount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "payslip_work_weeks_pkey" PRIMARY KEY ("payslip_work_week_id")
);

ALTER TABLE "payslip_work_days" ADD CONSTRAINT "payslip_work_days_minutes_check" CHECK ("worked_minutes" >= 0 AND "overtime_minutes" BETWEEN 0 AND "worked_minutes");
ALTER TABLE "payslip_work_days" ADD CONSTRAINT "payslip_work_days_amounts_check" CHECK ("hourly_wage" >= 0 AND "base_amount" >= 0 AND "overtime_amount" >= 0);
ALTER TABLE "payslip_work_days" ADD CONSTRAINT "payslip_work_days_amount_sum_check" CHECK ("amount" = "base_amount" + "overtime_amount");

ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_monday_check" CHECK (EXTRACT(ISODOW FROM "week_start_date") = 1);
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_nonnegative_check" CHECK ("worked_minutes" >= 0 AND "prior_month_overtime_minutes" >= 0 AND ("prior_month_overtime_hourly_wage" IS NULL OR "prior_month_overtime_hourly_wage" >= 0) AND "prior_month_overtime_amount" >= 0 AND "prior_month_worked_minutes" >= 0 AND "weekly_holiday_base_minutes" >= 0 AND ("weekly_holiday_hourly_wage" IS NULL OR "weekly_holiday_hourly_wage" >= 0) AND "weekly_holiday_amount" >= 0);
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_holiday_base_check" CHECK ("weekly_holiday_base_minutes" <= 2400);
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_prior_overtime_wage_check" CHECK (("prior_month_overtime_minutes" = 0) = ("prior_month_overtime_hourly_wage" IS NULL));
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_prior_overtime_amount_check" CHECK ("prior_month_overtime_minutes" > 0 OR "prior_month_overtime_amount" = 0);
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_holiday_wage_check" CHECK (("weekly_holiday_status" = 'PAID') = ("weekly_holiday_hourly_wage" IS NOT NULL));
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_unpaid_zero_check" CHECK ("weekly_holiday_status" = 'PAID' OR ("weekly_holiday_amount" = 0 AND "weekly_holiday_base_minutes" = 0 AND "prior_month_worked_minutes" = 0));

CREATE UNIQUE INDEX "payslip_work_days_payslip_id_work_date_key" ON "payslip_work_days" ("payslip_id", "work_date");
CREATE UNIQUE INDEX "payslip_work_weeks_payslip_id_week_start_date_key" ON "payslip_work_weeks" ("payslip_id", "week_start_date");
ALTER TABLE "payslip_work_days" ADD CONSTRAINT "payslip_work_days_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips" ("payslip_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "payslip_work_weeks" ADD CONSTRAINT "payslip_work_weeks_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips" ("payslip_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

COMMENT ON TABLE "payslip_work_days" IS '명세서 일자별 근무 내역 — 파트타이머 명세서의 급여 기간 안 출근한 날(0분 포함). 금액은 계산에 쓴 원 단위 값 (WHALEERP-794, PAY-23)';
COMMENT ON COLUMN "payslip_work_days"."payslip_work_day_id" IS '일자별 근무 내역 ID';
COMMENT ON COLUMN "payslip_work_days"."payslip_id" IS '급여명세서';
COMMENT ON COLUMN "payslip_work_days"."work_date" IS '근무일 — 급여 기간 안의 날만';
COMMENT ON COLUMN "payslip_work_days"."worked_minutes" IS '근무 분 — 휴게 뺀. 퇴근 없는 출근은 0';
COMMENT ON COLUMN "payslip_work_days"."overtime_minutes" IS '연장 분 — 하루 연장 + 그날에 매긴 주 40시간 초과';
COMMENT ON COLUMN "payslip_work_days"."hourly_wage" IS '시급 — 그날 효력인 근로계약 시급(원)';
COMMENT ON COLUMN "payslip_work_days"."base_amount" IS '기본분 — HALF_UP((근무 분 − 연장 분) × 시급 ÷ 60), 계산에 쓴 원 단위 값';
COMMENT ON COLUMN "payslip_work_days"."overtime_amount" IS '연장분 — HALF_UP(연장 분 × 시급 × 배율 ÷ 60), 배율은 가산 적용 1.5 · 끔 1. 계산에 쓴 원 단위 값';
COMMENT ON COLUMN "payslip_work_days"."amount" IS '금액 — 기본분 + 연장분';
COMMENT ON TABLE "payslip_work_weeks" IS '명세서 주별 근무 내역 — 파트타이머 명세서의 급여 기간에 걸친 주(월~일)마다 한 줄. 금액은 계산에 쓴 원 단위 값 (WHALEERP-794, PAY-23)';
COMMENT ON COLUMN "payslip_work_weeks"."payslip_work_week_id" IS '주별 근무 내역 ID';
COMMENT ON COLUMN "payslip_work_weeks"."payslip_id" IS '급여명세서';
COMMENT ON COLUMN "payslip_work_weeks"."week_start_date" IS '주 시작일 — 그 주 월요일(급여 기간 앞일 수 있다)';
COMMENT ON COLUMN "payslip_work_weeks"."worked_minutes" IS '주간 근무 분 — 그 주 급여 기간 안 날의 근무 분 합. 앞 달 날 근무는 넣지 않는다';
COMMENT ON COLUMN "payslip_work_weeks"."prior_month_overtime_minutes" IS '앞 달 근무 연장 분 — 앞 달 날에 매긴 주 40시간 초과 연장. 이 달이 달 걸친 주 전체를 맡을 때만';
COMMENT ON COLUMN "payslip_work_weeks"."prior_month_overtime_hourly_wage" IS '앞 달 근무 연장 시급 — 그 연장이 매겨진 앞 달 날 가운데 가장 늦은 날의 시급. 연장 분이 0 이면 NULL';
COMMENT ON COLUMN "payslip_work_weeks"."prior_month_overtime_amount" IS '앞 달 근무 연장 가산 — 앞 달 날마다 HALF_UP(분 × 시급 × (배율 − 1) ÷ 60) 의 합, 연장근로수당에 든다. 가산 끔이면 0. 계산에 쓴 원 단위 값';
COMMENT ON COLUMN "payslip_work_weeks"."weekly_holiday_status" IS '주휴 지급 여부 — 지급 · 소정 주 15시간 미만 · 소정근로일 결근 · 근로계약 기간 밖 날 포함 · 앞 달 명세서에서 지급 · 다음 달 명세서에서 셈';
COMMENT ON COLUMN "payslip_work_weeks"."prior_month_worked_minutes" IS '주휴에 넣은 앞 달 근무 분 — 하루 연장 뺀, 40시간 상한 전. 지급이고 그 주에 앞 달 날이 들어갔을 때만';
COMMENT ON COLUMN "payslip_work_weeks"."weekly_holiday_base_minutes" IS '주휴 기준 분 — min(그 주 근무 − 하루 연장, 2400). 지급이 아니면 0';
COMMENT ON COLUMN "payslip_work_weeks"."weekly_holiday_hourly_wage" IS '주휴 시급 — 그 주(맡은 몫) 마지막 날 근로계약 시급. 지급이 아니면 NULL';
COMMENT ON COLUMN "payslip_work_weeks"."weekly_holiday_amount" IS '주휴 수당 — HALF_UP(주휴 기준 분 × 주휴 시급 ÷ 300). 지급이 아니면 0. 계산에 쓴 원 단위 값';
