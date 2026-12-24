---
type: API
title: Work schedules
description: 관리자 웹 근무스케줄 관리(/work-schedules, MN000010)의 주간 · 월간 조회, 등록 · 일괄 등록 · 지난 주 복사 · 수정 · 삭제 · 변경 이력, 3년 보존 뒤 파기 배치와 등록에 필요한 직원 선택지 · 계약 기본값 — 근무일 + 30분 단위 시각, 자정 넘김, 같은 직원 레코드 겹침 409(EXCLUDE), 근무일 기준 계약 기간 · 가입 · 퇴직일 판정, 변경 이력, 직원 근무 앱 월 달력 조회(/me/work-schedules).
tags: [work-schedule, admin, staff-app]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-24T07:17:00Z }
sources:
  - id: service
    resource: ../../src/work-schedules/work-schedules.service.ts
    title: WorkSchedulesService — 선택지 · 기본값 · 등록 · 수정 · 삭제
    last_modified: 2026-12-08T07:18:14Z
  - id: rules
    resource: ../../src/work-schedules/work-schedule-rules.ts
    title: 근무일 + 시각 → 순간, 근무일 계산, 계약 휴게 → 분, 기간 안 계약 구간(contractSpans)
    last_modified: 2026-12-03T01:30:00Z
  - id: my-controller
    resource: ../../src/work-schedules/my-work-schedules.controller.ts
    title: /me/work-schedules — 직원 앱 월 달력(#205)
    last_modified: 2026-11-09T07:55:00Z
  - id: controller
    resource: ../../src/work-schedules/work-schedules.controller.ts
    title: /work-schedules
    last_modified: 2026-12-04T03:00:00Z
  - id: notice
    resource: ../../src/work-schedules/work-schedule-notice.ts
    title: 저장 알림 — 직원 알림 · 앱 푸시 발송 대기(#201)
    last_modified: 2026-12-04T03:00:00Z
  - id: purge
    resource: ../../src/work-schedules/work-schedule-purge.ts
    title: 3년 보존 뒤 파기 배치 work-schedule-purge(#609)
    last_modified: 2026-11-03T05:30:00Z
  - id: plan
    resource: ../../docs/plans/2026-10-21-work-schedules.md
    title: 근무스케줄 API 계획 (#198, 2026-10-21 재영 결정 1~10 · Q1~Q3)
    last_modified: 2026-12-04T03:00:00Z
---

# What it is

근무스케줄 관리 (#198). One controller, menu `/work-schedules` (MN000010).[^controller]
저장할 때마다 그 직원에게 저장 알림을 한 번 만든다(#201, 아래 「Notice」).[^notice]

| Route | Permission | What |
|---|---|---|
| `GET /work-schedules?storeId=&from=&to=` | read | 주간 · 월간 보기(42일 이하) — `{ staff, items, days }`, 아래 「List」 |
| `GET /work-schedules/histories?storeId=&from=&to=&staffMemberId=&page=&pageSize=` | read | 변경 이력(#608) `{ items, total }`, 아래 「History」 |
| `GET /work-schedules/assignable-staff?storeId=&workDate=&toDate=` | create | 그 근무일(`toDate` 를 주면 기간 안 하루라도)에 받을 수 있는 직원(아래), 이름순 `{ items: { staffMemberId, name, phoneLast4, jobTitle, contracts: { fromDate, toDate, workDays: { weekday, startTime, endTime, breakMinutes }[] }[] }[] }` — `contracts` 는 날마다 덮는 계약의 구간(WHALEERP-787), 아래 「Range」 |
| `GET /work-schedules/defaults?staffMemberId=&workDate=` | create or update | 근무일을 덮는 계약의 그 요일 `contract_work_days` → `{ startTime, endTime, breakMinutes }`, 계약 근무일이 아니면 셋 다 null |
| `POST /work-schedules/bulk` | create | 일괄 등록(#199) `{ workDate, rows[1~100] }` → `{ created, failed[{ index, staffMemberId, statusCode, code, message }] }`, 아래 「Bulk」 |
| `POST /work-schedules/range` | create | 기간 등록(WHALEERP-730) `{ fromDate, toDate, rows[1~100]{ …일괄 줄, weekdays[0~6], fromDate?, toDate? } }` → `{ created, failed[{ index, workDate, staffMemberId, statusCode, code, message }] }`, 아래 「Range」 |
| `GET · POST /work-schedules/copy-last-week` | create | 지난 주 복사 미리보기 · 복사(#200 · #204), 아래 「Copy last week」 |
| `POST /work-schedules` | create | `{ staffMemberId, workDate, startTime, endTime, breakMinutes }` → 201 근무스케줄 |
| `PATCH /work-schedules/:id` | update | 근무일 · 시각 · 휴게를 모두 다시 보낸다. 직원은 못 바꾼다 |
| `DELETE /work-schedules/:id` | delete | `is_deleted`. 계약 · 퇴직 조건을 보지 않는다 |
| `GET /work-schedules/:id/range?fromDate=&toDate=&weekdays=1,3` | update or delete | 기간 수정 · 삭제의 대상 건수 `{ count }`(WHALEERP-791), 아래 「Range edit」 |
| `PATCH /work-schedules/:id/range` | update | 기간 수정 `{ fromDate, toDate, weekdays, startTime, endTime, breakMinutes }` → `{ updated, skipped[{ workDate, statusCode, code, message }] }` |
| `DELETE /work-schedules/:id/range?fromDate=&toDate=&weekdays=` | delete | 기간 삭제 → `{ deleted: id[] }` |

**The BP is the tab's BP (2026-11-05 재영).** All routes take `@TargetBp()`; `scopeOf(id, bp)` resolves the stores
through `targetStores`. A 플랫폼 계정 works on every store of the customer BP picked in `X-Bp-Code-Id`; BP · 가맹 accounts
are unchanged. Without the header a 플랫폼 계정 gets 400 「근무스케줄을 볼 BP 를 골라 주세요.」(`WORK_SCHEDULE_BP_NOT_CHOSEN`) on
every route — they all go through `scopeOf` — before the scope is read. 직원 상세's 근무스케줄 표
(`/staff-members/:id/work-schedules`) is 직원-level and stays 404 ([staff members](/api/staff-members.md)). e2e
`work-schedules` pins it.

# Time

시각은 한국 시각 `HH:mm`, 30분 단위만(00분 · 30분, 2026-10-21 재영). 종료는 `24:00` 도 받는다.[^rules]
종료가 시작보다 이르거나 같으면 다음 날이다(자정 넘김) — 그래서 한 건은 24시간보다 짧고 `09:00`→`09:00` · `00:00`→`24:00` 은 400.
**근무일은 늘 시작 일시의 한국 날짜다.** 계약 기간 · 퇴직일 판정이 이것을 쓰고, 조회의 주 집계 · 월 달력도 이것을 써야 한다(결정 1).
응답의 `endTime` 은 자정에 끝나면 `00:00` 이라, 화면은 「종료가 시작보다 이르면 다음 날」로 읽는다.
휴게는 분이고 0 이상 · 근무 길이 미만만 본다(단위 없음). 계약의 휴게 시작 · 종료는 길이로 바꿔 기본값에 쓴다.

# Who can get a schedule on a date

`schedulable(workDate)` — 선택지 · 등록 · 수정이 같은 판정을 쓴다:[^service]

- 가입 완료(`join_status = JOINED`). 종이 계약으로 체결 완료여도 가입 전이면 400 `WORK_SCHEDULE_NOT_JOINED`(TO-DO 와 같다, 2026-10-21 재영).
- 근무일을 덮는 체결 완료 계약(`start_date <= 근무일`, `end_date` 가 비었거나 `>=`). 「체결 완료」는 한 번이라도 체결된 계약이다 — 지금 `SIGNED` 이거나, `ENDED` 이면서 상태 이력에 `SIGNED` 로 가거나 `SIGNED` 에서 나온 줄이 있는 것(대체 · 만료 · 퇴직 확정으로 끝난 계약, 운영 정책 PAY-11 v181 · 2026-10-21 재영 A안). 「`SIGNED` 에서 나온 줄」은 체결 이력 없이 넣은 옛 체결 완료를 위한 것이다 — 퇴직 확정(WHALEERP-820)이 그런 계약을 닫아도 재직 중 날짜를 계속 덮는다. `SIGNED_ONCE` 와 달리 처리 주체를 보지 않는다 — 대체 · 바로잡기로 닫힌 계약도 닫힌 날까지 덮는 기준 그대로다. 날인 전에 끝난 계약은 넣지 않는다. 종료일이 비면 체결 완료는 기간의 정함이 없고, 종료된 계약은 종료 처리한 날(`ENDED` 로 바뀐 이력 시각의 한국 날짜)이 끝이다(PAY-11 v182 — where 로는 「그 시각 ≥ 근무일 한국 0시」). 없으면 400 `WORK_SCHEDULE_NO_CONTRACT`. 그 계약이 `source_contract_id` 로 한 번 남는다(STAFF-14).
- 퇴직일이 있으면 근무일 ≤ 퇴직일. 넘으면 400 `WORK_SCHEDULE_AFTER_RETIREMENT`(CTR-24). 이미 퇴직한 직원도 재직 중이던 지난 날짜는 받는다 — 지난 날짜도 경고 없이 고친다(결정 9).
- 근무지 점포가 폐점(`CLOSED`)이면 400 `WORK_SCHEDULE_STORE_CLOSED`(WHALEERP-614), 미운영(`NOT_OPERATING`)이면 400
  `WORK_SCHEDULE_STORE_NOT_OPERATING` 「미운영 점포는 근무스케줄을 등록할 수 없습니다.」(WHALEERP-723, 2026-11-19 사용자 결정) — 등록 · 일괄 ·
  지난 주 복사(미리보기 포함)만 막고, 이미 있는 근무스케줄의 조회 · 이력 · 수정 · 삭제는 된다. 점포 선택지에는 그대로 보인다(지난 이력 조회).
  한 건 등록 · 복사(미리보기 · 적용)는 요청이 400 이고, 일괄 · 기간 등록은 다른 규칙처럼 요청은 201 이고 그 줄이 `failed[]` 에
  `statusCode: 400` · 같은 `code` 로 담긴다. 복사 중 점포가 바뀌면 날마다 빼지 않고 복사 전체가 400 이다. 점포 행은 잠그지 않는다 — 검사 직후
  상태가 바뀌는 경쟁은 폐점과 같은 수준으로 받아들인다(근로계약 날인처럼 점포 행 잠금으로 폐점 · 재발송과 교착하지 않게).
  판정은 점포 상태 하나다(`assertStoreOpen`) — 근로계약의 운영 기준(사업주 정보 있음)과 달리 사업주 정보는 보지 않는다.
- 본사 계정(BM · BA)이 가맹 점포를 보면 본사 제공 동의한 직원만. 선택지에서 빠지고 등록은 400, 그 직원의 근무스케줄 수정 · 삭제는 404(ATT-30). 폐점한 가맹 점포는 동의한 직원도 없는 것으로 본다(ATT-30 v227 — 선택지 · 변경 이력은 `hiddenStoreStaffWhere`).
- 업무 범위 밖 점포 · 직원 · 근무스케줄은 404. 직원 앱 토큰은 메뉴 권한 가드가 403. 매핑으로 점포 하나만 관리하는 가맹관리자로 e2e 에 고정했다(#206) — 본사 역할(BM · BA)로 보면 범위 밖 점포를 「유형 모름」으로 한 번 더 가려 404 가 나므로, 범위 필터가 빠져도 시험이 통과한다. 범위 필터를 시험하려면 가림이 없는 가맹 역할을 쓴다.

# List

`GET /work-schedules` 은 날마다 「받을 수 있는 직원」(`schedulable`)을 같은 판정으로 찾는다 — 등록과 화면 행이 어긋나지 않게.[^service]

- `staff`: 기간 안 하루라도 받을 수 있는 직원, 이름순. `schedulableDates` 로 화면이 날마다 행을 둘지 가른다(STAFF-29, 휴무도 행은 있다). 본사 계정이 가맹 점포를 보면 동의 없는 직원은 `isMasked: true` 에 ID · 이름 · 번호 · 직무 · 고용 형태 null(화면은 행 key 를 순번으로), 뒤에 두고 그 안은 받을 수 있는 날짜순(결정 7 · ATT-30, Q5) — 이름순이면 명단을 아는 사람이 자리로 누구인지 맞춘다.
- `items`: 그 직원이 그날 받을 수 있는 근무스케줄만(Q6 — 계약이 끝나 행이 없는 날의 근무스케줄은 내지 않는다). 가린 직원 것은 없다.
- `days`: `headcount` 는 근무일(시작한 날)에 근무스케줄이 있는 직원 수, `coverage` 는 한국 00:00 부터 30분 칸 48개의 근무 중 인원. 둘 다 가린 직원을 센다. **자정을 넘는 근무는 다음 날 새벽 칸에도 센다**(Q4, 2026-10-21 재영) — 그래서 첫날 새벽을 채우려고 판정 · 읽기를 기간 하루 앞에서 시작하고, 그 하루는 행 · 항목에 넣지 않는다. 공백(그날 첫 근무 시작~마지막 근무 종료 사이 0 칸)은 화면이 `coverage` 로 그린다.
- ponytail: 날마다 쿼리 한 번(전날 포함 최대 43번), **차례로** — `Promise.all` 로 던지면 월간 조회 하나가 연결 풀을 다 잡아 다른 요청이 P2024 로 500 이 된다. 느려지면 계약 · 이력을 한 번 읽어 판정한다 — 그때도 `contractCovers` 와 같은 결과여야 한다.

# History

`GET /work-schedules/histories` 는 그 점포 근무스케줄의 `work_schedule_histories` 를 새것부터(변경 일시 · ID 내림차순) 페이지로 준다(#608).[^service]

- 기간 `from` · `to` 는 **변경 일시의 한국 날짜**(포함, Q11), 끝이 시작보다 앞이면 400. `pageSize` 20 · 50 · 100(기본 20). 직원 필터가 그 점포 직원이 아니면 404.
- 한 줄: 변경 유형 · 일시 · 주체(`{ adminAccountId, name }` — `adminNames`, 퇴직 처리가 지운 것은 처리한 관리자) · 직원 · `before` · `after`(`{ workDate, startTime, endTime, breakMinutes }`, 등록은 before null, 삭제는 after null). 이력 JSON 모양이 다르면 그 쪽만 null — 옛 데이터가 목록을 500 으로 만들지 않게.
- 본사 계정이 가맹 점포를 보면 동의 없는 직원의 이력은 **줄째로 빼고 `total` 에도 넣지 않는다**, 그 직원을 필터로 고르면 404(Q12, 2026-10-21 재영). 근무스케줄 화면은 가린 행을 보이지만(ATT-30 A안) 이력은 가려도 근무 시각이 드러나서다.

# Overlap

같은 직원 레코드의 지우지 않은 근무스케줄끼리만 막는다 — 직원 레코드가 점포마다 따로라 「같은 점포 · 같은 직원」과 같다(결정 3). 다른 점포와의 겹침은 어디서도 막지 않는다 — 계약 단계의 검사(`WORK_TIME_OVERLAP`)도 뺐다(WHALEERP-797, 2026-12-04). 한 사람이 두 점포에 동시에 출근하는 것은 직원 앱의 열린 출근(계정 단위)이 막는다.
서버가 먼저 `start < 상대 end AND end > 상대 start` 로 찾아 409 `WORK_SCHEDULE_OVERLAP` 을 주고, 동시 저장은 DB 의 `work_schedules_no_overlap`(EXCLUDE, `tstzrange [)`)이 막아 오류 메시지의 제약 이름으로 같은 409 로 바꾼다. 맞닿는 근무(13:00 끝 · 13:00 시작)와 쪼갠 근무는 받는다.

# Bulk

`POST /work-schedules/bulk` 는 근무일 하나에 직원별 줄(직원 · 시작 · 종료 · 휴게)이다. 화면이 줄마다 계약 값으로 미리 채워 보내고 서버는 받은 값을 그대로 저장한다(#199, 2026-10-08 재영).[^service]

- 줄마다 한 건 등록과 같은 규칙 · 같은 잠금으로 **따로** 저장한다(줄마다 트랜잭션). 업무 규칙(400 · 404 · 409)에 걸린 줄은 `failed` 에 넣고 나머지는 저장한다. 예상 못 한 오류(트랜잭션 시간 초과 · 연결 등)도 그 줄만 `failed`(500, `WORK_SCHEDULE_SAVE_FAILED`)로 남기고 다음 줄로 간다 — 던지면 앞 줄은 저장됐는데 알림이 빠지고, 화면이 다시 보내면 저장된 줄이 겹침 409 로 보인다(api 리뷰). 그래서 `created` · `failed` 는 늘 실제 저장과 같다.
- 예상 못 한 오류가 연달아 3번(`SAVE_FAILURE_LIMIT`) 나면(DB 연결 장애 등) 남은 줄 · 날은 시도하지 않고 같은 실패(500 `WORK_SCHEDULE_SAVE_FAILED`)로 채워 바로 응답한다 — 기간 등록 500건을 하나씩 다시 시도하며 요청을 오래 붙잡지 않게(WHALEERP-731, 재영 리뷰). 같은 직원 행의 잠금 시간 초과가 이어져도 같다. 저장에 성공하거나 업무 규칙 · 입력(400 · 404 · 409)으로 거절되면 다시 센다. 이미 저장한 건의 알림은 그대로 나간다. 로그 `work schedule bulk|range STOPPED after 3 unexpected failures in a row`.
- 줄 형식(시각 30분 단위 · 줄 수 1~100 · 근무일)이 틀리면 DTO 가 요청 전체를 400 으로 막는다 — 아무 줄도 저장하지 않는다.
- 줄 순서대로 저장하므로 같은 직원의 겹치는 두 줄은 뒤 줄이 409 다. 겹치지 않으면 쪼갠 근무로 둘 다 저장한다.
- 알림은 다 저장한 뒤 바뀐 직원마다 한 번이다 — 같은 직원의 여러 줄은 알림 하나에 「…, …」로 묶는다(#201). 알림이 실패해도 저장은 되돌리지 않고 `work schedule notice FAILED` 로그만.

# Range

`POST /work-schedules/range` 는 시작일 ~ 종료일 안에서 직원별 줄마다 그 줄의 요일 · 구간에 해당하는 날에 한 건씩 만든다(WHALEERP-730, 2026-11-17 재영 — 근무일을 하루씩 넣으면 반복이 많고 저장마다 알림 메일이 따로 갔다 · 요일을 줄마다 WHALEERP-787, 2026-12-03 재영 — 공통 요일 한 줄이면 평일 직원과 주말 직원을 함께 넣을 때 한쪽에 계약에 없는 요일이 들어갔다).[^service]

- 기간은 최대 92일(`RANGE_MAX_DAYS`). 줄마다 요일 0(일) ~ 6(토) 1~7개와 선택 구간 `fromDate · toDate`(기간 안, 없으면 기간 전체)를 받는다. 휴일(BP 휴일 · 공휴일)도 기간에 든다 — 쉬는 날은 관리자가 요일로 뺀다.
- 화면은 직원을 고르면 직원 목록의 `contracts`(날마다 그날을 덮는 체결 완료 계약 — 시작일이 늦은 계약, 한 건 등록의 `staffFor` 와 같다 — 을 이어지는 날끼리 묶어 기간 안으로 자른 구간, `contractSpans`)로 줄을 채운다. 구간마다 계약 근무일을 (시작 · 종료 · 휴게)가 같은 것끼리 묶어 한 줄로 보내므로, 계약이 기간 안에서 바뀐 직원은 바뀐 날부터 새 계약의 요일 · 시간으로 들어간다. 퇴직일 뒤 · 계약 없는 날은 구간에 들지 않는다. 종료된 계약의 끝은 `contractCovers` 와 같다(종료일, 없으면 종료 처리한 날).
- 줄의 구간이 기간을 벗어나거나, 같은 직원의 줄끼리 같은 날이 겹치면(구간과 요일이 함께 겹침) 400 — 「같은 직원의 줄끼리 같은 날이 겹칩니다.」. 기간 등록에서 같은 직원이 여러 줄이면 쪼갠 근무가 아니라 요일 · 구간이 다른 줄이다(쪼갠 근무는 하루 등록 · 일괄 등록으로 넣는다).
- 종료일이 앞서거나 92일을 넘거나 날이 하나도 없는 줄이 있거나(다른 줄에 날이 있어도 그 줄만 빠지지 않게), 줄마다 그 줄에 해당하는 날 수를 더한 합이 500건(`RANGE_MAX_ITEMS` — 한 건마다 트랜잭션이라 프록시 · 화면 시간 초과보다 확실히 짧게, 직원 5명 × 92일 · 10명 × 50일)을 넘으면 400 — 아무것도 저장하지 않는다.
- BP 를 고르지 않았으면 기간을 보기 전에 400(다른 경로와 같다). 걸린 시간은 `work schedule range … in Nms` 로그로 남긴다 — 한 건마다 트랜잭션이라 건수만큼 오래 걸린다(상한을 실제 시간으로 맞출 때 본다).
- 저장은 일괄 등록과 같은 `insertEach` 다 — 한 건마다 따로, 근무일 순 · 줄 순. 넣을 수 없는 날(계약 없음 · 가입 전 · 퇴직일 뒤 · 겹침 등)은 건너뛰어 `failed` 에 그 근무일(`workDate`)과 함께 넣고 나머지는 저장한다. 예상 못 한 저장 오류(500 `WORK_SCHEDULE_SAVE_FAILED`)의 안내는 「잠시 뒤 그날만 다시 등록해 주세요」다 — 기간 화면에는 줄만 다시 보내는 길이 없다(일괄 등록은 「이 줄만 다시 시도」, 재영 리뷰).
- 알림은 다 저장한 뒤 직원마다 한 번이고, 하나하나 적지 않고 「11월 17일(화)~11월 21일(토) 근무 3건 추가」로 묶는다(`rangeText` — 그 직원에게 실제로 생긴 첫 날 ~ 마지막 날, 하루뿐이면 날짜 하나). 메일도 직원마다 한 통, 기다리지 않는다.

# Range edit

수정 패널에서 고른 근무스케줄(`:id`)을 기준으로, 그 직원 레코드의 근무스케줄 여러 건을 한 번에 고치거나 지운다(WHALEERP-791, 2026-12-03 재영).[^service]

- 대상: 기준 근무스케줄의 직원 레코드(한 직원 단위만)의 지우지 않은 근무스케줄 가운데 근무일(시작 일시의 한국 날짜)이 `fromDate ~ toDate` 안이고 `weekdays`(0~6, 쿼리는 `1,3` 이나 반복 `weekdays=1&weekdays=3`, 한 자리 숫자가 아니면 400)에 드는 것(`rangeTargets`). 기준이 범위 밖 · 본사에게 가려지면 404(한 건 수정 · 삭제와 같다). 기간은 92일까지, 요일 없음 · 종료일이 앞섬은 400.
- `GET …/range` 는 건수만 센다 — 500건을 넘어도 그대로 세어 화면이 「기간을 나누면 저장된다」고 보인다. `PATCH` · `DELETE` 는 직원 행을 잠근 뒤 다시 세어 500건을 넘으면 400 `WORK_SCHEDULE_RANGE_TOO_MANY`(아무것도 바꾸지 않음).
- 기간 수정: 대상마다 근무일은 그대로 두고 받은 시각 · 휴게로 바꾼다. 같은 날 대상이 2건 이상(쪼갠 근무)이면 어느 건인지 정할 수 없어 그날을 건너뛴다(`WORK_SCHEDULE_SPLIT_DAY`, 409). 한 건 수정과 같은 판정(`staffFor` — 계약 기간 · 퇴직일 · 가입, `checkOverlap`)에 걸린 날도 그날만 건너뛴다. 근무스케줄이 없는 날은 만들지 않는다(빈 날 채우기는 기간 등록). 밤샘으로 바꾸면 앞날의 새 시각이 아직 안 바뀐 다음 날과 겹칠 수 있어, 바뀐 것이 있는 동안 남은 날을 바퀴마다 방향을 번갈아(근무일 내림차순 → 오름차순 → …) 다시 돌아 다 바꾼 뒤의 모습으로 겹침을 본다 — 92일 매일 → 밤샘 · 밤샘 → 이른 아침 모두 두 바퀴 안(e2e 가 `checkOverlap` 호출 수로 확인). 알림이 가리키는 근무스케줄은 실제로 바뀐 첫 건이다. 24시간 · 휴게 초과는 날마다 같아 요청 전체 400.
- 기간 삭제: 대상을 모두 지운다(쪼갠 근무 날도). 한 건 삭제처럼 계약 · 퇴직 조건은 보지 않는다.
- 트랜잭션 하나(30초): 직원 행(FOR NO KEY UPDATE)을 먼저 잡는다 — 한 건 등록 · 수정 · 삭제 · 퇴직 확정이 모두 이 행을 먼저 잡으므로 읽은 대상이 그사이 바뀌지 않는다. 겹침은 저장 전에 찾아 건너뛰므로 EXCLUDE 에 걸려 트랜잭션이 깨지지 않는다.
- 이력은 근무스케줄마다 UPDATED · DELETED. 알림은 저장 한 번에 한 번, 2건 이상이면 `rangeText` 로 「11월 17일(화)~11월 24일(화) 근무 2건 수정」 · 「… 삭제」(운영 정책 PAY-14), 1건이면 한 건 문구. 메일은 커밋 뒤 한 통.

# Copy last week

`GET /work-schedules/copy-last-week?storeId=&weekStart=` 는 미리보기(쓰지 않음), `POST` 같은 경로 `{ storeId, weekStart }` 는 복사다(#200, STAFF-13).[^service]

- `weekStart` 는 넣을 주의 월요일(아니면 400), 원본은 직전 주(월~일) 고정. 넣을 주에 그 점포 근무스케줄이 한 건이라도 있으면 409 `WORK_SCHEDULE_WEEK_NOT_EMPTY` — 덧붙일 땐 일괄 등록을 쓴다.
- **빈 주 직렬화**: 한 건 등록 · 일괄 등록 · 수정은 넣을 주의 같은 키를 **공유**로(`pg_advisory_xact_lock_shared`) 직원 행보다 먼저 잡는다 — 복사가 빈 주를 센 뒤 그 주에 끼어들지 못하고, 잠금 순서(주 → 직원 행)가 복사와 같아 교착하지 않는다(api #110 리뷰).
- **교착**: 복사는 원본 직원 행을 ID 순으로 한꺼번에 잠근다. TO-DO 등록(그 점포 직원 행 전부 `FOR SHARE`)도 ID 순으로 잠그게 맞췄다 — 순서가 없으면 둘이 엇갈려 40P01.
- 본사 제공 동의 · 퇴직일은 직원 행을 잠근 뒤 읽는다. 넣는 사이 동의가 철회돼 `WORK_SCHEDULE_HIDDEN` 이 나면 복사 전체를 409 `WORK_SCHEDULE_COPY_HIDDEN_STAFF` 로 막는다(그 직원 이름 · 퇴직일이 응답에 나가지 않게).
- 미리보기 권한이 create 인 것은 의도다 — 복사할 수 있는 사람만 미리보기를 연다(목업 STAFF-13 의 복사 버튼 안).
- 원본 한 건마다 +7일 · 같은 시각 · 같은 휴게. 한 건 등록과 같은 판정(가입 · 계약 기간 · 퇴직일 · 겹침 · 범위 · 본사 동의)에 걸린 건만 뺀다 — 그 직원의 다른 날은 복사한다. 사유 코드는 등록과 같다(`WORK_SCHEDULE_NO_CONTRACT` · `…_AFTER_RETIREMENT` · `…_NOT_JOINED` · `…_OVERLAP`).
- 응답(둘 다 같은 모양): 직원별 `source` · `copied` `{ days, minutes }`(휴게 뺀 분, 같은 날 쪼갠 근무는 하루) · `excluded[{ workDate, code }]`(날짜 단위 — 같은 날 쪼갠 근무가 둘 다 빠져도 한 번, 일부만 빠지면 그날은 `copied` 에도 센다) · `retiredDate`, 그리고 `newcomers`(이번 주에 받을 수 있지만 지난 주에 없던 직원 — 「지난 주 없음 · 따로 넣는다」).
- 본사 계정(BM · BA)은 원본 주에 본사에게 가려진 직원이 있으면 미리보기 · 복사 모두 409 `WORK_SCHEDULE_COPY_HIDDEN_STAFF`(「가맹 점포 관리자가 복사해 주세요.」, Q9 · PAY-13) — 그 직원만 빠진 반쪽 주를 만들지 않게. 누가 · 몇 명인지는 알리지 않고, 그래서 응답에 가린 줄이 없다(`newcomers` 에서도 가려진 직원은 뺀다).
- 복사는 트랜잭션 하나(30초)다. `pg_advisory_xact_lock(hashtext('work-schedule-week:<storeId>:<월요일>'))` 를 배타로 `$executeRaw` 로 잡고(반환이 void 라 `$queryRaw` 면 P2010) 빈 주를 다시 본 뒤, 원본 직원 행을 ID 순으로 한꺼번에 잠그고(다른 주를 동시에 복사할 때의 교착 방지) 차례로 넣는다 — 두 번 눌러도 한 번만. 일회용 PGlite e2e 는 연결이 하나라 동시성을 증명하지 못한다 — 실제 PostgreSQL 에서 본다. 넣을 때 다시 판정한다. 알림은 같은 트랜잭션에서 생긴 직원마다 한 번(시작 시각순으로 묶음).

# Notice

등록 · 수정 · 삭제가 저장 트랜잭션 안에서 `noticeScheduleChange` 를 부른다 — 템플릿 `PUSH_SCHEDULE_CHANGED`(근무스케줄 변경, 수신 설정 묶음 `SCHEDULE`)로 직원 알림(`notification_target = STAFF`, `related_type = WORK_SCHEDULE`, `related_id` = 근무스케줄) · 받는 사람 하나 · 앱 푸시 발송 대기(`notification_deliveries`, `sent_at` 빈 행) 하나.[^notice] 등록 · 수정 · 삭제가 같은 템플릿이라 기본 문구는 제목 「근무스케줄 안내」, 본문 「#{근무지} 근무스케줄이 등록 · 변경되었습니다. / - 내용: #{변경내용} / 직원 근무 앱에서 근무스케줄을 확인해 주세요.」다(WHALEERP-769, `20261124140348_team3_schedule_notice_wording` — 전에는 처음 등록에도 「근무스케줄 변경 / … 변경되었습니다」였다).

- `#{변경내용}`: 등록 「10월 21일(수) 09:00~18:00 추가」, 삭제 「… 삭제」, 수정 「전 → 후」(근무일이 같으면 뒤 날짜를 뺀다), 시각이 같고 휴게만 바뀌면 「… 09:00~13:00 휴게 30분 → 60분」, 시각과 휴게가 함께 바뀌면 시각 변화만(Q7, 2026-10-21 재영). 자정을 넘으면 「22:00~익일 02:00」, 24:00 에 끝나면 「18:00~24:00」. 기간 등록은 직원마다 「11월 17일(화)~11월 21일(토) 근무 3건 추가」로 묶는다(`rangeText`, WHALEERP-730) — 그 직원에게 한 건만 생겼으면 한 건 등록 문구(시각까지)다.
- 템플릿의 수신 설정 묶음(`preference_category`, 기본 근무스케줄 — 운영자가 바꿀 수 있다)을 끈 계정은 알림함 줄만 남고 발송 대기가 없다(NTF-14). 시간과 관계없이 곧바로다 — 근무시간 외 보류 규칙은 없다.
- 시작 · 종료 · 휴게가 모두 같은 수정은 알리지 않는다(변경 이력은 남는다, api #106 리뷰).
- 퇴직 처리가 퇴직일 뒤 근무스케줄을 지울 때는 부르지 않는다(PAY-14, 결정 6 — `retirement.service.ts` 는 이 함수를 모른다).
- 템플릿이 없거나 · 채널이 다르거나 · 사용 안 함이거나 · 렌더할 수 없거나 · 재직이 아닌(퇴직한) 직원 레코드이거나 · 받을 계정이 없거나 탈퇴(`WITHDRAWN`)했거나 · 점포가 없거나 이름이 비면 알림 없이 저장만 하고 보내지 않은 사실을 로그로 남긴다(`work schedule notice SKIPPED …`, 운영 정책 NTF-25). 운영자가 템플릿을 잘못 고쳐도 관리자 저장이 막히면 안 된다. DB 오류는 저장째 되돌린다.
- 실제 발송은 [Notifications API](/api/notifications-api.md) 「앱 푸시 발송」(WHALEERP-261)이 커밋 뒤 10초 안에 가져간다. `noticeScheduleChange` 는 변경 여러 건을 받아 「, 」로 묶는다 — 일괄 등록이 직원별로 묶어 부르고, 지난 주 복사도 그렇게 부른다(같은 트랜잭션 안에서). 여러 건은 시작 시각순으로 잇는다.

## 근무스케줄 변경 메일 (WHALEERP-639)

가입한 직원에게는 같은 내용을 메일로도 보낸다(운영 정책 NTF-14 · NTF-18 v262 — 가입한 직원의 알림톡은 근로계약서 발송 하나뿐이다).

- 템플릿 `EMAIL_SCHEDULE_CHANGED`(근무스케줄 변경 메일, `20261030142820`). 본문은 `PUSH_SCHEDULE_CHANGED` 와 같은 문장이고 제목은 「[WHALE ERP] 근무스케줄 안내」(WHALEERP-769 전에는 「… 변경」), 변수는 근무지 · 변경내용 · 링크(버튼 — `STAFF_APP_URL` origin + `/work`, 직원 근무 앱 근무 탭).
- `noticeScheduleChange` 는 앱 푸시 발송 대기를 만들었을 때만 보낼 메일(받는 사람 행 · 계정 이메일 · 변수)을 돌려준다. 그래서 알림이 없는 경우(퇴직 · 계정 없음 · 탈퇴 · 템플릿 문제 · 바뀐 것 없음)와 수신 설정 묶음을 끈 계정에는 메일도 없다. 메일 템플릿에는 묶음을 둘 수 없어(CHECK `notification_templates_preference_category_push_only`) 앱 푸시의 판정을 따른다.
- 메일은 커밋 뒤에 보낸다(`sendScheduleMail`) — 등록 · 수정 · 삭제 · 일괄 등록 · 기간 등록 · 지난 주 복사(뒤 셋은 직원마다 한 통). 롤백된 저장의 메일은 나가지 않는다. 한 건 등록 · 수정 · 삭제는 보낸 뒤 응답하고, 일괄 · 기간 등록 · 지난 주 복사는 기다리지 않고 응답한다(차례로 보내는 동안 화면이 시간 초과로 실패를 보이지 않게).
- 메일 실패는 저장을 막지 않는다. 메일 설정(`MAIL_*`) · `STAFF_APP_URL` 이 없으면 보내지 않고 `work schedule mail SKIPPED` 로그만(알림함 줄은 남는다).
- 이력: `notification_deliveries` 에 channel `EMAIL` 한 행 — 보냈으면 `sent_at` · `SUCCEEDED`, SMTP 실패면 `FAILED`(`sent_at` 없음). 보내기 전에 막힌 것(템플릿 꺼짐 · 주소 형식)은 행 없이 로그만. 메일 원문 이력 `mail_send_logs` 는 MailService 가 남긴다.

# Staff app month

`GET /me/work-schedules?staffMemberId=&month=YYYY-MM`(#205) — 직원 앱 토큰만, 관리자 토큰은 403. 직원 근무 앱 근무 탭의 월 달력이 쓴다.[^my-controller]
- 소속 하나(= 직원 레코드)를 받는다 — `GET /me/memberships` 의 `staffMemberId`. 기준은 내 소속 근무지 · TO-DO 와 같은 `ACTIVE_STAFF`(체결 완료 계약 · 가입 완료 · 재직). 남의 · 퇴직한 · 없는 레코드는 모두 같은 404 「소속을 찾을 수 없습니다.」.
- 달은 근무일 기준(`monthSpan` — 그 달 1일 한국 0시 ≤ 시작 < 다음 달 1일 한국 0시). 앞달 말일 밤에 시작해 1일로 넘어온 근무는 앞달 것이다. 지운 것은 빠지고, 본인 것이라 본사 제공 동의와 상관없다. 시작순 `{ items: WorkScheduleDto[] }`.
- 실제 출근 · 실제 근무(목업의 채운 칠)는 출퇴근 기록이 생길 때 붙인다(2026-10-22 재영, 이번에는 예정만).

# Purge

`work-schedule-purge` 가 매일 한국 시각 03:00 에 `runExclusive` 안에서 돈다(#609 · 운영 정책 RET-02 · STAFF-42).[^purge]

- 생성일(`created_at`)의 한국 날짜로 3년이 지난 근무스케줄을 지운다 — 생성일 당일부터 3년째 되는 날까지 남고 그다음 날 지운다(`created_at < 3년 전 오늘의 한국 0시`, 도입문의 파기와 같은 꼴). 삭제 표시된 것도 같은 기준. 2월 29일은 `addMonths` 가 2월 28일로 맞춘다.
- 한 번에 `PURGE_BATCH_SIZE`(5000)건까지, 오래된 것부터 — 이관 데이터나 밀린 분량을 한 번에 지우면 60초 제한에 롤백되고 다음 날 더 늘어 계속 실패한다(api #112 리뷰). 남은 것은 다음 날 이어서 지운다.
- 세 문장이다: 대상을 `FOR UPDATE` 로 잠그고 → 그 ID 로 `work_schedule_histories`(외래키 RESTRICT) → 근무스케줄. 잠그기 전 스냅샷으로 이력을 지우면, 그사이 관리자가 고쳐 커밋한 이력을 놓쳐 근무스케줄 삭제가 23503 으로 배치째 실패한다. 관리자 쪽은 잠금을 기다렸다가 지워진 것을 보고 404 다. 지운 근무스케줄 수가 배치 로그(`work-schedule-purge RAN processed=…`)에 남는다.
- 그 근무스케줄을 가리키는 저장 알림(`related_type = WORK_SCHEDULE`, 본문에 근무지 · 근무일 · 시각)도 발송 → 받는 사람 → 알림 순으로 같은 트랜잭션에서 지운다(Q13, 2026-10-21 재영 — 도입문의 파기와 같다). 「직원 알림함 14일」은 화면 표시 기간이지 행 보관 기간이 아니다. 묶음 알림은 첫 근무스케줄을 가리킨다.
- 자정에 도는 다른 배치(퇴직 확정 · 도입문의 파기)와 겹치지 않게 03:00 이다.
- 알림 → 이력 → 근무스케줄 삭제는 `deleteWorkSchedules` 로 떼어 두었다 — 퇴직자 근로계약 파기([Contracts API](/api/contracts-api.md), WHALEERP-645)가 그 계약에서 만든 근무스케줄(`source_contract_id`)을 잠근 뒤 이것으로 지운다.

# Traps

- **업무 범위는 트랜잭션 전에 읽는다.** `AdminScopeService` 는 `this.prisma` 를 쓴다. 트랜잭션 안에서 부르면 연결을 하나 더 잡고, 연결이 하나뿐이면(e2e `connection_limit=1`) 트랜잭션이 자기 연결을 기다리다 5초 뒤 P2028 로 500 이 된다.
- 저장은 직원 행을 `FOR NO KEY UPDATE` 로 잠그고 읽는다 — 퇴직 확정(`FOR UPDATE`)이 퇴직일 다음 날부터의 근무스케줄을 지운 뒤 새 근무스케줄이 생기지 않게, 그리고 같은 직원의 저장끼리 한 줄로 서게. `FOR SHARE` 면 겹치는 저장 둘이 함께 겹침 검사를 지나 EXCLUDE 에서 서로를 기다리다 교착(500)할 수 있다(api #100 리뷰). 수정 · 삭제는 그 뒤 근무스케줄 행을 `FOR UPDATE` 로 다시 읽는다 — 퇴직 확정과 같은 직원 → 근무스케줄 순서다.
- 변경 이력 값은 퇴직 처리의 삭제 이력과 같은 `{ startAt, endAt, breakMinutes }`(ISO). 변경 주체는 관리자 계정이다.
- 근무스케줄은 급여 계산에 쓰지 않는다(결정 8, PAY-12). 급여 쪽 코드가 이 표를 읽게 하지 않는다.

[^service]: `src/work-schedules/work-schedules.service.ts`
[^rules]: `src/work-schedules/work-schedule-rules.ts`
[^my-controller]: `src/work-schedules/my-work-schedules.controller.ts`
[^controller]: `src/work-schedules/work-schedules.controller.ts`
[^notice]: `src/work-schedules/work-schedule-notice.ts`
[^purge]: `src/work-schedules/work-schedule-purge.ts`
[^plan]: `docs/plans/2026-10-21-work-schedules.md`
