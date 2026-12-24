---
type: API
title: Option products and product badges
description: 관리자 웹 기초정보관리의 「옵션 상품 관리」(/option-products)와 「상품 뱃지 관리」(/product-badges) — BP 하나에 한 벌, 이름은 공백 · 대소문자를 빼고 겹치지 않는다. 옵션 코드 OP+6자리(BP 마다), 즐겨찾기 10개(BP 공통), 새 BP 의 기본 뱃지 다섯. 쓰는 상품이 있으면 지울 수 없고, 옵션 가격을 바꾸면 따로 바꾸지 않은 상품에 반영한다.
tags: [admin, base-info, products, options, badges, team1]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-24T04:30:00Z }
sources:
  - id: option-products-service
    resource: ../../src/option-products/option-products.service.ts
    title: OptionProductsService — 목록 · 등록 · 수정 · 상태 · 삭제 · 즐겨찾기
    last_modified: 2026-12-24T04:30:00Z
  - id: option-products-controller
    resource: ../../src/option-products/option-products.controller.ts
    title: /option-products 경로와 메뉴 권한
    last_modified: 2026-12-16T08:18:52Z
  - id: product-badges-service
    resource: ../../src/product-badges/product-badges.service.ts
    title: ProductBadgesService — 목록 · 등록 · 수정 · 상태 · 삭제
    last_modified: 2026-12-16T08:18:52Z
  - id: product-badges-controller
    resource: ../../src/product-badges/product-badges.controller.ts
    title: /product-badges 경로와 메뉴 권한
    last_modified: 2026-12-16T08:18:52Z
  - id: default-badges
    resource: ../../src/product-badges/default-badges.ts
    title: 새 BP 의 기본 뱃지 다섯
    last_modified: 2026-12-16T06:21:45Z
  - id: base-info-caller
    resource: ../../src/base-info/base-info-caller.ts
    title: 다루는 BP 와 BP 별 쓰기 잠금
    last_modified: 2026-12-16T08:18:52Z
  - id: base-info-dto
    resource: ../../src/base-info/base-info.dto.ts
    title: 이름 칸(IsName) · 목록 조건
    last_modified: 2026-12-16T01:12:18Z
  - id: badge-colors
    resource: ../../src/product-badges/badge-colors.ts
    title: 색판 256색
    last_modified: 2026-12-16T01:12:18Z
  - id: name-key
    resource: ../../src/base-info/name-key.ts
    title: 같은 이름인지 가르는 SQL 식
    last_modified: 2026-12-16T01:12:18Z
  - id: base-info-products-migration
    resource: ../../prisma/migrations/20261216140127_team1_base_info_products/migration.sql
    title: 쓰는 상품의 표(product_options · product_badge_mappings)
    last_modified: 2026-12-16T05:39:31Z
  - id: products-api-migration
    resource: ../../prisma/migrations/20261217091151_team1_products_api/migration.sql
    title: 두 표의 is_deleted 설명(쓰는 상품이 있으면 막는다)
    last_modified: 2026-12-16T08:28:06Z
  - id: migration
    resource: ../../prisma/migrations/20261216095746_team1_option_products_badges/migration.sql
    title: 표 3개 · 메뉴 2개 · 기존 BP 의 기본 뱃지
    last_modified: 2026-12-16T01:12:18Z
  - id: drop-class-migration
    resource: ../../prisma/migrations/20261216150714_team1_product_badges_drop_class/migration.sql
    title: 뱃지 분류 삭제 · 고치지 않은 EVENT → 추천
    last_modified: 2026-12-16T06:11:38Z
---

# Where the rules come from

Front's 기초정보 정책서 (PL-1 · 2 · 12 · 44 · 45), `okf/master.md`, the 1팀 logical ERD and the demo screens
`master/option-products` · `master/product-badges`. The spec store had no item for these screens on 2026-12-16.

# Where they are used

Written by [the product API](/api/products.md), which attaches both to products:

- `productCount` counts distinct products with a line for the option; `usages` has one row per option SET, so a product can
  repeat. `unusedOnly` and `counts.unused` pick the options with no line at all. The line's and product's status do not matter.
  An option or badge in use cannot be deleted (409); turn it off instead.
- A price change reaches the product lines with `is_price_overridden = false` (PL-45, provisional — 문의 Q3) and bumps
  those products' `updatedAt`, so an open product form cannot write the old price back. Each line it actually changes gets an
  `OPTION_PRODUCT_PRICE` row in `product_change_histories` (before → after, the admin, one batch per save; 2026-12-24 —
  [products](/api/products.md)). Changes of the option product itself (name, 사용 여부) are not recorded.
- 「새 옵션으로 등록」 on product save (PL-44) uses `findDuplicate` and `insertOptionProduct` here, under the same lock.

# Routes

| Route | Right | Notes |
|---|---|---|
| `GET /option-products` | read | `keyword` (name or code), `isActive`, `unusedOnly`, `favoriteOnly`, `page`, `pageSize` 50 · 100. Code descending. `counts` ignores the filters |
| `GET /option-products/name-availability?name=` | read | the duplicate (inactive included) for the register popup's 「열기 ›」. It does not leave out the option being edited |
| `GET /option-products/:id` | read | adds `createdAt`, `favoriteOrder`, `usages`, `isDeletable` |
| `POST /option-products` | create | price defaults to 0, active by default, `isFavorite` appends to the favorites |
| `PUT /option-products/:id` | update | name, price, status, `updatedAt` (409 if someone saved first) |
| `PATCH /option-products/:id/active` | update | the list switch; no `updatedAt`, since it sets a stated value |
| `DELETE /option-products/:id` | delete | marks deleted; the code is never reused, the name is free again |
| `GET · PUT /option-products/favorites` | read · update | the list · a new order (every current id, otherwise 409; a repeated id or more than ten is 400) |
| `PUT · DELETE /option-products/:id/favorite` | update | append · remove; both answer the whole list and are idempotent |
| `GET /product-badges`, `GET /:id`, `POST`, `PUT /:id`, `PATCH /:id/active`, `DELETE /:id` | as above | newest first. Badges have no class (마케팅 · 속성 was dropped, 2026-12-16): `badgeClass` in a query or body is an unknown field, 400. Which products use a badge is deliberately not shown (2026-12-16 user decision) |

The BP is the target BP of `X-Bp-Code-Id`: BP accounts their own, a platform account the one it picked (400 without
it). There is no store scope. FM · FA are kept out by not giving their fixed group the menus (PL-2), not by a role check
in code — a platform operator who grants the menu to FM000001 would open it. Existing PA and BA groups get nothing from the migration either: 403 until someone turns the menus on for
the group.

# Not guessable

- **Same-name is judged in SQL, not JS.** `nameKey` is the expression of the two partial unique indexes
  (`lower(regexp_replace(name, '\s+', '', 'g'))`). Change one and the app's check and the database disagree: a name
  passes the check and fails with a 500. Names are NFC-normalized on the way in, or decomposed 한글 slips past both.
- **Every write takes a per-BP advisory lock** (`baseInfoWrite`; a wait past 15 seconds, behind a slow product save, is a 503): numbering, the duplicate check, the ten favorites and
  their order are all read-then-write. The e2e sends 11 favorite registrations at once to prove the limit. Behind it the database refuses two favorites with one `display_order` in a BP
  (an `EXCLUDE` checked at commit, since renumbering updates row by row), which with the 1–10 CHECK also caps them at ten.
- Turning an option off or deleting it removes it from the favorites and closes the gap, so `display_order` is always
  1..n. Turning it on again does not bring it back.
- Only the duplicate-name 409s carry a `code`: options `OPTION_PRODUCT_NAME_DUPLICATED` (with `duplicate`), badges
  `PRODUCT_BADGE_NAME_DUPLICATE` (the spelling the front request named — the two endings differ). Every other 409
  here (stale `updatedAt`, favorites full or changed, an inactive option, codes used up) has only Nest's default body.
- A badge colour must be one of the 256 of the screen's palette (`badge-colors.ts`, xterm values); the CHECK only
  guards the `#rrggbb` shape.
- **Default badges**: NEW · BEST · 추천 · ICED · HOT, inserted in that order by `createDefaultBadges`, called by both places
  that create a BP ([signup](/api/admin-signup.md), [BP masters](/api/bp-masters.md)). `created_by` is NULL for them. They
  are ordinary rows afterwards. The list shows newest first, so a new BP sees them in reverse (HOT on top).
- **Older BPs may still have EVENT.** They were filled by the first migration (NEW · BEST · EVENT · HOT · ICED), and
  `20261216150714_team1_product_badges_drop_class` renamed EVENT to 추천 only where nobody had touched it (`created_by` and
  `updated_by` NULL, the default colour, not deleted) and the BP had no 추천 yet.
- **Name length is counted in code points** (`IsName`), like the CHECK's `char_length`. class-validator's `@Length` skips
  variation selectors, so a name with ❤️ passed it and failed the CHECK as a 500.
- Favorites are shared by the BP. Whether they should be per account is open — the option products mockup's own Q1 (「목업 Q1」 in
  front's ERD README), not Q1 of the 문의 list that Q3 above belongs to.

# Rollout

The order matters, because the migration turns the menus on and the new code needs the tables:

1. **The front screens first.** 관리자 웹 draws every menu login-info returns, so without them 기초정보관리 leads a BP 마스터
   to a 404.
2. `pnpm db:deploy`, then replace the api container at once. New code without the tables fails every signup and BP
   registration (it inserts the default badges); old code after the migration creates BPs without badges.
3. If a BP was created between the two, fill it in by hand — only BPs that never had a badge row, so a BP that deleted
   its badges does not get them back. Run it after `20261216150714_team1_product_badges_drop_class`; before that `badge_class` is NOT NULL
   and the insert fails:

```sql
INSERT INTO product_badges (bp_code_id, name, color)
SELECT b.bp_code_id, v.name, v.color
  FROM bp_codes b
 CROSS JOIN (VALUES (1, 'NEW', '#00875f'), (2, 'BEST', '#d78700'), (3, '추천', '#af5fd7'),
                    (4, 'ICED', '#0087d7'), (5, 'HOT', '#d70000')) AS v(n, name, color)
 WHERE NOT b.is_platform AND NOT b.is_deleted
   AND NOT EXISTS (SELECT 1 FROM product_badges p WHERE p.bp_code_id = b.bp_code_id)
 ORDER BY b.bp_code_id, v.n;
```

**Dropping the badge class** (`20261216150714_team1_product_badges_drop_class`): deploy 관리자 웹 and the api together, and replace the
api container right after `pnpm db:deploy`. An api built between the two migrations reads and writes `badge_class`, so it fails on
every badge route **and on signup and BP registration** (the default badges are inserted in the same transaction). An api
older than the badges does not fail but creates BPs without them (step 3). The new api before the migration fails on every
badge insert — signup, BP registration and `POST /product-badges` (`badge_class` is NOT NULL). 관리자 웹 from before it sends `badgeClass` (400) and reads
`GET /enums/ProductBadgeClass` (404).
