---
type: API
title: Store products
description: 관리자 웹 기초정보관리 「점포 상품 관리」(/store-products) — 점포마다 어느 상품 리스트를 언제 쓰는지(점포 적용), 그 리스트 상품의 노출 · 품절 · 판매 채널, 카테고리 분류 사용, 다른 점포에 복사. 점포 적용 · 복사는 BP 역할만, 폐점 점포는 보기만.
tags: [admin, base-info, store-products, products, categories, prices, team1]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-18T08:16:00Z }
sources:
  - id: store-products-service
    resource: ../../src/store-products/store-products.service.ts
    title: StoreProductsService — 점포 목록 · 점포 적용 · 상품 줄 · 판매 설정 · 분류 사용 · 복사
    last_modified: 2026-12-18T08:16:00Z
  - id: schedule-rules
    resource: ../../src/store-products/schedule-rules.ts
    title: 점포 적용 저장 검사(기본 하나 · 기간 겹침 · 선택지 · 저장값과 지난 기간은 선택지 검사 건너뜀)와 가격 기준일의 줄 고르기(priceScheduleOn)
    last_modified: 2026-12-18T08:16:00Z
  - id: copy-rules
    resource: ../../src/store-products/copy-rules.ts
    title: 복사할 점포 적용 줄 고르기(매핑 안 된 기간 줄 빼기 · 기본 줄 표준으로)
    last_modified: 2026-12-18T09:00:00Z
  - id: store-product-rows
    resource: ../../src/store-products/store-product-rows.ts
    title: 상품 줄 만들기와 본사 사용 분류 판정(isHqLiveCategory)
    last_modified: 2026-12-18T09:00:00Z
  - id: store-visibility
    resource: ../../src/base-info/store-visibility.ts
    title: 점포 노출 판정과 숨김 사유(픽업과 함께 씀)
    last_modified: 2026-12-18T09:00:00Z
  - id: store-products-dto
    resource: ../../src/store-products/dto/store-product.dto.ts
    title: 요청 형식 — 판매 설정 · 분류 1,000줄, 복사 대상 50곳
    last_modified: 2026-12-18T08:16:00Z
  - id: store-products-controller
    resource: ../../src/store-products/store-products.controller.ts
    title: /store-products 경로 여덟과 메뉴 권한
    last_modified: 2026-12-18T08:16:00Z
  - id: migration
    resource: ../../prisma/migrations/20261218023525_team1_store_products_menu/migration.sql
    title: 메뉴 「점포 상품 관리」와 PM000001 · BM000001 권한
    last_modified: 2026-12-18T02:35:25Z
  - id: e2e
    resource: ../../test/store-products-db.e2e-spec.ts
    title: 실제 DB e2e
    last_modified: 2026-12-18T08:16:00Z
---

# Routes

All under `@MenuPermission` (menu `/store-products`, under 기초정보관리 MN000016) and `@TargetBp()`. The migration gives every
right to PM000001 · BM000001 only, so **a franchise account gets 403 from the guard** until an operator grants its group the
menu. Rules marked "가맹 역할도 된다" below apply once that is done.

| Route | Right | Who | Does |
|---|---|---|---|
| `GET /store-products/stores` | read | scope | stores in the caller's scope, 본사 excluded, 폐점 included, 직영 first then name, then id. Declared before `:storeId` |
| `GET /store-products/:storeId` | read | scope | 점포 적용 — the base (DEFAULT) row, period rows by start date, and `choices` (standard first, then mapped active lists by name), `updatedAt` |
| `PUT /store-products/:storeId` | update | BP roles | replaces every row; 409 for a 폐점 store or a stale `updatedAt` |
| `GET /store-products/:storeId/products?productListId=&priceDate=` | read | scope | that list's products with price on 가격 기준일 (below), visibility, sold-out, channels and option lines; a list not applied to the store is 400 |
| `PUT /store-products/:storeId/settings` | update | 가맹 역할도 된다 | sold-out and per-channel on-sale, up to 1,000 lines; 409 for 폐점 |
| `GET /store-products/:storeId/categories?productListId=` | read | scope | the list's category tree (standard → 표준 카테고리) and this store's use |
| `PUT /store-products/:storeId/categories` | update | 가맹 역할도 된다 | category use and the list-level 「카테고리 사용」 |
| `POST /store-products/:storeId/copy` | update | BP roles | copy 점포 적용 (and optionally categories · sales) to up to 50 stores; **200**, not 201 |

BP roles are PM · PA · BM · BA. A store out of scope, another BP's or the 본사 is 404.

# Which list a store is using

`product_list_schedules` holds one DEFAULT row per store and any number of PERIOD rows. A list is **applied** to a store when a
schedule row names it. The one exception is old data without a DEFAULT row: then the standard list counts as applied, and
`GET :storeId` shows it with `productListScheduleId: null`.
The products, categories and sales routes all go through that one check (`appliedList`), so a list that is mapped
(`store_product_lists`) but not scheduled is 400 there.

# 가격 기준일 (`priceDate`)

One list can be scheduled in several periods with different price lists, so the products route prices **one day**
(user decision 2026-12-18; before that it used the first row naming the list, hiding the other periods' prices).
`priceScheduleOn` picks the row:

- The period containing the day (both ends included) beats the base row. If old data has overlapping periods, the later start
  wins, then the larger id. This repeats `scheduleOn` (`src/base-info/store-schedule.ts`), which 픽업 uses and which queries
  the database for one day — **change both together**.
- Without `priceDate` the server uses today (KST) when the list is the store's base, otherwise the start of the list's first
  period, even a past one. The response's `priceDate` is the day actually used. A malformed or impossible date is 400.
- `priceSchedule` is that row (role, dates, price list names). It is **null when the list is not in use that day** — another
  period covers it, or it falls between its own periods. The products are still returned, at the standard price
  (`priceSource: STANDARD`) with no promotion (user decision 2026-12-18), so a standard price alone does not mean the list applies.
- `promotion` is given only when `priceDate` is inside the promotion's own period, while `promotion.status` is judged by
  **today**: a future `priceDate` can return a `SCHEDULED` promotion. `priceSchedule.promotionPriceListName` is the row's
  choice and stays even outside the promotion's period.
- Sold-out, channels, visibility and options do not depend on the date. The categories route takes no `priceDate` (400).
- Only the saved 점포 적용 counts, not an unsaved draft on the screen.

The general price is the general list's amount, else the standard price; 0 means free. The CHECK `price_lists_price_list_type_fields` guarantees a promotion has dates and a general list has none, so
the general list's period never matters.

# Saving 점포 적용

`scheduleError` returns the first problem, in this order:

1. there must be a base row;
2. each period has both dates, with the end not before the start;
3. **choice checks**: the list must be one of `choices`, the standard list takes no general price list, the general price
   list must belong to the list, and a promotion must be unexpired and overlap the period;
4. periods may not overlap.

**A row is spared the choice checks (3 only) when it equals a saved row** — same role, list, dates, general and
promotion — **or when it is a period that ended before today (KST)**. Promotions end on their own and lists get turned off,
so without this a store whose saved rows had gone stale could not save anything at all, not even a new period
(2026-12-18 front review). A row whose values changed is checked as usual, so swapping in another ended promotion is still 400.
The base row only matches a saved DEFAULT row, never a period with the same values.

# Saving sales and categories

Both batch their writes so the query count does not grow with the lines.

**Sales settings:**
- read the existing settings once and match them in memory;
- `createManyAndReturn` for the missing rows;
- `updateMany` once per sold-out value;
- channels: `createMany({ skipDuplicates })`, then `updateMany` per channel and value.
- One request holding the same (product, option) twice is 400; the same channel twice in one line is a DTO 400.

**Categories:**
- a category is live at the 본사 only if it, its category list and its parent are all active (`isHqLiveCategory`, shared with
  product visibility);
- turning a category on that is not live there is 400 「본사에서 미사용으로 둔 분류입니다.」; turning one off is always allowed;
- the list-level 「카테고리 사용」 does not exist on the standard list (400);
- it needs the store–list mapping, otherwise 409. That includes a mapping removed while the request ran, because the write
  is an `updateMany` checked by count.

# Copying to other stores

`POST :storeId/copy` `{ targetStoreIds, includeCategory, includeSales, updatedAt }`:

- BP roles only (403). A 폐점 source is 409, and so is a source `updatedAt` that differs from the stored one.
- Every target must be in scope, of the same BP, not the 본사, not 폐점, not the source and not repeated. Otherwise the whole
  request is one 400 「복사할 수 없는 점포가 있습니다.」. Only the targets' versions move.
- **점포 적용 is always copied** (`copySchedules`):
  - standard rows and rows of lists mapped to the target are copied as they are;
  - an unmapped period row is dropped and listed in `skipped`;
  - an unmapped base row becomes the standard list with no price lists, and is listed in `skipped` too.
  - `result` is `PARTIAL` when anything was skipped, otherwise `ALL`.
  - A source with no DEFAULT row gets a standard DEFAULT row, which does not count as skipped.
- `includeCategory`:
  - copies the source's `isCategoryUsed` onto each list that stayed on the target and is mapped there;
  - for those lists' categories and the 표준 카테고리, the target's category settings are replaced with the source's;
  - a category with no source row loses its target row, which means "used".
  - The standard category is always overwritten, even on a target whose base is not standard. Those settings are only
    read once the standard list is applied, so this shows nowhere today.
- `includeSales`:
  - **every** sales setting of the targets is deleted first;
  - then only the source settings of products in the lists the target will use after the copy are recreated: the copied
    rows' lists, or every BP product when the standard list is among them (user decision 2026-12-18; the first version copied all of them).
  - A product the target does not get back is therefore 판매 · 품절 아님 there.

## Limits that are guesses

- **50 targets** (`COPY_TARGET_MAX`) is a `shortcut:` value. Everything runs in one `baseInfoWrite` transaction capped at
  15 s, and with sales on it inserts up to (source settings × targets) rows. It has not been timed on real data. A timeout
  is the 503 「저장이 몰렸습니다」. Raise the cap once it is timed, or move to one transaction per target.
- Bind variables: Prisma 7 splits a large insert by itself at Postgres's 32,766 limit (`maxBindValues`), but a single
  `WHERE … OR` is not split. That is why the category delete groups targets by category scope: one
  `deleteMany({ storeId in, categoryId in })` per group, usually just one, instead of an OR of target × category.

# Tests

The unit specs sit beside each file. `test/store-products-db.e2e-spec.ts` runs the routes against a real database. It was last
run on an in-memory PGlite socket server (`pglite-server --port=… --extensions=@electric-sql/pglite/contrib/btree_gist:btree_gist`).
- Set the timezone with `SET TimeZone TO 'UTC'` on that server. It has one shared backend, so `ALTER DATABASE … SET timezone` does
  not reach the app's session, and the boot check refuses with 'Etc/GMT-9'.
- Give the server `--max-connections=20`. The products query loads its relations in parallel, and with 4 connections it hangs or
  fails with `ConnectionClosed`.
- Run `prisma migrate deploy` with `?sslmode=disable` in the URL. Without it the CLI reports P1001.

Two things the e2e cannot show:
- whether a 50-target copy with sales fits in 15 s;
- concurrent saves, because PGlite serialises sessions.
