"""3팀 물리 모델의 결정 — 논리 카탈로그(front docs/erd/README.md)를 물리로 옮길 때 바꾸는 것.

논리 카탈로그는 front 소유라 여기서 고치지 않는다. 네이밍 규칙과 어긋나는 이름, 한 줄에 두 컬럼을
적은 행, 논리 ERD 이후 정해진 결정은 아래 표로 물리에서만 바꾸고, 바꾼 내역은 정의서에 그대로 남는다.
"""

# ─── 논리 → 물리 이름 ──────────────────────────────────────────────────────
# (테이블, 논리 컬럼) → 물리 컬럼. 이유는 RENAME_WHY 의 분류로 정의서에 나온다.
RENAME = {
    # 기본키 {참조 단수}_id (네이밍 규칙 2026-10-02)
    ("identity_verifications", "verification_id"): "identity_verification_id",
    ("auth_sessions", "session_id"): "auth_session_id",
    ("auth_sessions", "device_info"): "device_identifier",
    ("account_change_histories", "change_id"): "account_change_history_id",
    ("login_histories", "login_id"): "login_history_id",
    ("password_reset_pins", "pin_id"): "password_reset_pin_id",
    ("email_change_pins", "pin_id"): "email_change_pin_id",
    ("location_access_logs", "access_log_id"): "location_access_log_id",
    ("link_holds", "hold_id"): "link_hold_id",
    ("contract_status_histories", "history_id"): "contract_status_history_id",
    ("work_schedules", "schedule_id"): "work_schedule_id",
    ("work_schedule_histories", "history_id"): "work_schedule_history_id",
    ("work_schedule_histories", "schedule_id"): "work_schedule_id",
    ("location_consents", "consent_id"): "location_consent_id",
    ("location_consent_histories", "history_id"): "location_consent_history_id",
    ("location_consent_histories", "consent_id"): "location_consent_id",
    ("attendance_corrections", "correction_id"): "attendance_correction_id",
    ("todo_status_histories", "history_id"): "todo_status_history_id",
    ("payslip_items", "item_id"): "payslip_item_id",
    ("payslip_review_reasons", "reason_id"): "payslip_review_reason_id",
    ("payslip_dispatches", "dispatch_id"): "payslip_dispatch_id",
    ("payslip_logs", "log_id"): "payslip_log_id",
    ("notification_recipients", "recipient_id"): "notification_recipient_id",
    ("notification_deliveries", "delivery_id"): "notification_delivery_id",
    ("notification_deliveries", "recipient_id"): "notification_recipient_id",
    ("post_attachments", "attachment_id"): "post_attachment_id",
    ("inquiry_replies", "reply_id"): "inquiry_reply_id",
    # 참·거짓은 is_ · has_
    ("login_histories", "succeeded"): "is_succeeded",
    ("todos", "urgent"): "is_urgent",
    ("todo_assignees", "completed"): "is_completed",
    ("todo_status_histories", "urgent_changed"): "is_urgent_changed",
    ("payslip_items", "entered"): "is_entered",
    ("notifications", "urgent"): "is_urgent",
    ("notification_preferences", "enabled"): "is_enabled",
    ("posts", "pinned"): "is_pinned",
    ("payslips", "overtime_premium"): "is_premium_applied",
    # 시각은 _at
    ("accounts", "locked_until"): "lock_expires_at",
    # 금액은 _amount
    ("payslips", "gross_pay"): "gross_pay_amount",
    ("payslips", "total_deduction"): "total_deduction_amount",
    ("payslips", "net_pay"): "net_pay_amount",
    # 약어 금지
    ("accounts", "ci"): "connecting_information",
    ("staff_tax_profiles", "account_no_encrypted"): "payroll_account_number_encrypted",
    # 대응표의 영문 식별자
    ("contracts", "contract_type"): "employment_type",
    ("payslips", "contract_type"): "employment_type",
    ("invitations", "type"): "invitation_type",
    ("invitations", "token"): "invitation_token",
    ("location_consents", "terms_version"): "consent_version",
    ("todos", "assign_group_id"): "assignment_group_id",
    ("todos", "assign_mode"): "assignee_type",
    ("todos", "perform_mode"): "execution_mode",
    ("todos", "performed_by"): "performer_staff_member_id",
    ("attendance_records", "clock_in_id"): "check_in_attendance_record_id",
    ("payslip_items", "category"): "item_category",
    ("payslip_review_reasons", "reason"): "review_reason",
    ("notifications", "audience"): "notification_target",
    ("notification_template_histories", "template_history_id"): "notification_template_history_id",
    ("notification_deliveries", "batch_id"): "delivery_batch_id",
    ("posts", "faq_category"): "faq_category_code",
    ("inquiries", "category"): "inquiry_category_code",
    ("leads", "industry"): "industry_code",
    ("leads", "plan_period"): "plan_period_code",
    ("staff_tax_profiles", "bank_code"): "bank_code",
    ("work_schedules", "work_type"): "근무 유형을 쓰지 않는다 (2026-10-08 재영). 칸과 enum work_type 을 지운다",
    ("contract_parties", "address"): "address",
}

RENAME_WHY = [
    ("기본키 {참조 단수}_id", lambda t, a, b: b.endswith("_id") and a.endswith("_id")),
    ("참·거짓 is_·has_", lambda t, a, b: b.startswith(("is_", "has_"))),
    ("시각 _at", lambda t, a, b: b.endswith("_at")),
    ("금액 _amount", lambda t, a, b: b.endswith("_amount")),
    ("약어 금지", lambda t, a, b: a in ("ci", "account_no_encrypted", "device_info")),
]

# 한 줄에 두 컬럼을 적은 논리 행 → 물리 컬럼들 (이름, 속성명)
SPLIT = {
    ("contracts", "start_date·end_date"): [("start_date", "계약 시작일"), ("end_date", "계약 종료일")],
    ("contract_parties", "admin_name·admin_phone"): [("entered_name", "관리자 입력 이름"),
                                                     ("entered_phone", "관리자 입력 휴대전화번호")],
    ("contract_parties", "verified_name·birth_date"): [("verified_name", "본인인증 실명"),
                                                       ("verified_birth_date", "본인인증 생년월일")],
    ("payslips", "period_start·period_end"): [("period_start_date", "급여 기간 시작일"),
                                              ("period_end_date", "급여 기간 종료일")],
    ("payslips", "attendance_from·to"): [("attendance_start_date", "출퇴근 참조 시작일"),
                                         ("attendance_end_date", "출퇴근 참조 종료일")],
    ("posts", "publish_from·to"): [("publish_start_date", "게시 시작일"), ("publish_end_date", "게시 종료일")],
}
# SPLIT 뒤 물리 이름을 다시 정한 것
RENAME.update({("contract_parties", "admin_birth_date"): "entered_birth_date"})

# 논리 타입을 물리에서 바꾼 것 (테이블, 물리 컬럼) → (논리 타입, 이유)
LTYPE = {
    ("staff_tax_profiles", "bank_code"): ("code", "공통코드 BANK — 은행 목록은 운영 중 바뀐다"),
    ("notifications", "related_type"): ("text", "관련 업무 종류가 열려 있다(… 등). 외래키 없는 다형 참조"),
    ("posts", "faq_category_code"): ("code", "목록 선택 — 공통코드"),
    ("post_audiences", "service_code"): ("code", "1팀 공통코드 SERVICE — 부가서비스만 거를 기준은 1팀에 묻는 중 (2026-10-07 재영)"),
    ("inquiries", "inquiry_category_code"): ("code", "목록 선택 — 공통코드"),
    ("leads", "industry_code"): ("code", "목록 선택 — 공통코드, 기타는 industry_detail"),
    ("leads", "plan_period_code"): ("code", "목록 선택 — 공통코드"),
    ("work_schedule_histories", "changed_by"): ("id", "관리자 외래키 {역할}_by"),
    ("payslip_logs", "changed_by"): ("id", "관리자 외래키 {역할}_by, 시스템 처리면 NULL"),
    ("todo_status_histories", "changed_by"): ("id", "관리자 외래키 {역할}_by, 직원이 바꾸면 NULL"),
}

# 논리 비고를 물리에서 바꾼 것 (테이블, 논리 컬럼) → 물리 비고. 논리 ERD(프론트 docs/erd) 는 기획 세션 몫이라 그대로 둔다
NOTE = {
    ("contracts", "wage_amount"): "시급 — 고용 형태와 상관없이 시급만 둔다. 월급은 근로시간으로 셈한다 (2026-10-12)",
    ("post_attachments", "storage_key"): "공개 주소 아님 — 저장소 키(posts/{post_id}/…) (WHALEERP-272)",
    ("post_attachments", "sort_order"): "자리 1~5 — 지우지 않은 첨부끼리 겹치지 않아 공지당 5개. 보이는 순서는 올린 순서 (WHALEERP-272)",
    ("post_attachments", "file_type"): "JPG·PNG·PDF, 파일 내용으로 확인 (WHALEERP-272, 운영 정책 CNT-18 v144)",
    ("inquiries", "processing_started_by"): "처리중으로 바꾼 관리자 (2026-10-13, Plane #274). 처리중을 거치지 않고 답변하면 NULL",
    ("inquiries", "processing_started_at"): "처리중으로 바꾼 시각 (2026-10-13, Plane #274). 처리중을 거치지 않고 답변하면 NULL",
    ("leads", "processing_started_by"): "처리중으로 바꾼 관리자 (2026-10-13, Plane #274). 처리중을 거치지 않고 답변하면 NULL",
    ("leads", "processing_started_at"): "처리중으로 바꾼 시각 (2026-10-13, Plane #274). 처리중을 거치지 않고 답변하면 NULL",
    ("leads", "replied_by"): "답변을 저장한 관리자 (2026-10-12 재영, Plane #274)",
    ("leads", "replied_at"): "답변을 저장한 시각 (2026-10-12 재영, Plane #274)",
    ("leads", "reply_mail_result"): "마지막 답변 메일의 결과 — 보낸 적 없거나 결과를 아직 모르면(보내는 중) NULL (WHALEERP-597, 2026-10-19 재영)",
    ("leads", "reply_mail_attempted_at"): "마지막으로 답변 메일을 보내려 한 시각 — 다시 보내기 1분 간격의 기준 (WHALEERP-597, 2026-10-19 재영)",
    ("leads", "updated_at"): "동시 저장 충돌 판정 (2026-10-12 재영, Plane #274)",
    ("location_consent_histories", "action"): "동의 · 철회 · 잠시 멈춤 · 다시 켜기 — 할 때마다 한 줄. 확인자료(location_access_logs)의 수집 · 이용 · 제공과 따로 둔다 (운영 정책 ATT-26, 2026-10-23 재영)",
    ("location_consent_histories", "occurred_at"): "(location_consent_id, occurred_at) 인덱스. 약관이 바뀌어 다시 동의하면 앞 동의에 철회, 새 동의에 동의 한 줄씩",
    ("accounts", "birth_date"): "본인인증 값, 직원은 수정 불가 · 관리자 정정만 된다 (WHALEERP-602)",
    ("account_change_histories", "field"): "휴대전화번호·이메일·주소·비밀번호·생년월일",
    ("account_change_histories", "channel"): "본인·핀 재설정·관리자 초기화·관리자 정정",
    ("account_change_histories", "requested_by"): "관리자 초기화 · 관리자 정정일 때",
    ("notification_preferences", "enabled"): "기본 켬 — 네 묶음 모두 직원이 끈다. 꺼도 알림함에는 남는다 (NOTI-8, 2026-10-20 재영)",
    # 화면 말로 바꾼 enum 한글 — 논리 카탈로그는 옛 이름이다 (20261109165622_team3_contract_status_labels · 20261203093241_team3_contract_document_labels)
    ("contracts", "status"): "작성 중·서명 요청 전·직원 서명 대기·직원 수정 요청·서명 완료·서명 거절·계약 기간 만료·계약 종료",
    ("contract_documents", "kind"): "서명 요청본·서명 완료본·종이 계약 근로계약서·임금계약서·서명 이미지 — 서명 이미지는 날인 때 그린 필기 서명 PNG, 계약서와 같은 저장소·보존 기간 (WHALEERP-145)",
}

# 물리에서 뺀 논리 컬럼 → 이유
DROP = {
    ("inquiries", "scope_id"): "대상이 BP 또는 점포인 다형 참조라 외래키를 걸 수 없다 → bp_code_id · store_id 두 칸으로 나눔",
    ("notification_deliveries", "scheduled_at"): "근무시간 외 보류 규칙이 없어졌다 (NOTI-1, 2026-09-28). 보류 큐를 만들지 않는다",
    ("accounts", "address"): "주소를 기본·상세로 나눠 둔다 (ME-2, 2026-09-17 개발 판단 요청) → zip_code · address · address_detail",
    ("contract_parties", "address"): "accounts 와 같이 기본·상세로 나눈다 → zip_code · address · address_detail",
}

# 물리에서 더한 컬럼: 테이블 → [(이 컬럼 뒤에 · None 이면 끝 · "^" 면 맨 앞, 키, 속성명, 논리 타입, 컬럼, 비고)]
ADD = {
    "invitations": [("invitation_token", "", "초대 코드 해시", "hash", "invitation_code_hash", "초대 코드(8자리)의 HMAC-SHA256(JWT_SECRET) — 가입 초대·재초대만, 휴대전화번호와 함께 찾는다 (JOIN-7, 2026-10-19)")],
    "auth_sessions": [("device_identifier", "", "갱신 토큰 해시", "hash", "refresh_token_hash", "sha256. 한 기기 한 행 — 여러 기기 30일 유지"),
                      ("issued_at", "", "마지막 사용 시각", "datetime", "last_used_at", "만료는 마지막 사용 + 30일"),
                      # 직원 앱 로그인의 자동 로그인 체크 (2026-10-20 노영주). 이 칸 전의 접속은 모두 켠 것(30일)이다
                      ("expires_at", "", "자동 로그인", "bool", "is_remembered", "켜면 마지막 사용 후 30일, 끄면 7일 (2026-10-20)")],
    "accounts": [("phone", "", "성별", "enum", "gender", "남 · 여 — 가입 때 직원이 넣은 값, 계약서 값과 본인 대조 (WHALEERP-601, 2026-10-20)"),
                 ("gender", "", "외국인 여부", "bool", "is_foreigner", "체크하지 않으면 내국인 — 가입 때 직원이 넣은 값, 계약서 값과 본인 대조 (WHALEERP-601, 2026-10-20)"),
                 ("connecting_information", "", "우편번호", "text", "zip_code", "외부 주소 검색 API 값 (ME-2)"),
                 ("zip_code", "", "기본주소", "text", "address", "도로명 주소, 검색 API 값"),
                 ("address", "", "상세주소", "text", "address_detail", "직접 입력"),
                 # 본사 제공 동의는 계정에 하나다 — 한 직원이 점포마다 다르게 고르지 않는다 (2026-10-20 노영주). 처음에는
                 # 직원 레코드에 두었다 (#137, 2026-10-12 재영)
                 ("address_detail", "", "본사 제공 동의", "bool", "is_hq_sharing_consented", "가맹 점포 직원을 BP 마스터 · BP 관리자에게 보일지 정한다. 계정에 하나 — 소속 가맹 점포 모두에 같이 적용 (2026-10-20). 철회하면 false"),
                 ("is_hq_sharing_consented", "", "본사 제공 동의 문구 버전", "text", "hq_sharing_consent_version", "동의한 문구의 버전"),
                 ("hq_sharing_consent_version", "", "본사 제공 동의 일시", "datetime", "hq_sharing_agreed_at", "다시 동의하면 그 시각으로 바뀐다"),
                 ("hq_sharing_agreed_at", "", "본사 제공 동의 철회 일시", "datetime", "hq_sharing_withdrawn_at", "철회하지 않았으면 NULL"),
                 (None, "", "가입 일시", "datetime", "created_at", ""),
                 (None, "", "최근 수정 일시", "datetime", "updated_at", "")],
    "staff_members": [# 재입사하면 새 레코드에 같은 사람의 직전 재직 레코드를 잇는다 (WHALEERP-615, 2026-10-22 김민식)
                      ("retired_date", "FK", "이전 재직 레코드", "id", "previous_staff_member_id", "재입사 레코드만 — 같은 점포에서 퇴직한 같은 사람의 직전 레코드"),
                      (None, "", "등록 일시", "datetime", "created_at", ""),
                      (None, "", "최근 수정 일시", "datetime", "updated_at", "")],
    "link_holds": [(None, "", "보류 일시", "datetime", "created_at", "")],
    "contracts": [("store_id", "", "근무 장소", "text", "work_location", "계약서 근무 장소 조항. 관리자 웹이 소속 근무지를 고르면 근무지명으로 채우고 관리자가 고칠 수 있다 — 비어 있으면 발송 · 날인 때 그때 점포명 (2026-11-10)"),
                  ("wage_amount", "", "식대", "money", "meal_allowance_amount", "원. 비과세 수당 — 계약서 임금 조항 (2026-10-12)"),
                  ("meal_allowance_amount", "", "자가운전보조금", "money", "car_allowance_amount", "원. 비과세 수당 — 계약서 임금 조항 (2026-10-12)"),
                  ("car_allowance_amount", "", "육아수당", "money", "childcare_allowance_amount", "원. 비과세 수당 — 계약서 임금 조항 (2026-10-12)"),
                  ("childcare_allowance_amount", "", "기본시간", "decimal", "base_hours", "월 소정근로시간 — 월 단위 시간, 소수 한 자리 (2026-10-12)"),
                  ("base_hours", "", "월간 연장근무", "decimal", "monthly_overtime_hours", "기본시간 밖 연장근로 — 월 단위 시간, 소수 한 자리 (2026-10-12)"),
                  ("monthly_overtime_hours", "", "기본시간 중 야간근무", "decimal", "base_night_hours", "기본시간에 든 야간근로(22~06시) — 월 단위 시간, 소수 한 자리 (2026-10-12)"),
                  ("base_night_hours", "", "기본시간 중 휴일근무", "decimal", "base_holiday_hours", "기본시간에 든 휴일근로 — 월 단위 시간, 소수 한 자리 (2026-10-12)"),
                  ("base_holiday_hours", "", "월간 추가 휴일근무", "decimal", "monthly_extra_holiday_hours", "기본시간 밖 휴일근로 — 월 단위 시간, 소수 한 자리 (2026-10-12)"),
                  ("pay_day", "", "연차휴가 조항", "text", "annual_leave_terms", "계약서 연차휴가 조항. 작성 화면이 기본 문구를 채우고 관리자가 고친다 (2026-10-12)"),
                  ("annual_leave_terms", "", "퇴직금 조항", "text", "severance_pay_terms", "계약서 퇴직금 조항. 작성 화면이 기본 문구를 채우고 관리자가 고친다 (2026-10-12)"),
                  ("severance_pay_terms", "", "급여 지급 방식", "enum", "pay_method", "계좌 · 현금 — 계약서 임금 조항 (2026-10-15)"),
                  ("pay_method", "", "수습 기간", "int", "probation_months", "개월, 1~3. 비우면 수습 없음 — 정직원이고 계약 기간이 1년 이상이거나 기간의 정함이 없을 때만 (노무사 확인 2026-10-14)"),
                  ("probation_months", "", "수습 임금 감액률", "int", "probation_wage_reduction_rate", "%, 0~10. 수습 중 시급 = 시급 × (1 − 감액률) — 최저임금의 90% 이상 (노무사 확인 2026-10-14)"),
                  # 계약마다 직무를 남긴다 — 재계약을 저장만 해도 직원 직무가 바뀌지 않게 (WHALEERP-156, 2026-10-27 김민식)
                  ("employment_type", "", "직무", "text", "job_title", "계약서에 적은 직무 — 그 계약이 시작하면 직원 레코드의 직무로 옮긴다(재계약을 저장만 해도 바뀌지 않게) (WHALEERP-156, 2026-10-27 김민식)"),
                  # 갱신 예정 알림 · 메일을 계약마다 한 번만 보내려고 보낸 때를 남긴다 (WHALEERP-152, 2026-10-26 김민식)
                  ("resend_count", "", "갱신 예정 알림 일시", "datetime", "renewal_notified_at", "갱신 예정 알림 · 메일을 보낸 때 — 계약마다 한 번 (WHALEERP-152, 2026-10-26 김민식)"),
                  ("end_date", "", "주휴일", "enum", "weekly_holiday", "근무하지 않는 요일 하나를 관리자가 고른다. 주 소정근로시간 15시간 미만이면 NULL (노무사 확인 2026-10-14)"),
                  (None, "", "등록 일시", "datetime", "created_at", ""),
                  (None, "", "최근 수정 일시", "datetime", "updated_at", ""),
                  # 상세의 최종수정 — updated_at 은 직원 서명 · 배치도 바꿔서 관리자 수정만 따로 남긴다 (WHALEERP-699, 2026-11-13 김민식)
                  (None, "", "최종수정 일시", "datetime", "modified_at", "관리자가 고치거나 보낸 때만 (직원 서명 · 배치는 바꾸지 않는다) (WHALEERP-699, 2026-11-13)"),
                  (None, "FK", "최종수정 관리자", "id", "modified_by", "관리자가 고치거나 보낸 때만 (직원 서명 · 배치는 바꾸지 않는다) (WHALEERP-699, 2026-11-13)")],
    "contract_documents": [("storage_key", "", "원래 파일 이름", "text", "file_name", "올린 파일의 원래 이름 — 내려받으면 이 이름으로 저장된다 (종이 계약 날인본, 2026-10-15)"),
                           # 보낸 원본은 발송마다 한 장 — 어느 발송의 원본인지 남긴다 (WHALEERP-131, 2026-10-29 김민식)
                           ("checksum", "", "발송 일시", "datetime", "sent_at", "보낸 원본 · 처리 완료본이 담은 계약의 발송 일시(contracts.sent_at). 다른 파일은 NULL (WHALEERP-131, 2026-10-29 김민식)")],
    # 새 계약으로 대체해 닫은 종료 이력에 이유와 새 계약을 남긴다 — 퇴직 · 관리자 종료 · 재계약 시작과 가린다 (WHALEERP-786, 2026-12-03 김민식)
    "contract_status_histories": [("changed_at", "", "종료 이유", "enum", "end_reason", "종료(ENDED)로 바꾼 줄에만. 새 계약으로 대체(REPLACED). 그 밖의 종료와 옛 이력은 NULL (WHALEERP-786)"),
                                  ("end_reason", "FK", "대체한 새 계약", "id", "replaced_by_contract_id", "contracts FK. 종료 이유가 대체일 때만. 작성 경로는 새 계약을 만든 뒤 채운다. 새 계약이 지워지면 NULL(ON DELETE SET NULL) (WHALEERP-786)")],
    "contract_parties": [("entered_birth_date", "", "관리자 입력 성별", "enum", "entered_gender", "남 · 여 — 가입 값과 본인 대조 (WHALEERP-125, 2026-10-16)"),
                         ("entered_gender", "", "관리자 입력 외국인 여부", "bool", "is_foreigner", "체크하지 않으면 내국인 — 가입 값과 본인 대조 (WHALEERP-125, 2026-10-16)"),
                         ("verified_phone", "", "우편번호", "text", "zip_code", "직원 입력"),
                         ("zip_code", "", "기본주소", "text", "address", "직원 입력, 검색 API 값"),
                         ("address", "", "상세주소", "text", "address_detail", "직원 입력"),
                         # 처리 완료본의 사용자 칸은 날인 시점 값 — 날인할 때 점포 정보를 고정한다 (WHALEERP-131, 2026-10-29 김민식)
                         (None, "", "사용자 상호", "text", "employer_name", "날인 때 점포 상호(없으면 점포명)를 고정 — 처리 완료본 사용자 칸 (WHALEERP-131, 2026-10-29 김민식)"),
                         (None, "", "사용자 대표자", "text", "employer_ceo_name", "날인 때 고정 — 처리 완료본 사용자 칸 (WHALEERP-131)"),
                         (None, "", "사용자 사업자등록번호", "text", "employer_registration_number", "날인 때 고정 — 처리 완료본 사용자 칸 (WHALEERP-131)"),
                         (None, "", "사용자 소재지 기본주소", "text", "employer_address", "날인 때 점포 사업자 주소를 고정 — 처리 완료본 사용자 칸 (WHALEERP-131)"),
                         (None, "", "사용자 소재지 상세주소", "text", "employer_address_detail", "날인 때 고정 — 처리 완료본 사용자 칸 (WHALEERP-131)"),
                         (None, "", "사용자 전화번호", "text", "employer_phone", "날인 때 점포 연락처를 고정 — 처리 완료본 사용자 칸 (WHALEERP-131)"),
                         (None, "", "사용자 고정 일시", "datetime", "employer_fixed_at", "날인 때 사용자 칸을 고정한 시각. NULL 이면 고정 전에 체결된 계약 — 처리 완료본은 만드는 시점의 점포 정보로 만든다 (WHALEERP-131, 2026-10-29 김민식)"),
                         # 제2조 근무 장소 · 직무도 날인 시점 값 — 점포명 · 직원 직무가 바뀌어도 체결본 문장이 그대로 (WHALEERP-131, 2026-10-30 김민식)
                         (None, "", "고정 근무 장소", "text", "fixed_work_location", "날인 때 제2조 근무 장소(비었으면 그때 점포명)를 고정 — 체결된 계약의 본문 · 처리 완료본 (WHALEERP-131, 2026-10-30 김민식)"),
                         (None, "", "고정 직무", "text", "fixed_job_title", "날인 때 제2조 직무(비었으면 그때 직원 직무)를 고정 — 체결된 계약의 본문 · 처리 완료본 (WHALEERP-131, 2026-10-30 김민식)")],
    "work_schedules": [(None, "", "삭제 표시", "bool", "is_deleted", "변경 유형에 삭제가 있다"),
                       (None, "", "등록 일시", "datetime", "created_at", ""),
                       (None, "", "최근 수정 일시", "datetime", "updated_at", "")],
    "location_consents": [("agreed_at", "", "일시 중지 시각", "datetime", "paused_at", "위치 수집 일시 중지 (ATT-26, 2026-09-29). 다시 켜면 NULL")],
    "todos": [(None, "", "최근 수정 일시", "datetime", "updated_at", ""),
              # 상세의 최종수정 — updated_at 은 상태 변경 · 직원 앱 완료도 바꿔서 관리자 [수정]만 따로 남긴다 (WHALEERP-698, 2026-11-24)
              (None, "", "최종수정 일시", "datetime", "modified_at", "관리자 [수정] 때만, 상태 변경은 바꾸지 않는다 (WHALEERP-698, 2026-11-24)"),
              (None, "FK", "최종수정 관리자", "id", "modified_by", "관리자 [수정] 때만, 상태 변경은 바꾸지 않는다 (WHALEERP-698, 2026-11-24)")],
    "todo_status_histories": [("changed_by", "FK", "변경 직원", "id", "staff_member_id", "직원이 바꿨을 때. changed_by 와 함께 쓰지 않는다")],
    "payslips": [("is_premium_applied", "", "3.3% 원천징수 적용", "bool", "is_withholding_applied", "파트타이머는 적용으로 시작, 명세서마다 끈다 (운영 정책 PAY-03)"),
                 # 같은 명세서를 두 요청이 함께 보내지 않게 — updatedAt 만으로는 잡은 뒤 새로 읽은 요청을 막지 못한다 (api #96 리뷰, 2026-10-21)
                 ("confirmed_by", "", "발송 시작 시각", "datetime", "sending_started_at", "발송 중 표시 — 메일을 보내려고 잡을 때 채우고 끝나면 비운다. 채워진 명세서는 다른 요청이 잡지 못한다(5분이 지나면 끊긴 것으로 본다)"),
                 (None, "", "생성 일시", "datetime", "created_at", ""),
                 (None, "", "최근 수정 일시", "datetime", "updated_at", "")],
    "payslip_items": [("payslip_item_master_id", "", "항목 이름", "text", "item_name", "발송 당시 이름을 박아 둔다 — 급여 항목 표가 바뀌어도 발행 문서는 그대로"),
                      ("item_name", "", "비과세 여부", "bool", "is_tax_free", "발송 당시 값을 박아 둔다"),
                      # 임금명세서 기재사항(근로기준법 시행령 제27조의2 5호) — 계산방법과 연장 · 야간 · 휴일근로 시간 수. 기간 중 시급이 바뀌면
                      # 금액만으로 식을 다시 만들 수 없고 발송한 문서의 식은 바뀌지 않아야 해서 api 가 만들어 박아 둔다 (WHALEERP-755, 2026-11-20 김지영)
                      (None, "", "근무시간", "int", "work_minutes", "계산 · 입력에 쓴 시간(분) — 기본급(파트타이머) · 주휴 · 연장은 계산 때, 야간 · 휴일근로수당은 관리자가 넣는다 (WHALEERP-755, 2026-11-24)"),
                      (None, "", "계산식", "text", "calculation_text", "한 줄 계산식 — 관리자가 계산값과 다른 금액으로 고치면 「직접 입력」. 계산하지 않으면 NULL (WHALEERP-755, 2026-11-24)"),
                      # 상여는 상여 종류(BP 공통코드 BONUS_TYPE)마다 한 줄 — 종류 이름은 item_name 에 붙일 때 이름으로 박는다. code_items 는 키가
                      # (group, item, bp) 이고 BP 가 지울 수 있어 외래키를 걸지 않는다 (WHALEERP-796, 2026-12-08)
                      (None, "", "상여 종류 코드", "text", "bonus_type_code", "BONUS_TYPE 상세 코드, 상여 줄만. 이름은 item_name 에 붙일 때 이름. 옛 상여 줄은 NULL. (명세서, 항목, 이 칸)은 SQL 전용 NULLS NOT DISTINCT 고유 인덱스 (WHALEERP-796, 2026-12-08)")],
    "notification_recipients": [(None, "", "생성 일시", "datetime", "created_at", "")],
    "posts": [(None, "FK", "등록 관리자", "id", "created_by", ""),
              (None, "", "등록 일시", "datetime", "created_at", "")],
    "post_audiences": [("^", "PK", "노출 대상 ID", "id", "post_audience_id", "대리키 — 부가서비스 상품을 여럿 고를 수 있게")],
    # 파일 종류(file_type) · 처리 시작 · 답변 · 답변 메일 · leads.updated_at 은 논리 카탈로그에 들어와 ADD 에서 뺐다 — 물리 비고는 NOTE
    "post_attachments": [(None, "", "삭제 표시", "bool", "is_deleted", ""),
                         (None, "", "등록 일시", "datetime", "created_at", "")],
    "inquiries": [("created_by", "FK", "대상 BP", "id", "bp_code_id", "scope_id 를 나눔"),
                  ("bp_code_id", "FK", "대상 점포", "id", "store_id", "점포 대상일 때"),
                  (None, "", "최근 수정 일시", "datetime", "updated_at", "")],
    "leads": [("industry_code", "", "업종 직접 입력", "text", "industry_detail", "업종이 기타일 때")],
}

# 논리 PK 를 일반 컬럼으로 내린다 — post_audiences 는 대리키를 새로 둔다
DEMOTE_PK = {("post_audiences", "post_id"), ("post_audiences", "audience_type")}

# 1팀 소유 — 만들지 않고 참조만 한다 (테이블 → PK)
# 3팀 DDL 마이그레이션(prisma/migrations/20261007000000_team3_initial)을 어느 DB 에든 적용했으면 True.
# True 가 되면 생성기는 그 파일을 덮어쓰지 않고, 내용이 달라지면 멈춘다 — 그때부터 바꿀 것은 새 마이그레이션으로.
MIGRATION_APPLIED = True  # 2026-10-07 개발 DB(whale-erp)에 db:deploy

EXTERNAL = {"stores": "store_id", "bp_codes": "bp_code_id", "admin_accounts": "admin_account_id"}

# 외래키 컬럼 → 참조 테이블. 이 표에 있는 이름은 모두 외래키다(자기 PK 제외).
FK_TARGET = {
    "account_id": "accounts", "candidate_account_id": "accounts",
    "store_id": "stores", "bp_code_id": "bp_codes", "admin_account_id": "admin_accounts",
    "staff_member_id": "staff_members", "performer_staff_member_id": "staff_members",
    "unassigned_staff_member_id": "staff_members", "previous_staff_member_id": "staff_members",
    "invitation_id": "invitations",
    "contract_id": "contracts", "previous_contract_id": "contracts", "source_contract_id": "contracts",
    "replaced_by_contract_id": "contracts",
    "work_schedule_id": "work_schedules",
    "attendance_record_id": "attendance_records", "check_in_attendance_record_id": "attendance_records",
    "todo_id": "todos", "payslip_id": "payslips",
    "notification_id": "notifications", "notification_recipient_id": "notification_recipients",
    "post_id": "posts", "inquiry_id": "inquiries", "payslip_item_master_id": "payslip_item_masters",
    "notification_template_id": "notification_templates",
    "location_consent_id": "location_consents",
    "bulk_export_id": "bulk_exports",
    # 관리자 외래키 {역할}_by
    **{c: "admin_accounts" for c in ("created_by", "updated_by", "changed_by", "requested_by", "resolved_by",
                                     "reviewed_by", "proxy_by", "corrected_by", "confirmed_by", "sent_by",
                                     "replied_by", "processed_by", "processing_started_by", "downloaded_by",
                                     "modified_by")},
}

# 외래키 삭제 동작 — 적지 않은 외래키는 모두 RESTRICT(삭제는 is_deleted 논리 삭제다). (테이블, 컬럼) → SQL 동작
FK_ON_DELETE = {
    # 대체한 새 계약은 임시저장 삭제 · 다른 대체 · 퇴직 3년 뒤 파기로 지워질 수 있다 — 이유(REPLACED)는 남고 링크만 비운다 (WHALEERP-786)
    ("contract_status_histories", "replaced_by_contract_id"): "SET NULL",
}

# 논리 PK 를 그대로 두는 테이블 (1:1 · 복합 PK)
KEEP_PK = {"staff_tax_profiles", "contract_parties", "contract_work_days", "todo_assignees", "notification_preferences"}

# enum: (테이블, 물리 컬럼) → (타입, 값, 한글). 대응표에 있는 값은 대응표를 따르고, 없는 값은 이 문서가 제안한다.
_EMPLOY = ("employment_type", ["FULL_TIME", "PART_TIME"], "정직원 · 파트타이머")
# 임시저장(DRAFT)은 근로계약서를 다 쓰기 전에 저장해 둔 것 — 초대 · 계약서를 보내지 않는다(2026-10-08).
# 이름은 게시 상태의 임시저장(DRAFT)과 같게. 「초안」은 여전히 발송 대기(PENDING_SEND)다.
_CSTATUS = ("contract_status", ["DRAFT", "PENDING_SEND", "PENDING_SIGNATURE", "CORRECTION_REQUESTED", "SIGNED", "REJECTED", "EXPIRED", "ENDED"],
            "작성 중 · 서명 요청 전 · 직원 서명 대기 · 직원 수정 요청 · 서명 완료 · 서명 거절 · 계약 기간 만료 · 계약 종료")
_ACTOR = ("status_change_actor", ["ADMIN", "STAFF", "SYSTEM"], "관리자 · 직원 · 시스템")
_TODO = ("todo_status", ["PENDING", "IN_PROGRESS", "DONE"], "대기 · 진행 중 · 완료")
_PAY = ("payslip_status", ["DRAFTING", "REVIEWING", "CONFIRMED", "SENT"], "작성 중 · 검토 중 · 확정 · 발송 완료")
_SEND = ("dispatch_result", ["SUCCEEDED", "FAILED"], "성공 · 실패")
_INQ = ("inquiry_status", ["RECEIVED", "IN_PROGRESS", "ANSWERED"], "접수 · 처리중 · 답변완료")
ENUMS = {
    ("identity_verifications", "purpose"): ("identity_verification_purpose", ["SIGNUP", "PHONE_CHANGE"], "가입 · 휴대전화번호 변경"),
    ("identity_verifications", "result"): ("identity_verification_result", ["SUCCEEDED", "FAILED"], "성공 · 실패"),
    ("accounts", "status"): ("account_status", ["JOINED", "LINK_HOLD", "WITHDRAWN"], "가입 완료 · 연결 보류 · 탈퇴"),
    ("accounts", "gender"): ("gender", ["MALE", "FEMALE"], "남 · 여"),
    ("staff_tax_profile_histories", "field"): ("staff_tax_profile_field", ["RRN", "PAYROLL_ACCOUNT"], "주민등록번호 · 급여 계좌"),
    ("location_consent_histories", "action"): ("location_consent_action", ["AGREE", "WITHDRAW", "PAUSE", "RESUME"],
                                               "동의 · 철회 · 잠시 멈춤 · 다시 켜기"),
    ("account_change_histories", "field"): ("account_change_field", ["PHONE", "EMAIL", "ADDRESS", "PASSWORD", "BIRTH_DATE"],
                                            "휴대전화번호 · 이메일 · 주소 · 비밀번호 · 생년월일"),
    ("account_change_histories", "channel"): ("account_change_channel", ["SELF", "PIN_RESET", "ADMIN_RESET", "ADMIN_CORRECTION"],
                                              "본인 · 핀 재설정 · 관리자 초기화 · 관리자 정정"),
    ("login_histories", "failure_reason"): ("account_login_failure_reason", ["PASSWORD_MISMATCH", "ACCOUNT_NOT_FOUND", "LOCKED"],
                                            "불일치 · 없는 계정 · 잠금"),
    ("location_access_logs", "action"): ("location_access_action", ["COLLECT", "USE", "PROVIDE"], "수집 · 이용 · 제공"),
    ("staff_members", "employment_type"): _EMPLOY,
    ("staff_members", "employment_status"): ("employment_status", ["EMPLOYED", "RETIRED"], "재직 · 퇴직"),
    ("staff_members", "join_status"): ("staff_member_join_status", ["DRAFT", "INVITED", "JOINED"], "초안 · 가입 대기 · 가입 완료"),
    ("invitations", "invitation_type"): ("invitation_type", ["SIGNUP", "REINVITE", "AFFILIATION_CONFIRM", "RETURN_CONFIRM"],
                                         "가입 초대 · 재초대 · 소속 추가 확인 · 복귀 확인"),
    # 소속 추가 확인 · 복귀 확인은 기존 계정의 앱 푸시로 간다 — 채널 칸이 NOT NULL 이라 값이 있어야 한다 (2026-10-08)
    ("invitations", "channel"): ("invitation_channel", ["SMS", "ALIMTALK", "PUSH"], "SMS · 알림톡 · 앱 푸시"),
    ("invitations", "status"): ("invitation_status", ["SENT", "ACCEPTED", "EXPIRED", "REJECTED", "REJECTED_UNDER_AGE"],
                                "발송 · 수락 · 만료 · 거절 · 가입 불가(만 19세 미만)"),
    ("link_holds", "mismatch_reason"): ("link_hold_mismatch_reason", ["PHONE_MISMATCH", "NAME_MISMATCH"], "번호 불일치 · 이름 불일치"),
    ("link_holds", "resolution"): ("link_hold_resolution", ["APPROVED", "REINVITED"], "승인 · 번호 수정 후 재초대"),
    ("contracts", "employment_type"): _EMPLOY,
    ("contracts", "contract_method"): ("contract_method", ["ELECTRONIC", "PAPER"], "전자계약 · 종이 계약"),
    ("contracts", "weekly_holiday"): ("weekday", ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"], "월 · 화 · 수 · 목 · 금 · 토 · 일"),
    ("contracts", "pay_month"): ("pay_month", ["CURRENT_MONTH", "NEXT_MONTH"], "당월 · 익월"),
    ("contracts", "pay_method"): ("pay_method", ["ACCOUNT", "CASH"], "계좌 · 현금"),
    ("contract_parties", "entered_gender"): ("gender", ["MALE", "FEMALE"], "남 · 여"),
    ("contract_work_days", "weekday"): ("weekday", ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"], "월 · 화 · 수 · 목 · 금 · 토 · 일"),
    ("contracts", "status"): _CSTATUS,
    ("contracts", "draft_action"): ("contract_draft_action", ["SIGNUP_INVITE", "AFFILIATION_CONFIRM", "RETURN_CONFIRM", "IMMEDIATE_SEND"],
                                    "가입 초대 · 소속 추가 확인 · 복귀 확인 · 즉시 발송"),
    # 「발송 원본」은 「서명 요청본」으로 (20261203093241_team3_contract_document_labels)
    ("contract_documents", "kind"): ("contract_document_kind", ["SENT_ORIGINAL", "SIGNED_COPY", "PAPER_EMPLOYMENT_CONTRACT", "WAGE_CONTRACT", "SIGNATURE"],
                                     "서명 요청본 · 서명 완료본 · 종이 계약 근로계약서 · 임금계약서 · 서명 이미지"),
    ("contract_status_histories", "from_status"): _CSTATUS,
    ("contract_status_histories", "to_status"): _CSTATUS,
    ("contract_status_histories", "actor"): _ACTOR,
    ("contract_status_histories", "end_reason"): ("contract_end_reason", ["REPLACED"], "새 계약으로 대체"),
    ("work_schedule_histories", "change_type"): ("work_schedule_change_type", ["CREATED", "UPDATED", "DELETED"], "등록 · 수정 · 삭제"),
    ("attendance_records", "kind"): ("attendance_kind", ["CHECK_IN", "CHECK_OUT"], "출근 · 퇴근"),
    ("attendance_records", "review_reason"): ("attendance_review_reason", ["ACCURACY_EXCEEDED", "OUT_OF_RADIUS_CHECKIN", "OUT_OF_RADIUS_CHECKOUT", "MOCK_LOCATION", "LONG_SHIFT"],
                                              "위치 오차 초과 · 반경 밖 출근 · 반경 밖 퇴근 · 위치 조작 감지 · 근무 12시간 초과"),
    ("attendance_records", "entry_method"): ("attendance_entry_method", ["SELF", "PROXY"], "직원 등록 · 대신 등록"),
    ("todos", "assignee_type"): ("todo_assignee_type", ["INDIVIDUAL", "ALL"], "개인 · 근무지 전체"),
    ("todos", "execution_mode"): ("todo_execution_mode", ["EACH", "ANY_ONE"], "각자 수행 · 한 명 수행"),
    ("todos", "status"): _TODO,
    ("todo_status_histories", "from_status"): _TODO,
    ("todo_status_histories", "to_status"): _TODO,
    ("payslips", "employment_type"): _EMPLOY,
    ("payslips", "status"): _PAY,
    # 급여 항목 구분 4종 (2026-10-07 재영). 명세서 줄의 구분은 발송 당시 항목 표의 구분을 박아 둔 값이라 같은 enum 을 쓴다
    ("payslip_item_masters", "category"): ("payslip_item_category", ["EARNING", "BASIC", "ADDITIONAL", "WITHHOLDING"],
                                           "지급 · 기본 공제 · 추가 공제 · 원천징수"),
    ("payslip_items", "item_category"): ("payslip_item_category", ["EARNING", "BASIC", "ADDITIONAL", "WITHHOLDING"],
                                         "지급 · 기본 공제 · 추가 공제 · 원천징수"),
    ("payslip_review_reasons", "review_reason"): ("payslip_review_reason", ["MISSING_ATTENDANCE", "AFTER_CONTRACT_END", "CONTRACT_CHANGED", "DEDUCTION_MISSING", "ATTENDANCE_NEEDS_REVIEW"],
                                                  "출퇴근 누락 · 계약 만료 후 기록 · 기간 중 계약 변경 · 금액 미입력 · 확인 필요 기록 포함"),
    ("payslip_dispatches", "channel"): ("payslip_dispatch_channel", ["EMAIL", "PUSH"], "이메일 · 앱 푸시"),
    ("payslip_dispatches", "status"): _SEND,
    ("payslip_logs", "log_type"): ("payslip_log_type", ["DRAFT", "EDIT", "CONFIRM", "CANCEL_CONFIRMATION", "SEND"],
                                   "초안 생성 · 수정 · 확정 · 확정 취소 · 발송"),
    ("payslip_logs", "from_status"): _PAY,
    ("payslip_logs", "to_status"): _PAY,
    ("notifications", "notification_target"): ("notification_target", ["ADMIN", "STAFF"], "운영 알림 · 직원 알림"),
    ("notification_deliveries", "channel"): ("notification_channel", ["PUSH", "ALIMTALK", "EMAIL"], "앱 푸시 · 알림톡 · 이메일"),
    ("notification_deliveries", "result"): _SEND,
    # 알림톡 발송 이력 — 비즈뿌리오 접수 기준 (2026-10-08)
    ("alimtalk_send_logs", "result"): _SEND,
    # 문의 첨부 (2026-10-08 재영, 운영 정책 CNT-18) — 종류는 확장자가 아니라 파일 내용(매직 바이트)으로 앱이 정해 넣는다
    ("inquiry_attachments", "file_type"): ("attachment_file_type", ["JPG", "PNG", "PDF"], "JPG · PNG · PDF"),
    # 공지 첨부도 문의 첨부와 같은 종류만 받는다 (WHALEERP-272, 2026-10-19 재영, 운영 정책 CNT-18 v144)
    ("post_attachments", "file_type"): ("attachment_file_type", ["JPG", "PNG", "PDF"], "JPG · PNG · PDF"),
    # 퇴직 처리 (2026-10-07 재영, 운영 정책 CTR-24 · CTR-25)
    ("staff_member_retirement_logs", "action"): ("retirement_action", ["RETIRE", "CANCEL"], "처리 · 취소"),
    ("notification_templates", "preference_category"): ("preference_category", ["CONTRACT", "SCHEDULE", "TODO", "PAYSLIP"], "근로계약서 · 근무스케줄 · TO-DO · 급여명세서"),
    ("notification_template_histories", "preference_category"): ("preference_category", ["CONTRACT", "SCHEDULE", "TODO", "PAYSLIP"], "근로계약서 · 근무스케줄 · TO-DO · 급여명세서"),
    ("notification_preferences", "preference_category"): ("preference_category", ["CONTRACT", "SCHEDULE", "TODO", "PAYSLIP"], "근로계약서 · 근무스케줄 · TO-DO · 급여명세서"),
    ("notification_template_histories", "channel"): ("notification_template_channel", ["NOTIFICATION", "PUSH", "EMAIL", "ALIMTALK"],
                                                     "운영 알림 · 앱 푸시 · 메일 · 알림톡"),
    ("notification_templates", "channel"): ("notification_template_channel", ["NOTIFICATION", "PUSH", "EMAIL", "ALIMTALK"],
                                            "운영 알림 · 앱 푸시 · 메일 · 알림톡"),
    ("posts", "content_type"): ("post_content_type", ["NOTICE", "FAQ"], "공지사항 · FAQ"),
    ("posts", "status"): ("post_status", ["DRAFT", "PUBLISHED", "PRIVATE"], "임시저장 · 게시 · 비공개"),
    ("posts", "notice_type"): ("notice_type", ["MAINTENANCE", "FEATURE", "TERMS", "GENERAL"], "점검 · 기능 · 약관 · 안내"),
    ("post_audiences", "audience_type"): ("post_audience_type", ["GUEST", "MEMBER", "BP", "STORE", "ADDON"],
                                          "비회원 · 회원 · BP · 점포 · 부가서비스"),
    ("inquiries", "status"): _INQ,
    ("leads", "interests"): ("lead_interest", ["STORE_OPERATION", "FINANCE", "FRANCHISE", "OTHER"],
                             "매장운영 · 재무관리 · 프랜차이즈 · 기타"),
    ("leads", "status"): _INQ,
    ("leads", "reply_mail_result"): ("reply_mail_result", ["SUCCEEDED", "FAILED"], "성공 · 실패"),
    # 직원 자료 일괄 저장 (WHALEERP-336, 운영 정책 RET-09)
    ("bulk_exports", "status"): ("bulk_export_status", ["PENDING", "PROCESSING", "SUCCEEDED", "FAILED"], "대기 · 만드는 중 · 완료 · 실패"),
}
ENUM_ARRAY = {("leads", "interests")}  # 여러 개 고르는 값 — enum 배열
# DB 가 채우는 시각 — Prisma 의 @default(now()) 는 앱 프로세스가 new Date 로 채운다. 이 칸을 DB now() 로 세는
# 코드가 있으면 여기에 두어 dbgenerated 로 내보낸다(도입문의 10분 재접수 · 확인 메일 시간당 상한, api #50 리뷰).
DB_CLOCK = {("leads", "created_at")}

# 타입·기본값 개별 지정
PHYS = {
    ("accounts", "failed_login_count"): {"default": "0"},
    ("password_reset_pins", "attempt_count"): {"default": "0"},
    ("email_change_pins", "attempt_count"): {"default": "0"},
    ("email_find_attempts", "failed_count"): {"default": "0"},
    ("invitation_code_attempts", "failed_count"): {"default": "0"},
    ("contracts", "resend_count"): {"default": "0"},
    ("contracts", "status"): {"default": "'PENDING_SEND'"},
    ("contracts", "base_hours"): {"type": "numeric(5,1)"},
    ("contracts", "monthly_overtime_hours"): {"type": "numeric(5,1)"},
    ("contracts", "base_night_hours"): {"type": "numeric(5,1)"},
    ("contracts", "base_holiday_hours"): {"type": "numeric(5,1)"},
    ("contracts", "monthly_extra_holiday_hours"): {"type": "numeric(5,1)"},
    ("staff_members", "employment_status"): {"default": "'EMPLOYED'"},
    ("staff_members", "join_status"): {"default": "'DRAFT'"},
    ("work_schedules", "break_minutes"): {"default": "0"},
    ("attendance_records", "entry_method"): {"default": "'SELF'"},
    ("todos", "status"): {"default": "'PENDING'"},
    ("payslips", "status"): {"default": "'DRAFTING'"},
    ("payslips", "is_premium_applied"): {"default": "true"},
    ("auth_sessions", "is_remembered"): {"default": "true"},
    ("payslips", "gross_pay_amount"): {"default": "0"},
    ("payslips", "total_deduction_amount"): {"default": "0"},
    ("payslips", "net_pay_amount"): {"default": "0"},
    ("notification_preferences", "is_enabled"): {"default": "true"},
    ("posts", "status"): {"default": "'DRAFT'"},
    ("inquiries", "status"): {"default": "'RECEIVED'"},
    # 직원 자료 일괄 저장 — 점포 · 직원 레코드는 배열이라 외래키가 없다
    ("bulk_exports", "status"): {"default": "'PENDING'"},
    ("bulk_exports", "store_ids"): {"type": "integer[]"},
    ("bulk_exports", "staff_member_ids"): {"type": "integer[]", "default": "'{}'"},
    ("bulk_exports", "attempt_count"): {"default": "0"},
    ("bulk_exports", "requested_at"): {"default": "CURRENT_TIMESTAMP"},
    ("bulk_export_download_logs", "downloaded_at"): {"default": "CURRENT_TIMESTAMP"},
    ("leads", "status"): {"default": "'RECEIVED'"},
    **{(t, c): {"default": "CURRENT_TIMESTAMP"} for t, c in [
        ("identity_verifications", "verified_at"), ("auth_sessions", "issued_at"), ("auth_sessions", "last_used_at"),
        ("account_change_histories", "changed_at"), ("login_histories", "attempted_at"), ("password_reset_pins", "issued_at"),
        ("location_access_logs", "occurred_at"), ("staff_tax_profiles", "collected_at"), ("contract_status_histories", "changed_at"),
        ("work_schedule_histories", "changed_at"), ("attendance_records", "received_at"), ("attendance_corrections", "corrected_at"),
        ("todo_status_histories", "changed_at"), ("payslip_dispatches", "sent_at"), ("payslip_logs", "changed_at"),
        ("inquiry_replies", "replied_at"), ("location_consents", "agreed_at"),
        ("staff_member_retirement_logs", "processed_at"), ("alimtalk_send_logs", "sent_at"), ("inquiry_attachments", "created_at"),
        ("password_reset_links", "issued_at"), ("email_find_attempts", "attempted_at"),
        ("email_change_pins", "issued_at"), ("invitation_code_attempts", "attempted_at"), ("staff_tax_profile_histories", "changed_at"),
        ("location_consent_histories", "occurred_at")]},
    ("notification_templates", "is_active"): {"default": "true"},
    ("payslip_item_masters", "is_tax_free"): {"default": "false"},
    ("payslip_item_masters", "is_system_calculated"): {"default": "false"},
    ("payslip_item_masters", "is_active"): {"default": "true"},
    # 한 줄 계산식 — 화면 한 줄 · PDF 한 줄에 드는 길이로 막는다 (WHALEERP-755)
    ("payslip_items", "calculation_text"): {"type": "varchar(200)"},
    # 상여 종류 코드 — 공통코드 상세 코드 길이 (WHALEERP-796)
    ("payslip_items", "bonus_type_code"): {"type": "varchar(20)"},
}

# PK · 외래키 말고는 NOT NULL 을 두지 않는 테이블. 근로계약서를 다 채우지 않고 임시저장할 수 있게 한다(2026-10-08).
# 필수 칸 검사는 앱이 저장 단계(임시저장 · 초안 저장)마다 한다. REQUIRED 에는 NOT NULL 로 둘 외래키만 적는다.
KEYS_ONLY_NOT_NULL = {"contracts"}

# NOT NULL (PK·boolean·created_at·updated_at 은 자동, KEYS_ONLY_NOT_NULL 테이블은 빼고). 나머지는 NULL 허용.
REQUIRED = {
    "identity_verifications": ["purpose", "phone", "result", "verified_at"],
    "auth_sessions": ["account_id", "refresh_token_hash", "issued_at", "last_used_at", "expires_at"],
    # 이메일 · 비밀번호 해시 · 실명 · 생년월일 · 휴대전화는 탈퇴하면 비운다(WHALEERP-770) — 탈퇴가 아니면 있어야 한다는 것은 아래 CHECK 가 건다
    "accounts": ["status", "failed_login_count"],
    "account_change_histories": ["account_id", "field", "channel", "changed_at"],
    "login_histories": ["email", "attempted_at"],
    "password_reset_pins": ["account_id", "pin_hash", "issued_at", "expires_at", "attempt_count"],
    "email_change_pins": ["account_id", "new_email", "pin_hash", "issued_at", "expires_at", "attempt_count"],
    "location_access_logs": ["account_id", "action", "occurred_at", "method"],
    "staff_members": ["store_id", "name", "phone", "employment_type", "job_title", "employment_status", "join_status"],
    "staff_tax_profiles": ["rrn_encrypted", "bank_code", "payroll_account_number_encrypted", "purpose", "collected_at"],
    "invitations": ["staff_member_id", "invitation_type", "channel", "sent_at", "expires_at", "status"],
    "link_holds": ["invitation_id", "account_id", "mismatch_reason"],
    # 근로계약은 키만 필수다(KEYS_ONLY_NOT_NULL) — 아래 표의 외래키만 NOT NULL 로 남는다.
    "contracts": ["staff_member_id", "store_id", "created_by"],
    "contract_work_days": ["start_time", "end_time"],
    "contract_documents": ["contract_id", "kind", "storage_key", "checksum", "file_name"],
    "contract_status_histories": ["contract_id", "to_status", "actor", "changed_at"],
    "work_schedules": ["staff_member_id", "store_id", "start_at", "end_at", "break_minutes", "created_by"],
    "work_schedule_histories": ["work_schedule_id", "change_type", "changed_by", "changed_at"],
    "location_consents": ["account_id", "consent_version", "agreed_at"],
    "attendance_records": ["staff_member_id", "store_id", "kind", "recorded_at", "received_at", "entry_method"],
    "attendance_corrections": ["attendance_record_id", "before_value", "after_value", "reason", "corrected_by", "corrected_at"],
    "todos": ["store_id", "title", "assignee_type", "execution_mode", "due_date", "status", "created_by"],
    "todo_status_histories": ["todo_id", "to_status", "changed_at"],
    "payslips": ["staff_member_id", "store_id", "contract_id", "period_start_date", "period_end_date", "employment_type",
                 "attendance_start_date", "attendance_end_date", "status", "gross_pay_amount", "total_deduction_amount",
                 "net_pay_amount"],
    "payslip_items": ["payslip_id", "item_category", "payslip_item_master_id", "item_name"],
    "payslip_item_masters": ["item_code", "name", "category", "is_tax_free", "is_system_calculated", "sort_order", "is_active"],
    "payslip_review_reasons": ["payslip_id", "review_reason"],
    "payslip_dispatches": ["payslip_id", "channel", "status", "sent_at"],
    "payslip_logs": ["payslip_id", "log_type", "summary", "changed_at"],
    "notifications": ["notification_target", "template_code", "title", "body"],
    "notification_recipients": ["notification_id"],
    "notification_deliveries": ["notification_recipient_id", "channel"],
    "posts": ["content_type", "title", "body", "status"],
    "post_audiences": ["post_id", "audience_type"],
    "post_attachments": ["post_id", "file_name", "file_type", "size_bytes", "storage_key", "sort_order"],
    "inquiries": ["created_by", "bp_code_id", "inquiry_category_code", "title", "body", "status"],
    "inquiry_replies": ["inquiry_id", "body", "replied_by", "replied_at"],
    "leads": ["contact_name", "industry_code", "phone", "email", "interests", "body", "privacy_agreed_at", "status"],
    "notification_templates": ["template_code", "template_name", "channel", "body", "variables", "is_active", "updated_at"],
    "notification_template_histories": ["notification_template_id", "template_code", "template_name", "channel", "body", "variables",
                                        "is_active", "changed_by", "changed_at"],
    "staff_member_retirement_logs": ["staff_member_id", "action", "retired_date", "processed_by", "processed_at"],
    "alimtalk_send_logs": ["template_code", "kakao_template_code", "to_phone", "body", "result", "reference_key", "sent_at"],
    "inquiry_attachments": ["inquiry_id", "file_name", "file_type", "size_bytes", "storage_key", "sort_order", "created_at"],
    # 비밀번호 재설정 링크 · 이메일 찾기 시도 (2026-10-08 재영 승인, 노영주 요청 · Plane #172 · #178 · 운영 정책 ACC-19)
    "password_reset_links": ["account_id", "token_hash", "issued_at", "expires_at", "requested_by"],
    "email_find_attempts": ["phone_key", "is_succeeded", "failed_count", "attempted_at"],
    "invitation_code_attempts": ["phone_key", "is_succeeded", "failed_count", "attempted_at"],
    "staff_tax_profile_histories": ["staff_member_id", "field", "account_id", "changed_at"],
    "location_consent_histories": ["location_consent_id", "action", "occurred_at"],
    "bulk_exports": ["bp_code_id", "requested_by", "role_type_code", "store_ids", "scope_key", "status", "staff_count",
                     "staff_member_ids", "file_name", "attempt_count", "requested_at"],
    "bulk_export_download_logs": ["bulk_export_id", "downloaded_by", "downloaded_at"],
}

# 고유 제약: (테이블, 컬럼들, 조건 또는 None, 설명)
UNIQUES = [
    ("accounts", ["email"], None, "로그인 아이디 — 탈퇴 처리 방식이 정해지면 조건을 붙인다"),
    ("accounts", ["connecting_information"], None, "동일인 한 계정"),
    ("auth_sessions", ["refresh_token_hash"], None, "갱신 토큰 한 행"),
    ("invitations", ["invitation_token"], '"invitation_token" IS NOT NULL', "토큰은 가입 초대·재초대만"),
    ("location_consents", ["account_id"], '"withdrawn_at" IS NULL', "철회하지 않은 동의는 계정당 하나"),
    ("payslips", ["staff_member_id", "period_start_date", "period_end_date"], None, "같은 기간 중복 생성 차단"),
    ("payslip_item_masters", ["item_code"], None, "항목 코드 (2026-10-07 재영)"),
    ("password_reset_links", ["token_hash"], None, "링크는 토큰 해시로 찾는다"),
    ("post_attachments", ["post_id", "sort_order"], '"is_deleted" = false',
     "공지 하나에 지우지 않은 첨부의 자리 하나 — 자리 1~5 CHECK 와 함께 공지당 5개를 DB 가 막는다 (WHALEERP-272)"),
    ("inquiry_attachments", ["inquiry_id", "sort_order"], None,
     "문의 하나에 순서 하나 — 순서 1~5 CHECK 와 함께 문의당 5개를 DB 가 막는다 (운영 정책 CNT-18)"),
    ("payslip_review_reasons", ["payslip_id", "review_reason"], None, "명세서 한 장에 같은 사유 한 건"),
    ("contract_documents", ["contract_id", "kind", "sent_at"], "\"kind\" IN ('SENT_ORIGINAL', 'SIGNED_COPY')",
     "발송마다 보낸 원본 한 장, 계약마다 처리 완료본 한 장 — 함께 만들어도 하나만 남는다 (WHALEERP-131, 2026-10-29 김민식)"),
    ("bulk_exports", ["bp_code_id", "scope_key"], "\"status\" IN ('PENDING', 'PROCESSING')",
     "같은 BP · 같은 범위는 만드는 중인 요청이 하나뿐 — scope_key 는 md5 로 묶는다(KEY_EXPR)"),
    ("notifications", ["dedupe_key"], '"dedupe_key" IS NOT NULL', "같은 사건·수신자 1회"),
    ("notification_templates", ["template_code"], None, "화면·로그·문의 대응에서 템플릿 하나를 가리키는 코드 (2026-10-07 재영)"),
    ("alimtalk_send_logs", ["reference_key"], None, "결과 리포트의 REFKEY 로 이력 한 행을 찾는다 (PR #6 팀 리뷰)"),
]
# 고유 인덱스 이름이 63바이트를 넘을 때만 따로 정한다(넘으면 PostgreSQL 이 오류 없이 자른다). 기본은 {table}_{cols}_key.
KEY_NAMES = {("payslip_items", ("payslip_id", "payslip_item_master_id", "bonus_type_code")): "payslip_items_payslip_id_master_id_bonus_type_code_key"}
# 고유 인덱스에서 칸 대신 식으로 거는 것 (테이블, 칸) → 식. 길어질 수 있는 키를 btree 한 행 한도(약 2.7KB) 아래로 묶는다 —
# 일괄 저장 범위 키는 점포 수만큼 길어진다(전체 점포면 수백 개).
KEY_EXPR = {("bulk_exports", "scope_key"): 'md5("scope_key")'}


def key_name(table, cols):
    return KEY_NAMES.get((table, tuple(cols)), f"{table}_{'_'.join(cols)}_key")


UNIQUES_NND = [
    ("post_audiences", ["post_id", "audience_type", "service_code"], 'true',
     "게시물마다 대상 한 번. 부가서비스가 아닌 대상(service_code NULL)끼리도 겹치지 않게 NULLS NOT DISTINCT"),
    ("payslip_items", ["payslip_id", "payslip_item_master_id", "bonus_type_code"], 'true',
     "명세서 한 장에 같은 항목 한 줄, 상여만 종류마다 한 줄 — 종류 없는 줄(NULL)끼리도 겹치지 않게 NULLS NOT DISTINCT (WHALEERP-796)"),
]

# CHECK 제약: (테이블, 이름 접미, 식)
CHECKS = [
    ("accounts", "email_lower", "\"email\" = lower(\"email\")"),
    ("accounts", "phone_format", "\"phone\" ~ '^[0-9]{10,11}$'"),
    ("accounts", "failed_login_count_nonnegative", "\"failed_login_count\" >= 0"),
    # 직원 앱 회원 탈퇴(WHALEERP-770) — 탈퇴한 계정만 개인정보 칸을 비운다. 계정 행은 직원 레코드 연결 때문에 남는다
    ("accounts", "personal_required_unless_withdrawn", "\"status\" = 'WITHDRAWN' OR (\"email\" IS NOT NULL AND \"password_hash\" IS NOT NULL AND \"real_name\" IS NOT NULL AND \"birth_date\" IS NOT NULL AND \"phone\" IS NOT NULL)"),
    # 본사 제공 동의(계정) — 동의 중이면 버전 · 동의 시각이 있고 철회 시각은 없다. 동의 안 함이면 셋 다 없거나(동의한 적 없음)
    # 셋 다 있다(철회함). 철회 시각은 동의 시각 뒤다 (#137, 2026-10-20 계정으로 옮김)
    ("accounts", "hq_sharing_consent_fields", "NOT \"is_hq_sharing_consented\" OR (\"hq_sharing_consent_version\" IS NOT NULL AND \"hq_sharing_agreed_at\" IS NOT NULL AND \"hq_sharing_withdrawn_at\" IS NULL)"),
    ("accounts", "hq_sharing_not_consented_fields", "\"is_hq_sharing_consented\" OR (\"hq_sharing_consent_version\" IS NULL AND \"hq_sharing_agreed_at\" IS NULL AND \"hq_sharing_withdrawn_at\" IS NULL) OR (\"hq_sharing_consent_version\" IS NOT NULL AND \"hq_sharing_agreed_at\" IS NOT NULL AND \"hq_sharing_withdrawn_at\" IS NOT NULL)"),
    ("accounts", "hq_sharing_withdrawn_after_agreed", "\"hq_sharing_withdrawn_at\" IS NULL OR (\"hq_sharing_agreed_at\" IS NOT NULL AND \"hq_sharing_withdrawn_at\" >= \"hq_sharing_agreed_at\")"),
    ("password_reset_pins", "attempt_count_range", "\"attempt_count\" BETWEEN 0 AND 5"),
    # 이메일 변경 핀 (WHALEERP-191, 2026-10-20 노영주) — 재설정 핀과 같은 5회, 새 이메일은 계정 이메일처럼 소문자
    ("email_change_pins", "attempt_count_range", "\"attempt_count\" BETWEEN 0 AND 5"),
    ("email_change_pins", "new_email_lower", "\"new_email\" = lower(\"new_email\")"),
    ("email_change_pins", "expires_after_issued", "\"expires_at\" > \"issued_at\""),
    ("password_reset_links", "token_hash_format", "\"token_hash\" ~ '^[0-9a-f]{64}$'"),
    ("password_reset_links", "expires_after_issued", "\"expires_at\" > \"issued_at\""),
    ("email_find_attempts", "failed_count_nonnegative", "\"failed_count\" >= 0"),
    ("invitation_code_attempts", "failed_count_nonnegative", "\"failed_count\" >= 0"),
    ("location_access_logs", "provide_fields", "\"action\" <> 'PROVIDE' OR (\"recipient\" IS NOT NULL AND \"purpose\" IS NOT NULL)"),
    # 알림 링크는 관리자 웹 안의 경로만 — 바깥 주소로 보내지 않는다 (NOTIFY-16)
    ("notifications", "link_internal_path", "\"link\" IS NULL OR (\"link\" LIKE '/%' AND \"link\" NOT LIKE '//%' AND \"link\" !~ '[\\\\[:space:]]')"),
    ("staff_members", "phone_format", "\"phone\" ~ '^[0-9]{10,11}$'"),
    ("staff_members", "retired_date_required", "\"employment_status\" <> 'RETIRED' OR \"retired_date\" IS NOT NULL"),
    # 처리 시작 관리자 · 일시는 함께 채우거나 함께 비운다 (Plane #274)
    ("inquiries", "processing_started_pair", "(\"processing_started_by\" IS NULL) = (\"processing_started_at\" IS NULL)"),
    ("leads", "processing_started_pair", "(\"processing_started_by\" IS NULL) = (\"processing_started_at\" IS NULL)"),
    ("invitations", "token_required", "\"invitation_type\" NOT IN ('SIGNUP', 'REINVITE') OR \"invitation_token\" IS NOT NULL"),
    ("contracts", "end_date_after_start", "\"end_date\" IS NULL OR \"end_date\" >= \"start_date\""),
    ("contracts", "start_date_required_when_signed", "\"status\" <> 'SIGNED' OR \"start_date\" IS NOT NULL"),
    ("contracts", "resend_count_nonnegative", "\"resend_count\" >= 0"),
    # 급여액은 시급이다 — 고용 형태와 상관없이 (2026-10-12)
    ("contracts", "wage_amount_positive", "\"wage_amount\" > 0"),
    # 비과세 수당 · 월 근로시간은 0 이상 (2026-10-12)
    ("contracts", "meal_allowance_amount_nonnegative", "\"meal_allowance_amount\" >= 0"),
    ("contracts", "car_allowance_amount_nonnegative", "\"car_allowance_amount\" >= 0"),
    ("contracts", "childcare_allowance_amount_nonnegative", "\"childcare_allowance_amount\" >= 0"),
    ("contracts", "base_hours_nonnegative", "\"base_hours\" >= 0"),
    ("contracts", "monthly_overtime_hours_nonnegative", "\"monthly_overtime_hours\" >= 0"),
    ("contracts", "base_night_hours_nonnegative", "\"base_night_hours\" >= 0"),
    ("contracts", "base_holiday_hours_nonnegative", "\"base_holiday_hours\" >= 0"),
    ("contracts", "monthly_extra_holiday_hours_nonnegative", "\"monthly_extra_holiday_hours\" >= 0"),
    # 31 은 말일로 본다 (운영 정책 CTR-20)
    ("contracts", "pay_day_range", "\"pay_day\" BETWEEN 1 AND 31"),
    # 수습은 1~3개월, 감액률은 0~10% 이고 둘을 함께 채우거나 함께 비운다 (노무사 확인 2026-10-14)
    ("contracts", "probation_months_range", "\"probation_months\" BETWEEN 1 AND 3"),
    ("contracts", "probation_wage_reduction_rate_range", "\"probation_wage_reduction_rate\" BETWEEN 0 AND 10"),
    ("contracts", "probation_pair", "(\"probation_months\" IS NULL) = (\"probation_wage_reduction_rate\" IS NULL)"),
    # 대체한 새 계약은 대체 이유가 있을 때만 — 이유가 NULL 이면 "= 'REPLACED'" 는 UNKNOWN 이라 통과하므로 IS NOT DISTINCT FROM (WHALEERP-786)
    ("contract_status_histories", "replaced_by_requires_reason", "\"replaced_by_contract_id\" IS NULL OR \"end_reason\" IS NOT DISTINCT FROM 'REPLACED'"),
    # 종료 이유는 종료(ENDED)로 바꾼 줄에만 (WHALEERP-786)
    ("contract_status_histories", "end_reason_only_ended", "\"end_reason\" IS NULL OR \"to_status\" = 'ENDED'"),
    # 이력이 속한 계약이 자기 자신으로 대체됐다고 남지 않게 (WHALEERP-786, front #353 PR-Agent)
    ("contract_status_histories", "replaced_by_not_self", "\"replaced_by_contract_id\" IS NULL OR \"replaced_by_contract_id\" <> \"contract_id\""),
    # 근무 시간은 같은 날 안이다 — 자정을 넘는 근무는 1차 목업에 없다
    # 보낸 원본 · 처리 완료본은 어느 발송의 것인지 있어야 고유 제약(contract_id, kind, sent_at)이 한 장으로 막는다 (WHALEERP-131)
    ("contract_documents", "sent_at_for_generated", "\"kind\" NOT IN ('SENT_ORIGINAL', 'SIGNED_COPY') OR \"sent_at\" IS NOT NULL"),
    ("contract_work_days", "end_after_start", "\"end_time\" > \"start_time\""),
    ("contract_work_days", "break_pair", "(\"break_start_time\" IS NULL) = (\"break_end_time\" IS NULL)"),
    ("contract_work_days", "break_within_work",
     "\"break_start_time\" IS NULL OR (\"break_start_time\" >= \"start_time\" AND \"break_end_time\" > \"break_start_time\" AND \"break_end_time\" <= \"end_time\")"),
    # 30분 단위 (운영 정책 CTR-20). time 의 EPOCH 는 자정부터의 초다. NULL 인 휴게는 NULL 이라 통과한다
    ("contract_work_days", "half_hour_unit",
     "EXTRACT(EPOCH FROM \"start_time\")::integer % 1800 = 0 AND EXTRACT(EPOCH FROM \"end_time\")::integer % 1800 = 0"
     " AND (\"break_start_time\" IS NULL OR (EXTRACT(EPOCH FROM \"break_start_time\")::integer % 1800 = 0"
     " AND EXTRACT(EPOCH FROM \"break_end_time\")::integer % 1800 = 0))"),
    ("work_schedules", "end_after_start", "\"end_at\" > \"start_at\""),
    ("work_schedules", "break_minutes_nonnegative", "\"break_minutes\" >= 0"),
    ("attendance_records", "proxy_fields", "\"entry_method\" <> 'PROXY' OR (\"proxy_by\" IS NOT NULL AND \"proxy_reason\" IS NOT NULL)"),
    ("todo_status_histories", "single_actor", "num_nonnulls(\"changed_by\", \"staff_member_id\") <= 1"),
    ("payslips", "period_end_after_start", "\"period_end_date\" >= \"period_start_date\""),
    ("payslips", "attendance_end_after_start", "\"attendance_end_date\" >= \"attendance_start_date\""),
    ("payslips", "net_pay_amount_balance", "\"net_pay_amount\" = \"gross_pay_amount\" - \"total_deduction_amount\""),
    ("notification_recipients", "single_recipient", "num_nonnulls(\"account_id\", \"admin_account_id\") = 1"),
    ("post_audiences", "service_code_required", "(\"audience_type\" = 'ADDON') = (\"service_code\" IS NOT NULL)"),
    ("payslip_item_masters", "item_code_format", "\"item_code\" ~ '^[A-Z][A-Z0-9_]*$'"),
    ("post_attachments", "size_bytes_range", "\"size_bytes\" BETWEEN 1 AND 10485760"),
    ("inquiry_attachments", "size_bytes_range", "\"size_bytes\" BETWEEN 1 AND 10485760"),
    ("inquiry_attachments", "sort_order_range", "\"sort_order\" BETWEEN 1 AND 5"),
    ("post_attachments", "sort_order_range", "\"sort_order\" BETWEEN 1 AND 5"),
    # 수신 설정 묶음은 앱 푸시 템플릿만, 그리고 앱 푸시면 반드시 (직원이 끌 수 있는 단위가 정해져 있어야 한다)
    ("notification_templates", "preference_category_push_only", "(\"channel\" = 'PUSH') = (\"preference_category\" IS NOT NULL)"),
    ("notification_templates", "alimtalk_fields",
     "(\"channel\" = 'ALIMTALK') = (\"kakao_template_code\" IS NOT NULL)"),
    # 제목은 운영 알림·앱 푸시·메일에 필수, 알림톡은 쓰지 않는다 (2026-10-07 재영)
    # 템플릿 코드는 등록 때 「채널 접두 + 유형·용도」로 채워 주지만 운영자가 바꿀 수 있다 (2026-10-07 재영) — 형식만 건다
    ("notification_templates", "template_code_format", "\"template_code\" ~ '^[A-Z][A-Z0-9_]*$'"),
    # 변수 목록은 [{name, label, isRequired, sampleValue}] 배열. 원소 모양 · 이름 규칙(#·중괄호·공백 금지) ·
    # 「본문의 #{변수} ⊆ 목록」은 저장 때 앱이 검사한다. DB 는 배열인지만 본다.
    # 퇴직 처리 이력: 퇴직일에 걸친 계약과 처리 시점 종료일(참고)은 처리(RETIRE) 행에만, 종료일은 계약이 있을 때만
    ("staff_member_retirement_logs", "contract_only_on_retire",
     "\"action\" = 'RETIRE' OR (\"contract_id\" IS NULL AND \"previous_contract_end_date\" IS NULL)"),
    ("staff_member_retirement_logs", "end_date_needs_contract", "\"previous_contract_end_date\" IS NULL OR \"contract_id\" IS NOT NULL"),
    ("notification_templates", "variables_array", "jsonb_typeof(\"variables\") = 'array'"),
    # 기본 문구(되돌리기 원본)는 처음 넣은 40건만 — 본문과 변수 목록은 함께 있거나 함께 없다. 기본 제목은 알림톡이면 비어 있다 (NOTIFY-17)
    ("notification_templates", "defaults_together", "(\"default_body\" IS NULL) = (\"default_variables\" IS NULL) AND (\"default_body\" IS NOT NULL OR \"default_title\" IS NULL)"),
    ("notification_templates", "default_variables_array", "\"default_variables\" IS NULL OR jsonb_typeof(\"default_variables\") = 'array'"),
    ("notification_template_histories", "variables_array", "jsonb_typeof(\"variables\") = 'array'"),
    ("notification_templates", "title_by_channel", "(\"channel\" = 'ALIMTALK') = (\"title\" IS NULL)"),
    # 알림톡 발송 이력: 숫자만 남긴 휴대폰 번호, 관련 업무는 유형과 ID 를 함께만
    ("alimtalk_send_logs", "to_phone_format", "\"to_phone\" ~ '^01[0-9]{8,9}$'"),
    ("alimtalk_send_logs", "related_pair", "num_nonnulls(\"related_type\", \"related_id\") <> 1"),
    ("posts", "publish_end_after_start", "\"publish_end_date\" IS NULL OR \"publish_end_date\" >= \"publish_start_date\""),
    # 직원 자료 일괄 저장 (WHALEERP-336) — 요청은 BP 마스터 · 가맹마스터만, 범위는 비지 않고, 상태마다 있어야 하는 시각
    ("bulk_exports", "role_type_code_check", "\"role_type_code\" IN ('BM', 'FM')"),
    ("bulk_exports", "store_ids_not_empty", "cardinality(\"store_ids\") > 0"),
    ("bulk_exports", "counts_nonnegative", "\"staff_count\" >= 0 AND \"attempt_count\" >= 0 AND (\"file_size\" IS NULL OR \"file_size\" >= 0)"),
    ("bulk_exports", "started_when_processing", "\"status\" <> 'PROCESSING' OR \"started_at\" IS NOT NULL"),
    ("bulk_exports", "completed_when_succeeded", "\"status\" <> 'SUCCEEDED' OR (\"completed_at\" IS NOT NULL AND \"expires_at\" IS NOT NULL)"),
]

# 겹침 금지 (btree_gist 필요)
EXCLUDES = [
    ("work_schedules", "no_overlap",
     "USING gist (\"staff_member_id\" WITH =, tstzrange(\"start_at\", \"end_at\") WITH &&) WHERE (NOT \"is_deleted\")",
     "같은 직원의 근무스케줄은 겹치지 않는다"),
]

# 조회용 인덱스. 고유 제약이 앞머리를 덮으면 두지 않는다.
INDEXES = [
    ("identity_verifications", ["account_id"]), ("auth_sessions", ["account_id"]),
    ("account_change_histories", ["account_id", "changed_at"]), ("login_histories", ["account_id", "attempted_at"]),
    ("password_reset_pins", ["account_id"]), ("location_access_logs", ["account_id", "occurred_at"]),
    ("email_change_pins", ["account_id"]),
    ("staff_members", ["store_id"]), ("staff_members", ["account_id"]),
    # 직원 상세 재직 이력이 이후 재입사 레코드를 찾는다 (WHALEERP-615)
    ("staff_members", ["previous_staff_member_id"]),
    ("invitations", ["staff_member_id"]), ("invitations", ["invitation_code_hash"]), ("link_holds", ["invitation_id"]),
    ("contracts", ["staff_member_id"]), ("contracts", ["store_id", "status"]),
    ("contract_documents", ["contract_id"]), ("contract_status_histories", ["contract_id", "changed_at"]),
    ("work_schedules", ["store_id", "start_at"]), ("work_schedule_histories", ["work_schedule_id", "changed_at"]),
    ("attendance_records", ["staff_member_id", "recorded_at"]), ("attendance_records", ["store_id", "recorded_at"]),
    ("attendance_corrections", ["attendance_record_id"]),
    ("todos", ["store_id", "due_date"]), ("todo_assignees", ["staff_member_id"]),
    ("todo_status_histories", ["todo_id", "changed_at"]),
    ("payslips", ["store_id", "period_start_date"]), ("payslip_dispatches", ["payslip_id"]),
    ("payslip_logs", ["payslip_id", "changed_at"]),
    ("notification_recipients", ["account_id"]), ("notification_recipients", ["admin_account_id"]),
    ("notification_recipients", ["notification_id"]), ("notification_deliveries", ["notification_recipient_id"]),
    # 도입문의를 지우거나 1년 뒤 파기할 때 그 도입문의를 가리키는 알림을 찾는다(외래키 없는 다형 참조, CNT-11).
    ("notifications", ["related_type", "related_id"]),
    # changed_at 까지 넣으면 이름이 71바이트로 63바이트 한도를 넘는다. 템플릿 하나의 이력은 많지 않아 앞 열로 충분하다.
    ("notification_template_histories", ["notification_template_id"]),
    ("staff_member_retirement_logs", ["staff_member_id", "processed_at"]),
    # 근로계약을 가리키는 외래키 칸 — 퇴직자 근로계약 파기의 외래키 검사 · 잠금이 표 전체를 훑지 않게(WHALEERP-645).
    ("payslips", ["contract_id"]),
    ("work_schedules", ["source_contract_id"]),
    ("contracts", ["previous_contract_id"]),
    ("staff_member_retirement_logs", ["contract_id"]),
    ("contract_status_histories", ["replaced_by_contract_id"]),
    ("password_reset_links", ["account_id"]), ("email_find_attempts", ["phone_key", "attempted_at"]),
    ("invitation_code_attempts", ["phone_key", "attempted_at"]),
    ("staff_tax_profile_histories", ["staff_member_id", "changed_at"]),
    ("location_consent_histories", ["location_consent_id", "occurred_at"]),
    ("alimtalk_send_logs", ["related_type", "related_id"]), ("alimtalk_send_logs", ["to_phone", "sent_at"]),
    # 결과 리포트를 메시지 키로 맞출 때. 비즈뿌리오가 고유를 보장한다는 문서가 없어 고유로 두지 않는다 —
    # 겹치면 이력 INSERT 가 실패해 행이 빠진다.
    ("alimtalk_send_logs", ["message_key"]),
    ("post_attachments", ["post_id"]), ("inquiries", ["bp_code_id"]), ("inquiry_replies", ["inquiry_id"]),
    # 접수 확인 메일의 서비스 전체 시간당 상한이 최근 1시간 도입문의를 센다(api #50 리뷰).
    ("leads", ["created_at"]),
    # 일괄 저장 목록(BP · 권한 유형 · 최근 순)과 배치가 대기 요청을 집는 순서
    ("bulk_exports", ["bp_code_id", "role_type_code", "requested_at"]), ("bulk_exports", ["status", "requested_at"]),
    ("bulk_export_download_logs", ["bulk_export_id"]),
]

# 지우지 않는 기록 — is_deleted 를 두면 안 되는 테이블 (네이밍 규칙 삭제 표시)
HISTORY_LIKE = ("_histories", "_logs")
