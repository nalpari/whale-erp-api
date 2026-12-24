---
type: API
title: Staff app versions (직원 앱 버전 기준)
description: GET /public-staff-app-versions — 안드로이드 · 아이폰 각각의 최소 · 최신 버전. 로그인 없이 읽고, 값은 배포 없이 SQL 로 바꾼다. 최소 버전을 잘못 올리면 모든 직원이 앱을 못 쓴다.
tags: [staff-app, public, version]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-24T05:05:38Z }
sources:
  - id: staff-app-versions-service
    resource: ../../src/staff-app-versions/staff-app-versions.service.ts
    title: 조회
    last_modified: 2026-12-24T04:36:07Z
  - id: staff-app-versions-controller
    resource: ../../src/staff-app-versions/staff-app-versions.controller.ts
    title: 경로 · 캐시 금지
    last_modified: 2026-12-24T04:36:07Z
  - id: staff-app-versions-migration
    resource: ../../prisma/migrations/20261224133506_team3_staff_app_versions/migration.sql
    title: 표 · CHECK · 첫 값
    last_modified: 2026-12-24T04:36:07Z
---

근거는 명세 F-WVSHAP(설치형 앱)과 2026-12-24 재영 확정이다.

# Route

`GET /public-staff-app-versions` → `{ android, ios }`, 각각 `{ minVersion, latestVersion }` 또는 null.
로그인 전에 부르므로 `@Public()` 이고, 값을 바꾸면 다음에 여는 앱부터 따르도록 `Cache-Control: no-store` 다.[^staff-app-versions-controller]
앱은 이 api 를 직접 부르지 않는다. 앱이 아는 주소는 직원 웹 하나라, 직원 웹의 `/app-version.json` 이 그대로 전달한다.

판정은 앱이 한다.

- 앱 버전 < `minVersion` → 화면 전체를 막고 [업데이트] 버튼만 표시한다(누르면 스토어).
- `minVersion` ≤ 앱 버전 < `latestVersion` → 하루 한 번 안내만 한다.
- 응답이 없거나 해당 플랫폼이 null 이면 막지 않고 앱을 연다. 서버 장애가 출퇴근을 막으면 안 되기 때문이다. 다만 이미 막힌 채 켜져 있는 앱은 읽지 못해도 막힘이 유지된다 — 막힘을 풀려면 행을 지우지 말고 `min_version` 을 내린다.

# 값 바꾸기

관리 화면은 없다. `staff_app_versions` 의 플랫폼 행을 SQL 로 고친다.

```sql
UPDATE staff_app_versions SET latest_version = '1.1.0', updated_at = now() WHERE platform = 'ANDROID';
```

- **최신 버전은 그 스토어에 새 버전이 공개된 뒤에 올린다.** 두 스토어의 공개 시각이 다르므로 플랫폼마다 따로 올린다.
- **최소 버전은 꼭 필요할 때만, 새 버전이 두 스토어에 모두 공개된 뒤에 올린다.** 막힌 직원은 출퇴근도 못 한다. 최신 버전도 같은 문장에서 함께 올린다.
- 표의 CHECK 가 `1.2.3` 모양이 아닌 값과 최신보다 높은 최소를 거부한다. 비교는 글자가 아니라 숫자다(1.10.0 > 1.9.0).[^staff-app-versions-migration] 스토어에 정말 올라가 있는지는 확인하지 못한다.
- 빌드 번호(`1.0.0+3` 의 3)는 비교에 쓰지 않는다. 같은 버전에 빌드 번호만 올린 배포는 안내 대상이 아니다.

[^staff-app-versions-controller]: 경로 · 캐시 금지
[^staff-app-versions-migration]: 표 · CHECK · 첫 값
