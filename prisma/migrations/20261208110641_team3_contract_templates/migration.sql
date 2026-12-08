-- 근로계약서 작성 템플릿 contract_templates · contract_template_work_days (WHALEERP-816).
--
-- 관리자 웹 근로계약서 작성 화면이 근로 조건(근무지 · 근무 장소 · 고용 형태 · 직무 · 근무 요일과 시간 · 주휴일 · 시급 · 비과세 수당 ·
-- 월 고정 연장근로 · 기본시간 중 야간근로 · 지급 월 · 지급일 · 지급 방식 · 수습 · 연차 · 퇴직금 조항 문구 · 4대보험)을 이름 붙여 저장하고
-- 다시 불러온다(2026-12-08 김민식). 당사자 정보(이름 · 번호 · 생년월일 · 성별 · 외국인 여부) · 계약 기간 · 월 기본시간(근무로 다시 계산) ·
-- 계약 방식은 담지 않는다. 탭 BP 단위로 두고 이름은 BP 안에서 겹치지 않는다. 계약 조항 문구 템플릿(contract-template.ts, WHALEERP-131)과는
-- 다른 것이다.
--
-- 저장할 때는 형식 · 범위만 보고(임시저장과 같다), 최저임금 · 주휴일 · 수습 조건은 그 값으로 근로계약을 저장할 때 본다. 그래서 칸은 모두
-- 비울 수 있다. 다른 표가 가리키지 않는 표라 지우면 행을 지운다(is_deleted 없음).
--
-- 3팀 논리 카탈로그(front docs/erd/README.md)에 아직 없어 물리 생성기(_model.py · schema.sql)를 거치지 않고 손으로 썼다.

CREATE TABLE "contract_templates" (
    "contract_template_id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL,
    "bp_code_id" INTEGER NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "store_id" INTEGER,
    "work_location" TEXT,
    "employment_type" "employment_type",
    "job_title" TEXT,
    "weekly_holiday" "weekday",
    "wage_amount" INTEGER,
    "meal_allowance_amount" INTEGER,
    "car_allowance_amount" INTEGER,
    "childcare_allowance_amount" INTEGER,
    "monthly_overtime_hours" DECIMAL(5,1),
    "base_night_hours" DECIMAL(5,1),
    "pay_month" "pay_month",
    "pay_day" INTEGER,
    "pay_method" "pay_method",
    "probation_months" INTEGER,
    "probation_wage_reduction_rate" INTEGER,
    "annual_leave_terms" TEXT,
    "severance_pay_terms" TEXT,
    "is_health_pension_insured" BOOLEAN,
    "is_employment_injury_insured" BOOLEAN,
    "created_by" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modified_by" INTEGER NOT NULL,
    "modified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_templates_pkey" PRIMARY KEY ("contract_template_id")
);

CREATE TABLE "contract_template_work_days" (
    "contract_template_id" INTEGER NOT NULL,
    "weekday" "weekday" NOT NULL,
    "start_time" TIME(6) NOT NULL,
    "end_time" TIME(6) NOT NULL,
    "break_start_time" TIME(6),
    "break_end_time" TIME(6),

    CONSTRAINT "contract_template_work_days_pkey" PRIMARY KEY ("contract_template_id", "weekday")
);

-- 근로계약(contracts · contract_work_days)과 같은 범위 검사 — 넣은 값만 본다
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_wage_amount_positive" CHECK ("wage_amount" > 0);
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_allowances_nonnegative" CHECK ("meal_allowance_amount" >= 0 AND "car_allowance_amount" >= 0 AND "childcare_allowance_amount" >= 0);
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_hours_nonnegative" CHECK ("monthly_overtime_hours" >= 0 AND "base_night_hours" >= 0);
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_pay_day_range" CHECK ("pay_day" BETWEEN 1 AND 31);
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_probation_months_range" CHECK ("probation_months" BETWEEN 1 AND 3);
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_probation_wage_reduction_rate_range" CHECK ("probation_wage_reduction_rate" BETWEEN 0 AND 10);
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_probation_pair" CHECK (("probation_months" IS NULL) = ("probation_wage_reduction_rate" IS NULL));
ALTER TABLE "contract_template_work_days" ADD CONSTRAINT "contract_template_work_days_end_after_start" CHECK ("end_time" > "start_time");
ALTER TABLE "contract_template_work_days" ADD CONSTRAINT "contract_template_work_days_break_pair" CHECK (("break_start_time" IS NULL) = ("break_end_time" IS NULL));
ALTER TABLE "contract_template_work_days" ADD CONSTRAINT "contract_template_work_days_break_within_work" CHECK ("break_start_time" IS NULL OR ("break_start_time" >= "start_time" AND "break_end_time" > "break_start_time" AND "break_end_time" <= "end_time"));
ALTER TABLE "contract_template_work_days" ADD CONSTRAINT "contract_template_work_days_half_hour_unit" CHECK (EXTRACT(EPOCH FROM "start_time")::integer % 1800 = 0 AND EXTRACT(EPOCH FROM "end_time")::integer % 1800 = 0 AND ("break_start_time" IS NULL OR (EXTRACT(EPOCH FROM "break_start_time")::integer % 1800 = 0 AND EXTRACT(EPOCH FROM "break_end_time")::integer % 1800 = 0)));

ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_bp_code_id_fkey" FOREIGN KEY ("bp_code_id") REFERENCES "bp_codes" ("bp_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores" ("store_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_modified_by_fkey" FOREIGN KEY ("modified_by") REFERENCES "admin_accounts" ("admin_account_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
-- 템플릿을 지우면 요일도 지운다 — 템플릿의 일부라 따로 남길 까닭이 없다
ALTER TABLE "contract_template_work_days" ADD CONSTRAINT "contract_template_work_days_contract_template_id_fkey" FOREIGN KEY ("contract_template_id") REFERENCES "contract_templates" ("contract_template_id") ON DELETE CASCADE ON UPDATE NO ACTION;

CREATE UNIQUE INDEX "contract_templates_bp_code_id_name_key" ON "contract_templates" ("bp_code_id", "name");
CREATE INDEX "contract_templates_store_id_idx" ON "contract_templates" ("store_id");

COMMENT ON TABLE "contract_templates" IS '근로계약서 작성 템플릿 — 작성 화면이 저장 · 불러오는 근로 조건 (WHALEERP-816)';
COMMENT ON COLUMN "contract_templates"."contract_template_id" IS '템플릿 ID';
COMMENT ON COLUMN "contract_templates"."bp_code_id" IS 'BP — bp_codes FK. 탭 BP 단위로 둔다';
COMMENT ON COLUMN "contract_templates"."name" IS '템플릿 이름 — 50자, BP 안에서 고유';
COMMENT ON COLUMN "contract_templates"."store_id" IS '근무지 — stores FK. 비우면 근무지 없이 불러온다. 관리 범위 안 근무지의 템플릿만 보인다';
COMMENT ON COLUMN "contract_templates"."work_location" IS '근무 장소 — 계약서 근무 장소 조항';
COMMENT ON COLUMN "contract_templates"."employment_type" IS '고용 형태 — 정직원·파트타이머';
COMMENT ON COLUMN "contract_templates"."job_title" IS '직무';
COMMENT ON COLUMN "contract_templates"."weekly_holiday" IS '주휴일';
COMMENT ON COLUMN "contract_templates"."wage_amount" IS '시급 — 원';
COMMENT ON COLUMN "contract_templates"."meal_allowance_amount" IS '식대 — 원';
COMMENT ON COLUMN "contract_templates"."car_allowance_amount" IS '자가운전보조금 — 원';
COMMENT ON COLUMN "contract_templates"."childcare_allowance_amount" IS '육아수당 — 원';
COMMENT ON COLUMN "contract_templates"."monthly_overtime_hours" IS '월 고정 연장근로 — 시간, 30분 단위';
COMMENT ON COLUMN "contract_templates"."base_night_hours" IS '기본시간 중 야간근로 — 시간, 30분 단위';
COMMENT ON COLUMN "contract_templates"."pay_month" IS '임금지급 월 — 당월·익월';
COMMENT ON COLUMN "contract_templates"."pay_day" IS '임금지급일 — 1~31, 31은 말일';
COMMENT ON COLUMN "contract_templates"."pay_method" IS '급여 지급 방식 — 계좌·현금';
COMMENT ON COLUMN "contract_templates"."probation_months" IS '수습 기간 — 개월, 1~3. 비우면 수습 없음';
COMMENT ON COLUMN "contract_templates"."probation_wage_reduction_rate" IS '수습 임금 감액률 — %, 0~10. 수습 기간과 함께 둔다';
COMMENT ON COLUMN "contract_templates"."annual_leave_terms" IS '연차휴가 조항';
COMMENT ON COLUMN "contract_templates"."severance_pay_terms" IS '퇴직금 조항';
COMMENT ON COLUMN "contract_templates"."is_health_pension_insured" IS '건강보험·국민연금 가입';
COMMENT ON COLUMN "contract_templates"."is_employment_injury_insured" IS '고용보험·산재보험 가입';
COMMENT ON COLUMN "contract_templates"."created_by" IS '등록 관리자 — admin_accounts FK';
COMMENT ON COLUMN "contract_templates"."created_at" IS '등록 일시';
COMMENT ON COLUMN "contract_templates"."modified_by" IS '최종수정 관리자 — admin_accounts FK. 등록하면 등록 관리자';
COMMENT ON COLUMN "contract_templates"."modified_at" IS '최종수정 일시 — 등록하면 등록 일시';

COMMENT ON TABLE "contract_template_work_days" IS '근로계약서 작성 템플릿 근무 요일 (WHALEERP-816)';
COMMENT ON COLUMN "contract_template_work_days"."contract_template_id" IS '템플릿 — contract_templates FK, 템플릿을 지우면 함께 지운다';
COMMENT ON COLUMN "contract_template_work_days"."weekday" IS '요일 — 근무하는 요일만 행으로 둔다';
COMMENT ON COLUMN "contract_template_work_days"."start_time" IS '시업 시각 — 30분 단위';
COMMENT ON COLUMN "contract_template_work_days"."end_time" IS '종업 시각 — 시업보다 뒤, 같은 날 안';
COMMENT ON COLUMN "contract_template_work_days"."break_start_time" IS '휴게 시작 — 휴게가 없으면 비움';
COMMENT ON COLUMN "contract_template_work_days"."break_end_time" IS '휴게 종료';
