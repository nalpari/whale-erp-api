---
type: API
title: Store products
description: 관리자 웹 기초정보관리 「점포 상품 관리」(/store-products) — 점포마다 어느 상품 리스트를 언제 쓰는지(점포 적용), 그 리스트 상품의 노출 · 품절 · 판매 채널, 카테고리 분류 사용, 다른 점포에 복사. 점포 적용 · 복사는 BP 역할만, 폐점 점포는 보기만.
tags: [admin, base-info, store-products, products, categories, prices, team1]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-31T00:51:10Z }
sources:
  - id: store-products-service
    resource: ../../src/store-products/store-products.service.ts
    title: StoreProductsService — 점포 목록 · 점포 적용 · 상품 줄 · 일정 줄의 상품 보기 · 판매 설정 · 분류 사용 · 복사
    last_modified: 2026-12-31T00:51:10Z
  - id: schedule-rules
    resource: ../../src/store-products/schedule-rules.ts
    title: 점포 적용 저장 검사(기본 하나 · 기간 겹침 · 선택지 · 저장값과 지난 기간은 선택지 검사 건너뜀)와 가격 기준일의 줄 선택(priceScheduleOn)
    last_modified: 2026-12-28T04:20:00Z
  - id: copy-rules
    resource: ../../src/store-products/copy-rules.ts
    title: 복사할 점포 적용 줄 선택(매핑 안 된 기간 줄 빼기 · 기본 줄 표준으로)
    last_modified: 2026-12-24T08:30:00Z
  - id: schedule-history
    resource: ../../src/store-products/schedule-history.ts
    title: 상품 리스트 일정 변경 이력 — 줄마다 등록 · 수정 · 삭제의 바뀐 뒤 값(replaceSchedules), 시각 T 의 값(storeSchedules · versionsOf · appliedAt · scheduleOnDate), 지난 기본(baseSpans)
    last_modified: 2026-12-28T06:00:00Z
  - id: schedule-history-migration
    resource: ../../prisma/migrations/20261228134012_team1_product_list_schedule_histories/migration.sql
    title: product_list_schedule_histories 표
    last_modified: 2026-12-28T04:20:00Z
  - id: base-dates-migration
    resource: ../../prisma/migrations/20261228134011_team1_product_list_schedule_base_dates/migration.sql
    title: 기본 줄에 시작일 · 종료일 — CHECK 넓힘 · 종료일 없는 기본 하나
    last_modified: 2026-12-24T08:30:00Z
  - id: store-schedule
    resource: ../../src/base-info/store-schedule.ts
    title: 점포 적용 날짜 규칙 — 그 날의 줄(판매) · 끝난 줄 · 기본 줄 이어짐
    last_modified: 2026-12-24T08:30:00Z
  - id: store-product-rows
    resource: ../../src/store-products/store-product-rows.ts
    title: 상품 줄 만들기와 본사 사용 분류 판정(isHqLiveCategory)
    last_modified: 2026-12-30T07:40:00Z
  - id: store-visibility
    resource: ../../src/base-info/store-visibility.ts
    title: 점포 노출 판정과 숨김 사유(픽업과 함께 씀)
    last_modified: 2026-12-18T09:00:00Z
  - id: store-products-dto
    resource: ../../src/store-products/dto/store-product.dto.ts
    title: 요청 형식 — 판매 설정 · 분류 1,000줄, 복사 대상 50곳
    last_modified: 2026-12-29T01:11:00Z
  - id: store-products-controller
    resource: ../../src/store-products/store-products.controller.ts
    title: /store-products 경로 열과 메뉴 권한
    last_modified: 2026-12-29T02:30:00Z
  - id: migration
    resource: ../../prisma/migrations/20261228134014_team1_store_products_menu/migration.sql
    title: 메뉴 「점포 상품 관리」와 PM000001 · BM000001 권한
    last_modified: 2026-12-18T02:35:25Z
  - id: e2e
    resource: ../../test/store-products-db.e2e-spec.ts
    title: 실제 DB e2e
    last_modified: 2026-12-31T00:51:10Z
---

# Routes

All under `@MenuPermission` (menu `/store-products`, under 기초정보관리 MN000016) and `@TargetBp()`. The migration gives every
right to PM000001 · BM000001 only, so **a franchise account gets 403 from the guard** until an operator grants its group the
menu. Rules marked "가맹 역할도 된다" below apply once that is done.

| Route | Right | Who | Does |
|---|---|---|---|
| `GET /store-products/stores` | read | scope | stores in the caller's scope, 본사 excluded, 폐점 included, 직영 first then name, then id. Declared before `:storeId` |
| `GET /store-products/:storeId` | read | scope | 점포 적용 — `base` (the DEFAULT row selling today), `plannedBases` (DEFAULT rows starting after today, from a copy 「익일부터」, by start date), period rows by start date, `baseHistories` (earlier bases by end date, below), and `choices` (standard first, then mapped active lists by name), `updatedAt` |
| `GET /store-products/:storeId/schedule-histories?productListId=&page=&pageSize=` | read | scope, 폐점 점포도 | 일정 변경 이력(PL-5) — every history row, newest `changedAt` first then id; `productListId` filters; `{ items, total, productLists }`, `productLists` being every list in that store's history by name, whatever the filter. Items: `changedAt`, `changeType` (`CREATE` · `UPDATE` · `DELETE`, 등록 · 수정 · 삭제 — the value after the change, or the deleted row's value), `changedByName` (null for the standard base the code made, or after a withdrawal erased the name), role, list and price-list names with deleted flags, dates |
| `PUT /store-products/:storeId` | update | BP roles | replaces every row; 409 for a 폐점 store (checked again under a `FOR SHARE` lock inside the write transaction, so a store closed meanwhile is 409 too — likewise for settings, categories and copy) or a stale `updatedAt` |
| `GET /store-products/:storeId/products?productListId=&priceDate=` | read | scope | that list's products with price on 가격 기준일 (below), visibility, sold-out, channels and option lines; a list not applied to the store is 400 |
| `GET /store-products/:storeId/schedule-products?productListScheduleId=` | read | scope, 폐점 점포도 | 「상품 보기」 — one 점포 적용 row's products with the general and promotion prices (below); 404 for a row of another store or none. A row whose 상품 리스트 is deleted is shown too, with `isProductListDeleted` (2026-12-30) |
| `PUT /store-products/:storeId/settings` | update | 가맹 역할도 된다 | `{ productListId, items }` — sold-out and per-channel on-sale of one 상품 리스트, up to 1,000 lines; 409 for 폐점 |
| `GET /store-products/:storeId/categories?productListId=` | read | scope | the list's category tree (standard → 표준 카테고리) and this store's use |
| `PUT /store-products/:storeId/categories` | update | 가맹 역할도 된다 | category use and the list-level 「카테고리 사용」 |
| `POST /store-products/:storeId/copy` | update | BP roles | copy 점포 적용 (and optionally categories · sales) to up to 50 stores; **200**, not 201 |

BP roles are PM · PA · BM · BA. A store out of scope, another BP's or the 본사 is 404.

# Which list a store is using

`product_list_schedules` holds one DEFAULT row per store and any number of PERIOD rows. A list is **applied** to a store when a
schedule row names it. The one exception is old data without a DEFAULT row: then the standard list counts as applied, and
`GET :storeId` shows it with `productListScheduleId: null`.
The products, categories and sales routes all go through that one check (`appliedList`), so a list that is mapped
(`store_product_lists`) but not scheduled is 400 there. A deleted list passes it for reading when a row still names it (only ended rows
can — deleting is refused while a row has not ended); writes refuse it (below).

# 가격 기준일 (`priceDate`)

One list can be scheduled in several periods with different price lists, so the products route prices **one day**
(user decision 2026-12-18; before that it used the first row naming the list, hiding the other periods' prices).
`priceScheduleOn` picks the row:

- The period containing the day (both ends included) beats the base row containing the day — base rows have dates too since
  2026-12-24 (below). If old data has overlapping periods, the later start wins, then the larger id. This repeats `pickOnDate`
  (`src/base-info/store-schedule.ts`), which 픽업 uses — **change both together**.
- Without `priceDate`, the list selling today as base is priced today; any other list on its first row's start date — a planned
  base (copy 「익일부터」) on tomorrow, a past period on its past start. When that first row is a base with no start that a copy
  「익일부터」 ended (the base from the beginning), the day is today and the list shows as not in use — it is not sold today
  (user decision 2026-12-28). The response's `priceDate` is the day actually used. A malformed or impossible date is 400.
- `priceSchedule` is that row (role, dates, price list names). It is **null when the list is not in use that day** — another
  period covers it, or it falls between its own periods. The products are still returned, at the standard price
  (`priceSource: STANDARD`) with no promotion (user decision 2026-12-18), so a standard price alone does not mean the list applies.
- `promotion` is given only when `priceDate` is inside the promotion's own period, while `promotion.status` is judged by
  **today**: a future `priceDate` can return a `SCHEDULED` promotion. `priceSchedule.promotionPriceListName` is the row's
  choice and stays even outside the promotion's period.
- Sold-out, channels, visibility and options do not depend on the date. The categories route takes no `priceDate` (400).
- Sold-out and channels are the chosen list's own (below). A deleted list is shown here when an ended row names it (2026-12-30):
  its products, that day's price lists (deleted ones too), the promotion and the 분류 of its 카테고리 리스트 — the one connected, else the
  last one that was connected and deleted (`categoryListOf`, through `deleted_product_list_id`), **whether or not the 상품 리스트 itself
  is deleted** (user decision 2026-12-31). The deleted 카테고리 리스트 is not used for a list the store still sells (`isSelling`: an open store
  with a row not yet ended), except for a past `priceDate` — the pickup menu reads only the connected one. The response carries
  `isProductListDeleted`; the categories route also carries `isCategoryListDeleted`. Without `priceDate` the day is the list's first
  row's start, as for any list not on today's base. It is read-only: saving 분류 사용 is 400 「삭제된 상품 리스트는 조회만 할 수
  있습니다.」 (checked again under the write lock, since a deleted list keeps its store mapping) and saving sold-out · channels the existing 400 「이 점포에서 쓸 수 없는 상품 리스트입니다.」. `visibility` is as of now,
  so every row of a deleted list is `HIDDEN` with `LIST_INACTIVE`.
- Only the saved 점포 적용 counts, not an unsaved draft on the screen.
- **The day's rows are the ones in force when that day ended** (KST 23:59:59.999, history included — below). The day is settled
  first — `priceDate`, or the default above from the current rows — and then the period covering it, else the base, is picked from
  those rows. A base changed today makes today the new base. A list that is only in history is not applied any more, so asking for it
  is the usual 400; ask with the current list and a past date, and `priceSchedule` shows that day's row (null if it was another list).

The general price is the general list's amount, else the standard price; 0 means free. The CHECK `price_lists_price_list_type_fields` guarantees a promotion has dates and a general list has none, so
the general list's period never matters.

# Products of one schedule row (`schedule-products`)

The 「상품 보기」 popup (user decision 2026-12-29) looks at a whole row, not at a day, so it differs from the products route:

- The row's `promotion` and its amounts come back **whatever the dates** — even when the promotion's period does not overlap the row's.
  The screen explains the period; the api does not judge it.
- `promotionAmount` is the promotion's base price only, and `promotionServicePrices` its per-channel prices. A product with channel
  prices only has `promotionAmount: null`, so **null does not mean "no promotion price"** — read both. 0 is free.
- Amounts are the price lists' current ones, for ended rows and deleted price lists too, and `visibility` is as of now.
- The products are the 상품 리스트's current members, also for ended rows — not a record of what was sold then.
- Options are not read (`productRowInclude` with `hasOptions` false): the response has none, and the standard list covers every product of the BP.
- Without `productListScheduleId` it is the base row covering today; a store with no such row gets the standard list at standard
  prices with `productListScheduleId: null`, as `base` in `GET :storeId`.
  `baseHistories` items carry no row id, so an earlier base cannot be opened here — a call without the id shows today's base instead.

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
The base row only matches the saved DEFAULT row that covers today, never a period with the same values — not an ended base (a
  「익일부터」 copy keeps it, pointing at a list that may since be deleted or unmapped) and not a planned one, the same test as
  `keepsBase` (2026-12-28, PR #404 review: sending an ended base's values made a deleted list today's base unchecked).

**Past dates do not change** (`pastError`, user decision 2026-12-23, PL-4), so the record of days already sold stays true. It runs
after the four checks above:
- a period that ended before today may be left out of the request — the server fills it from the saved row (PR #404 review, 2026-12-29); sent, it must come back exactly as saved, or the save is refused (「종료된 기간은 변경하거나 삭제할 수 없습니다.」 · 「지난 날짜에는 기간을 등록하거나 옮길 수 없습니다.…」). The 200-row limit counts only running and planned periods (400 「기간 상품 리스트는 200개까지 저장할 수 있습니다.」); the request itself takes up to 5,000, so a screen that still sends every ended row keeps working;
- `isSoldOut` · `services` (settings) and `isCategoryUsed` · `categories` (categories) may be left out but not sent as `null` — 400, not the 500 it was;
- a running period keeps its start, list and price lists, and only its end may move, to today or later;
- any other row starting before today is 400 「지난 날짜에는 기간을 등록하거나 옮길 수 없습니다…」. The screen (`apply-model`
  `pastErrors`) applies the same rule.

**A save replaces only the rows that changed** (`replaceSchedules`, below): a row equal to a saved one in all six values stays as
it is, every other saved row goes to the history and is deleted, and the new rows are inserted — all with one timestamp.

**The saved base is today's base** (A안, user decision 2026-12-24). The request still carries one base without dates. Ended base
rows stay as they are. If the base keeps today's list and price lists, today's row and any planned base stay. If it changes, the new
base applies from now and every planned base is removed; the new row takes over today's row's start date (so the base rows still join
without a gap). The screen warns before saving when `plannedBases` is not empty (「12-25부터 적용 예정인 기본(…)이 취소됩니다」).

# Saving sales and categories

Both batch their writes so the query count does not grow with the lines.

**Sales settings are per 상품 리스트** (`store_product_settings.product_list_id`, user decision 2026-12-24): the same product — and
its option lines — can be sold out in one list and on sale in another. The request names one `productListId`:
- it must be the standard list or one mapped to the store, not deleted (400 「이 점포에서 쓸 수 없는 상품 리스트입니다.」), and every
  product must be in it (400 「이 상품 리스트의 상품이 아닙니다.」; the standard list takes any BP product);
- removing a list from a store (적용 점포) keeps that store's settings of the list — they come back if it is mapped again;
- deleting a product or an option deletes its settings in every list, as before. There is no history of sold-out or channel changes.

Writes:
- read the existing settings once and match them in memory;
- `createManyAndReturn` for the missing rows;
- `updateMany` once per sold-out value;
- channels: `createMany({ skipDuplicates })`, then `updateMany` per channel and value.
- One request holding the same (product, option) twice is 400; the same channel twice in one line is a DTO 400.

**Categories:**
- a category is live at the 본사 only if it, its category list and its parent are all active (`isHqLiveCategory`, shared with
  product visibility);
- turning a category on that is not live there is 400 「본사에서 미사용으로 설정한 분류입니다.」; turning one off is always allowed;
- the list-level 「카테고리 사용」 does not exist on the standard list (400);
- it needs the store–list mapping, otherwise 409. That includes a mapping removed while the request ran, because the write
  is an `updateMany` checked by count.

# Copying to other stores

`POST :storeId/copy` `{ targetStoreIds, includeCategory, includeSales, applyFrom, updatedAt }`:

- BP roles only (403). A 폐점 source is 409, and so is a source `updatedAt` that differs from the stored one.
- Every target must be in scope, of the same BP, not the 본사, not 폐점, not the source and not repeated. Otherwise the whole
  request is one 400 「복사할 수 없는 점포가 있습니다.」. Only the targets' versions move.
- **점포 적용 is always copied** (`copySchedules`):
  - standard rows and rows of lists mapped to the target are copied as they are;
  - an unmapped period row is dropped and listed in `skipped`;
  - an unmapped base row becomes the standard list with no price lists, and is listed in `skipped` too.
  - `result` is `PARTIAL` when anything was skipped, otherwise `ALL`.
  - A source with no DEFAULT row gets a standard DEFAULT row, which does not count as skipped.
  - **`applyFrom`** is `TODAY` or `TOMORROW` (user decision 2026-12-23). The target's rows that end before that day stay, a period
    spanning it ends the day before, and everything from that day on is replaced. Only the source's rows from that day on are copied
    (`fromDate` · `applyFromDate` · `keptTargetRows`) — the source's planned bases too (user decision 2026-12-24). A target period that
    started today is replaced too when copying from today. 「That day」 and 「today」 are taken once, inside the write transaction
    (after the BP lock): when the lock wait crossed midnight, a start date taken before it made the copy rewrite the day that had just
    ended (PR #404 review).
  - **Base rows are dated by the copy** (2026-12-24): from tomorrow, the target's base selling today ends today and the source's base
    starts tomorrow, so today still sells the old base; a planned base the target already had is replaced, so two copies 「익일부터」
    on one day still leave one planned base. From today, today's base is replaced and the source's base takes over its start date.
    Adjacent base rows with the same values are joined back into one (`mergeBases`), so copying the same base changes nothing.
    `isBaseChain` checks the result (no gap, no overlap, the last row open) before anything is written; a broken chain is a 500.
  - The target's changed rows go to its history the same way as a save (below), at the real time. **The source's history is not
    copied.**
- `includeCategory`:
  - copies the source's `isCategoryUsed` onto each list that stayed on the target and is mapped there;
  - for those lists' categories and the 표준 카테고리, the target's category settings are replaced with the source's;
  - a category with no source row loses its target row, which means "used".
  - The standard category is always overwritten, even on a target whose base is not standard. Those settings are only
    read once the standard list is applied, so this shows nowhere today.
- `includeSales` copies per list (user decision 2026-12-24):
  - for each target, the lists are the standard list and the lists mapped to that target that are active and not deleted — the same
    condition as the schedule and category copy, so an inactive list reported as skipped keeps its own settings (PR #404 review);
  - the target's settings of those lists are deleted, then the source's settings of the same lists are recreated with their channels;
  - a source list not mapped to the target is not copied, and the target's settings of lists not mapped to it (kept after an
    unmapping) are left alone.
  - A product the target does not get back in a copied list is therefore 판매 · 품절 아님 there.

# Schedule history (`product_list_schedule_histories`)

A save used to delete and re-insert every row, so a change rewrote the past. Since 2026-12-24 (1팀 decision, PL-3 · PL-5) every
schedule row's 등록 · 수정 · 삭제 writes one row to `product_list_schedule_histories`, the same way as `work_schedule_histories` and
`store_change_histories` (user decision 2026-12-24): `change_type` `CREATE` · `UPDATE` with the value after the change, `DELETE` with
the deleted row's value, `created_at` the real time of the change, `created_by` who made it (null only for the standard base row the
code makes with a store or a BP).

- **Sales read only `product_list_schedules`, by date** (user decision 2026-12-24): the period covering today (KST), else the base row
  covering today (`pickOnDate` · `coversWhere`, `src/base-info/store-schedule.ts`). Base rows have a start and an end date when a copy
  「익일부터」 set them (null = open on that side); only one base row per store has no end date (unique index), and the app keeps them
  joined day after day (`isBaseChain`). The history is a record: emptying it does not change what is sold.
- **`replaceSchedules` (save, copy, list and price-list deletes, store creation)** keeps a row equal in all six values — role, list,
  general, promotion, start, end — and writes nothing for it. A new row that names a saved row (`pairWith` — the save sends each period's
  `productListScheduleId` from `GET :storeId`) is paired with that row: unchanged → nothing, changed → `UPDATE` of that row (2026-12-28 user
  decision, PR #404 review — guessing paired two periods of one list the wrong way round when both changed in one save). The save
  answers 400 「저장된 기간 줄을 찾을 수 없습니다. 화면을 다시 불러와 주세요.」 for a number that is not one of the store's saved period
  rows or is sent twice; a period without one (a new row, or an older screen) is guessed as before. The rest are paired (`pairChanges`): bases with the same start date first
  (a base changed from today keeps today's start; the trim of a copy 「익일부터」 keeps its start), then rows of the same role and list.
  A pair is **updated in place** (same `product_list_schedule_id`, `UPDATE`); an unpaired old row is deleted (`DELETE`), an unpaired new
  row inserted (`CREATE`). Order is delete → updates that set an end date → updates that open one → insert, because of the one-open-base
  unique index. A schedule row's `created_at` is when it was first registered; the change times are in the history.
- **The value at time T** of a schedule row is its latest history row with `created_at <= T`; a `DELETE` there means the row did not
  exist. A row with no history at all (none should be left — the migration wrote a `CREATE` for every row) counts as its current value
  from its `created_at` (`storeSchedules` · `versionsOf` · `appliedAt`). Of the values at T the period covering day D wins, else the base
  covering D; when two qualify the later change wins, then the later start, then the later id (`scheduleOnDate`). Before the first base
  existed, that first base counts.
- **Earlier bases** are base values that were replaced, plus ended base rows in the table (bases a copy 「익일부터」 ended). A value that
  changed only its dates while its row still holds the same list and price lists (the trim of a copy 「익일부터」) is not an earlier base.
  Who reads them:
  - the products route (at the end of `priceDate`, above);
  - `GET :storeId` `baseHistories` — every day from the first start of an earlier base to today gets that day's base (at its end);
    days decided by a base that has not ended (today's or planned) are dropped, the rest are joined into spans of equal list and price
    lists, the first starting `null` (`baseSpans`). The shape is unchanged;
  - the 쓰는 점포 check of a price list and of a 상품 리스트 (2026-12-30): of the rows changed today, a value they held at any time today
    (today's history rows, and the value at today's KST start — that row's last history row before it, unless a `DELETE`) that covered
    today may have sold or priced an order today, so it counts ([prices](/api/prices.md), [products](/api/products.md)). A base row that
    ended — before today — does not, nor a future period added and removed today.
- **Deleted lists stay on past rows** (user decision 2026-12-24). Deleting a price list or product list, and taking a store out of
  a list's 적용 점포, never touch an ended row (end before today, KST — a period or a base a copy ended) or a history row — they keep pointing at the deleted
  list. The rows those deletes still change (a closed or deleted store's base or running period; a store taken out of the list) go
  through `rewriteSchedules`, so they are replaced with history like a save. Reads join the lists whether deleted or not:
  `ScheduleRowDto` and `BaseHistoryDto` carry `isProductListDeleted`, `isGeneralPriceListDeleted` and `isPromotionPriceListDeleted`
  (false when there is no list), and the products route's `priceSchedule` carries the two price-list flags. A price list deleted
  later still prices the past day it was used on. The screen adds 「(삭제)」 after the name.
- Choices leave deleted lists out: `choices` (and its price lists), the product tab's list selector (the screen builds it from
  `base`, `plannedBases` and `periods`; since 2026-12-30 it may keep ended rows with `isProductListDeleted` and open them read-only), and the lists a copy can carry (only rows from `applyFrom` on are
  copied).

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
- The e2e cleanup (`deleteBaseInfo` in `test/hq-bp.ts`) deletes schedule history rows before price and product lists — the foreign
  keys are `RESTRICT`.

Two things the e2e cannot show:
- whether a 50-target copy with sales fits in 15 s;
- concurrent saves, because PGlite serialises sessions.
