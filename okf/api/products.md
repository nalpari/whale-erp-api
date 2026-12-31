---
type: API
title: Products and product lists
description: 관리자 웹 기초정보관리 「상품 정보 관리」(MN000017, /products) — 단위 상품(/products)과 상품 리스트(/products/lists). 표준 상품 리스트 · 표준 카테고리는 BP 를 만들 때, 점포의 기본 노출 줄은 점포를 만들 때 넣는다. 저장은 화면 전체를 받고 남는 줄의 ID 를 지킨다. 활성화한 적이 있는 상품은 지울 수 없다.
tags: [admin, base-info, products, product-lists, storage, team1]
status: draft
generated: { by: claude-code/opus-5.6, at: 2026-12-31T04:09:00Z }
sources:
  - id: list-in-use
    resource: ../../src/products/list-in-use.ts
    title: 상품 · 카테고리 · 가격 리스트를 쓰는 점포, 적용 점포에서 빼려는 판매 점포와 409 LIST_IN_USE_BY_STORES
    last_modified: 2026-12-30T07:40:00Z
  - id: products-service
    resource: ../../src/products/products.service.ts
    title: ProductsService — 목록(상품 리스트 포함 여부) · 선택지 · 상세 · 등록 · 수정 · 상태 · 대상 점포 · 삭제
    last_modified: 2026-12-31T01:00:00Z
  - id: product-history
    resource: ../../src/products/product-history.ts
    title: 상품 변경 이력 — 저장 전후 비교, 바뀐 칸마다 한 줄
    last_modified: 2026-12-24T04:30:00Z
  - id: product-save
    resource: ../../src/products/product-save.ts
    title: 상품 저장의 아래 줄 — 카테고리 · 뱃지 · 점포 · 세트 구성 · 옵션 묶음
    last_modified: 2026-12-31T01:00:00Z
  - id: product-parts
    resource: ../../src/products/product-parts.ts
    title: 단위 상품과 상품 리스트가 같이 쓰는 것 — 상품 잠그고 읽기 · 고칠 수 있는 상품 리스트 · 미배정 · 점포 고르기 · 가격 줄 지우기
    last_modified: 2026-12-31T01:00:00Z
  - id: product-rules
    resource: ../../src/products/product-rules.ts
    title: 구성 검사 · 추가 가격을 따로 바꿨는지 · 프로모션 상태
    last_modified: 2026-12-16T08:18:52Z
  - id: product-images
    resource: ../../src/products/product-images.service.ts
    title: ProductImagesService — 목록 이미지 한 장
    last_modified: 2026-12-16T08:18:52Z
  - id: product-lists-service
    resource: ../../src/products/product-lists.service.ts
    title: ProductListsService — 목록 · 상세 · 담은 상품 쪽 조회 · 등록 · 복사 · 이름 · 상태 · 상품 담기(일괄) · 점포 · 삭제
    last_modified: 2026-12-31T04:09:00Z
  - id: standard-lists
    resource: ../../src/products/standard-lists.ts
    title: 표준 상품 리스트 · 표준 카테고리 만들기와 코드 채번
    last_modified: 2026-12-17T02:45:00Z
  - id: products-controller
    resource: ../../src/products/products.controller.ts
    title: /products 경로와 메뉴 권한
    last_modified: 2026-12-16T08:18:52Z
  - id: product-lists-controller
    resource: ../../src/products/product-lists.controller.ts
    title: /products/lists 경로와 메뉴 권한
    last_modified: 2026-12-31T04:09:00Z
  - id: products-module
    resource: ../../src/products/products.module.ts
    title: 컨트롤러 등록 순서
    last_modified: 2026-12-16T07:18:52Z
  - id: migration
    resource: ../../prisma/migrations/20261217091151_team1_products_api/migration.sql
    title: 채번 표 · 기존 BP 와 점포의 표준 행 · 메뉴 켜기
    last_modified: 2026-12-16T08:28:06Z
---

# Where the rules come from

Front's 기초정보 정책서 (`PL-` numbers below), the 1팀 logical ERD and the demo screens `master/products` ·
`master/product-lists`. The tables are in [Team 1 physical schema](/domain/team1-physical-schema.md).

# Routes

Both tabs are one menu, `/products`. The lists sit under it because the guard finds the menu by the first path segment.
BP: the target BP of `X-Bp-Code-Id`, as for [option products](/api/option-products.md) — no store scope.

| Route | Right | Notes |
|---|---|---|
| `GET /products` | read | `keyword` (name or code), `productType`, `categoryId`, `unassignedOnly`, `isActive`, `page`, `pageSize` 50 · 100. Newest first. `counts` is the two tabs' totals and ignores the filters. `productListId` adds `isInProductList` to each row (404 for a list the caller cannot edit, the standard one included); `excludeInProductList=true` with it drops the products already in that list from the page and from `total` — without `productListId` it is 400 |
| `GET /products/choices` | read | standard categories, active badges and options, open stores — so the form needs no right on those menus |
| `GET /products/:id` | read | everything the detail and the form show |
| `POST /products` | create | inactive, code PD+6 digits, joins the standard list |
| `PUT /products/:id` | update | the whole form plus `updatedAt`; a row left out is deleted |
| `PATCH /products/:id/active` | update | the switch; the first 활성 sets `firstActivatedAt` for good |
| `PUT /products/:id/stores` | update | the detail's [대상 점포 설정] |
| `PUT · DELETE /products/:id/image` | update | one multipart `file`, JPG · PNG, 5MB |
| `DELETE /products/:id` | delete | 409 once activated or while in a 세트 |
| `GET · POST /products/lists`, `GET · PUT · DELETE /products/lists/:id`, `PATCH /:id/active` | as above | POST and PUT take the name only |
| `POST /products/lists/:id/copies` | create | `{ name, includeStores }`, both required → 201 `{ productListId, updatedAt }` of the new list (below) |
| `GET /products/lists/:id/products` | read | the products in the list, rows shaped as the detail's `products`, same order (newest added first). `keyword`, `unassignedOnly`, `page`, `pageSize` 10 · 50 · 100 — 10 for the screen's fixed ten-row area |
| `POST /products/lists/:id/products` | update | `{ productIds, updatedAt? }`, 1–500 ids → 201 `{ addedCount, skippedCount, updatedAt }`. Repeated ids count once, products already in are skipped; an id that is missing or another BP's makes the whole call 404 and adds nothing (one transaction). Nothing added → the same `updatedAt`. A list that is missing, deleted or standard is 404, a stale `updatedAt` 409 |
| `PUT · DELETE /products/lists/:id/products/:productId` | update | add · remove, idempotent |
| `PUT /products/lists/:id/stores` | update | every applied store |

Every write but a delete answers the new `updatedAt`, so a screen that saves twice in a row (register, then image) does not
meet its own 409. The writes without a body for it — active, image, add · remove a product — take it as an **optional query,
`?updatedAt=`**, 409 when stale. A screen that goes on to save must send it: without the check it would receive a fresh
`updatedAt` over someone else's change and then overwrite that change with no 409. A list row's switch leaves it out.
After sending a new 묶음 or 연결 line, read the detail again before saving again — sent twice without ids, those rows are
deleted and remade.
`ProductListsController` is registered first; otherwise `/products/:id` would take `lists`.

# Not guessable

- **The standard 상품 리스트 and 표준 카테고리 always exist.** `ensureStandardLists` makes them where a BP is made
  ([signup](/api/admin-signup.md), [BP masters](/api/bp-masters.md)) and again, if missing, on product,
  store and 카테고리 리스트 creation and on the first read of the 표준 카테고리.
  The standard list is 404 on every list route: nobody renames, switches off or deletes it (정책서 3장, PL-38).
- **Every store but the 본사 has one `DEFAULT` schedule line** from creation, on the standard list (a store already closed when
  `20261217091151` ran has none). Unmapping a list from a store, or
  deleting the list, deletes the store's `PERIOD` lines on it and puts a `DEFAULT` line back on the standard list, price
  lists cleared. Leaving the line out would show the store a list it no longer has.
- **Codes come from `base_info_code_counters`,** not from the largest code: deleting a product removes the row, and
  "largest + 1" would hand its code out again.
- **Lock order is products → option-products → product-badges** (`lockBaseInfo`). A product save may register an option
  (`newOptionName`) and judges options and badges by their status, so it takes all three. Store creation takes
  `products` before the global store-code lock, or one BP's slow save would hold up every BP's store registration.
- **Surviving rows keep their ids.** An option line is matched within its 묶음 by option product and updated in place,
  because a store's 품절 and 노출 settings hang on `product_option_id`. Delete-and-insert would lose them silently.
- **`isPriceOverridden` is derived, never sent** (PL-45): a new line is overridden when its price differs from the option's own; a
  kept line sent with the price it had keeps its mark, even if the option's price has since come to match.
  Changing the option's price rewrites only the lines where it is false, and bumps those products' `updatedAt`
  so an open form gets a 409 instead of writing the old price back.
- **Leave `extraPriceAmount` out only for a line that follows the option's price.** An overridden line must send it, or it goes
  back to following. An omitted one takes the option's price at save time and
  follows it. Sending the price the form loaded would freeze an old one as overridden if it changed meanwhile.
- **Every write but creating a list (one insert) goes through `baseInfoWrite`,** as option and badge writes do — those wait for a
  product save, which holds their locks to its end. It takes the resource's lock, then the BP row `FOR KEY SHARE` (BP
  withdrawal locks BP → master account → stores, so taking a store or the creator's foreign key first could deadlock), allows
  15 seconds, and turns a timeout into a logged 503.
- **One product holds at most 200 옵션 묶음 and 1,000 option lines,** 연결 상품's included (400), so a save ends in time. `main.ts` raises the JSON
  body limit to 500KB for it; Express's 100KB stopped at about 800 lines with an English 413.
- **On the product form, inactive things stay but cannot be newly chosen** — categories, badges and options: kept ones pass, new ones
  are 409. The [category screen](/api/categories.md) does allow assigning to a 미사용 분류 (PL-21).
- **미배정 means no assignment to a *used* category** (the category and its parent active), so assigned only to 미사용
  categories counts too. `categoryId` filters the same way and covers the 2단계 below it.
- **A save that changes `categoryIds` bumps the standard tree's `updatedAt`,** so an open category screen gets a 409 instead of undoing
  it; the other way round, see [Categories](/api/categories.md).
- **Closed stores' mappings survive a save that leaves them out** (PL-3): the screen cannot offer them, so dropping them
  would erase history, nothing can unmap them, not even deleting the list — and they **do not block** switching a list off or deleting it (below). Removing the last open store of a product
  that has only closed ones left is a 400. Switching a product to 전체 점포 is the exception: it deletes every mapping,
  closed stores' included — rows exist only while `is_all_stores` is false.
- **A list's 쓰는 점포 are the open stores that chose it in 점포 상품 관리 on a line not yet ended** (user decision 2026-12-30,
  replacing the 2026-12-22 rule 「every applied open store」, which itself replaced PL-19's 「a list once applied to a store that
  closed can never be deleted」). A line counts when it names this list as `DEFAULT` or `PERIOD` and its `end_date` is empty or ≥ KST
  today (today's, planned and running ones); so does a line changed today, for a value it held today that covered today (today's
  history rows and the value at today's KST start — it may have sold an order earlier today; a future period added and removed
  today does not count). A store that is only in 적용 점포, or whose lines of this list have all ended, is not one. While there are
  any, 비활성 전환 (`PATCH :id/active` from active to inactive) and 삭제 answer 409 `{ code: 'LIST_IN_USE_BY_STORES', message, stores }`
  — each store `{ storeId, storeCode, name, storeTypeCode, storeStatusCode }`, name order — and the detail carries the same list as
  `inUseStores` (`isDeletable` is its emptiness), so the screen can show the popup before the button is pressed. The message is
  「점포 N곳이 점포 상품 관리에서 쓰는 상품 리스트라 비활성으로 바꿀 · 삭제할 수 없습니다. 점포 상품 관리에서 그 점포의 상품 리스트
  선택을 먼저 바꿔 주세요.」; 관리자 웹's tests compare these words exactly, so a change here is a change there.
- **Deleting keeps everything a past day needs** (2026-12-30). The list, its price lists and its 카테고리 리스트 are all only marked
  deleted — the 카테고리 리스트 since this change ([categories](/api/categories.md)), so its 분류, assignments and the stores' 분류 사용
  settings stay. The 적용 점포 mappings stay too (their `isCategoryUsed` is part of a past day), for open stores as for closed ones;
  every reader of mappings filters the list's flags. Ended lines keep pointing at the deleted lists (user decision 2026-12-24), and
  [store products](/api/store-products.md) shows that day's products, prices, promotions and 분류 from them, read-only. The only lines
  that still change are a deleted store's lines not yet ended (`rewriteSchedules`, with history: base back to the standard list, periods
  removed); a closed store's lines are left as the record of what it sold (PL-3). Other 프로모션 that used this list's general lists as
  기준가격 are cleared, since nothing would replace them. Taking a store out of 적용 점포 does the same as before: its base on this list goes
  back to standard and its running and future periods of the list are removed, ended ones stay, and its sold-out settings of the list are kept. The same rule
  guards [카테고리 리스트](/api/categories.md) (through its 상품 리스트) and [가격 리스트](/api/prices.md) (`src/products/list-in-use.ts`).
- **Copying a list takes its products, and its 적용 점포 only when `includeStores`** (user request 2026-12-31 — the checkbox of the
  copy popup). The copy is 비활성 like a new list even when the source is active, so no store can choose it before someone checks it.
  The products keep the source's order: the order is `created_at`, so the rows are written 1ms apart. 폐점 and deleted stores are left
  out silently, since a closed store cannot be newly applied (PL-3). Not copied: the 카테고리 리스트 (it has its own copy, `POST
  /categories/lists/:id/copies`, which takes a 상품 리스트 without one), the 가격 리스트, and what each store
  decides: its schedules, `is_category_used`, and the 품절 · 판매 채널 settings — those are per list (`store_product_settings`), so a
  product 품절 in the source is on sale in the copy. Names may repeat, as on registration. No `updatedAt` — it copies the source as it is now.
- **A store that sells from a list cannot be taken off it** (user decision 2026-12-24). `PUT /products/lists/:id/stores` answers
  the same 409 `LIST_IN_USE_BY_STORES` when a store it would drop has a schedule line on this list not yet ended — `DEFAULT` or
  `PERIOD`, `end_date` empty or ≥ KST today, future ones included (`scheduledStoresOfProductList`); a base line ended by a 익일부터
  copy does not count. `stores` holds only
  those, name order, and nothing is saved. The other applied stores — never put on a line, or only on ended period lines — and
  deleted stores still drop as before: their ended period lines are deleted, and a deleted store's lines are reset whatever their
  dates (period lines deleted, the `DEFAULT` line back to the standard list). It is the same line test as 쓰는 점포 above, limited to
  the stores being dropped and without the changed-today part.
- **The list detail still carries every product** (`products`), next to `productCount` and `unassignedCount`. `products` is
  deprecated: once 관리자 웹 reads `GET /products/lists/:id/products`, it goes, and the detail keeps only the counts — a list of
  thousands made the detail heavy (front request, 2026-12-22). Ship the api first, then front, then drop the field.
  The two counts are still taken from that full read; when `products` goes, they must become `count` queries or the detail stays
  as heavy as before.
- **Bulk add fails whole on a bad id** rather than skipping it: the popup only offers this BP's products, so an unknown id means
  a stale screen or a deleted product, and a silent partial add would hide that. A product is deleted for real (PL-14), so
  "deleted" and "missing" are the same 404.
- **Rows of one bulk add usually share a `createdAt`** (one `INSERT`), and ties fall back to `productId` descending — the most
  recently registered product first, not the order the popup picked them.
- **Removing a product from a list** deletes the price lines of that list's live price lists, each amount written to `price_change_histories`, and
  its category assignments. Prices are not restored by adding it back.
- **Deleting a product** removes every row that points at it, price history included, then the image files — after the
  commit, so a storage failure leaves an orphan file and an error log, not a half-deleted product.
- A replaced image's old row and file stay (`is_deleted`), as for store images.
- **`product_change_histories` keeps what changed, for developers only** (2026-12-24 user decision — no screen, no API). Product
  등록 · 수정 · 상태 · 적용 점포 saves compare the product before and after and write one row per changed field of the product,
  its option SETs and option lines (`CREATE` · `UPDATE`, values as text, names as they were — 사용 여부 too is a `CREATE` row
  `is_active` on create, as in the migration's rows), plus event rows for a later 사용 · 미사용 switch and for a removed SET or
  line. 상태 and 적용 점포 saves compare the product fields only: they take no option-product lock, so a base price applied
  meanwhile by another admin is not recorded as theirs. 세트 구성, 뱃지, 카테고리, 적용 점포 목록 and images are not recorded. An option product's new
  기본 가격 records `OPTION_PRODUCT_PRICE` on each line it changed (lines priced by hand are not touched). A 표준가격 change
  goes to `price_change_histories` in the same `change_batch_id`. Deleting a never-activated product deletes these rows too.

# Not there yet

[Price lists](/api/prices.md) have their own API. The per-store product screen has none yet, so a store shows only the standard list. The delete and unmap paths
above already handle price lines and per-store rows; the products e2e inserts them by hand.

# Rollout

Screens first — the migration turns MN000017 on and 관리자 웹 draws every menu it gets. Then `pnpm db:deploy` and replace the
api container at once: the new code without the migration fails signup, BP registration and store creation, and the old code after
it creates BPs and stores without the standard rows. `ensureStandardLists` heals such a BP at its next product,
store or 카테고리 리스트 creation, or when the category screen opens; a store made in that gap keeps no `DEFAULT` line and needs the SQL below. Run it only after every BP has its
standard list — it skips the stores of a BP without one, with no error:

```sql
INSERT INTO product_list_schedules (store_id, product_list_id, list_role)
SELECT s.store_id, l.product_list_id, 'DEFAULT'
  FROM stores s JOIN product_lists l ON l.bp_code_id = s.bp_code_id AND l.is_standard
 WHERE NOT s.is_hq AND NOT s.is_deleted AND s.store_status_code <> 'CLOSED'
   AND NOT EXISTS (SELECT 1 FROM product_list_schedules p WHERE p.store_id = s.store_id AND p.list_role = 'DEFAULT');
```
