---
type: API
title: Categories
description: 관리자 웹 기초정보관리 「카테고리 정보 관리」(MN000019, /categories) — 표준 카테고리와 카테고리 리스트(/categories/lists)의 2단계 분류 트리와 상품 배정. 있는 트리를 고치는 저장은 트리의 updatedAt 으로 낡은 화면을 가르고(리스트 등록 · 복사는 받지 않는다), 배정은 남길 상품 전부를 순서대로 보낸다. 상품 수정 화면과 서로의 배정을 덮어쓰지 않는다.
tags: [admin, base-info, categories, products, team1]
status: draft
generated: { by: claude-code/opus-5.5, at: 2026-12-31T01:00:00Z }
sources:
  - id: categories-soft-delete-migration
    resource: ../../prisma/migrations/20261230171706_team1_categories_soft_delete/migration.sql
    title: 분류 지움 표시
    last_modified: 2026-12-30T08:20:00Z
  - id: category-lists-soft-delete-migration
    resource: ../../prisma/migrations/20261230160928_team1_category_lists_soft_delete/migration.sql
    title: 카테고리 리스트 지움 표시
    last_modified: 2026-12-30T07:40:00Z
  - id: list-in-use
    resource: ../../src/products/list-in-use.ts
    title: 상품 · 카테고리 · 가격 리스트를 쓰는 점포와 409 LIST_IN_USE_BY_STORES
    last_modified: 2026-12-30T07:40:00Z
  - id: categories-service
    resource: ../../src/categories/categories.service.ts
    title: CategoriesService — 분류 추가 · 수정 · 순서 · 배정 · 삭제
    last_modified: 2026-12-31T01:00:00Z
  - id: category-lists-service
    resource: ../../src/categories/category-lists.service.ts
    title: CategoryListsService — 트리 조회 · 카테고리 리스트 목록 · 후보 · 등록 · 복사(표준 카테고리 포함) · 수정 · 삭제
    last_modified: 2026-12-30T07:40:00Z
  - id: category-copy
    resource: ../../src/categories/category-copy.ts
    title: 복사 창에서 체크한 분류만 복사(상위 1단계 자동 포함 · 원본에 없는 분류 400)
    last_modified: 2026-12-30T05:20:00Z
  - id: category-tree
    resource: ../../src/categories/category-tree.ts
    title: 트리 쓰기의 공통 앞부분 · 수정일시 올리기 · 분류 지우는 순서
    last_modified: 2026-12-30T07:40:00Z
  - id: categories-controller
    resource: ../../src/categories/categories.controller.ts
    title: /categories 경로와 메뉴 권한
    last_modified: 2026-12-30T05:20:00Z
  - id: category-lists-controller
    resource: ../../src/categories/category-lists.controller.ts
    title: /categories/lists 경로와 메뉴 권한
    last_modified: 2026-12-30T07:40:00Z
  - id: migration
    resource: ../../prisma/migrations/20261217103515_team1_categories_menu/migration.sql
    title: 메뉴 「카테고리 정보 관리」 켜기
    last_modified: 2026-12-17T01:55:00Z
---

# Where the rules come from

Front's 기초정보 정책서 5장 (PL-20 – 27), the 1팀 logical ERD and the demo screens `master/categories` · `categories-list`.
The tables came earlier ([Team 1 physical schema](/domain/team1-physical-schema.md)); products and product lists are
[their own API](/api/products.md).

# Routes

Both tabs are one menu, `/categories`. The BP is the target BP of `X-Bp-Code-Id`; a platform account without it gets a 400.

| Route | Right | Notes |
|---|---|---|
| `GET /categories/lists/standard` | read | the 표준 카테고리 tree |
| `GET /categories/lists/:id` | read | one 카테고리 리스트, the same shape |
| `GET /categories/lists` | read | every 카테고리 리스트 for the picker and the tab count, newest first, unpaged |
| `GET /categories/lists/choices` | read | 상품 리스트 with no 카테고리 리스트 yet |
| `POST /categories/lists` | create | name and 상품 리스트; starts 사용, without 분류 |
| `POST /categories/lists/standard/copies` | create | the 표준 카테고리 into a new 카테고리 리스트 (starts 사용); same body plus optional `categoryIds` |
| `POST /categories/lists/:id/copies` | create | the same body plus optional `categoryIds` |
| `PUT · DELETE /categories/lists/:id` | update · delete | name and 상태; the 상품 리스트 never changes |
| `POST /categories` | create | a 분류 in the tree `categoryListId`, under `parentCategoryId` or at the top |
| `PUT /categories/order` | update | every sibling, in the new order |
| `PUT · DELETE /categories/:id` | update · delete | name and 상태 |
| `PUT /categories/:id/products` | update | every product to keep, in order |

The tree answer holds the 분류 with their `productIds` in order and, once, every product that may be assigned
(`products`, in registration order, with `isUnassigned`). 표준 카테고리 offers every product of the BP (PL-24), a 카테고리
리스트 only the ones in its 상품 리스트 (PL-25).

# Not guessable

- **`updatedAt` is the tree's, never a 분류's.** Any change to a 분류 or an assignment moves it, so after one save the screen
  must use the `updatedAt` it got back. It is required in every body that changes an existing tree; the two DELETEs take it as an
  optional `?updatedAt=`. Creating and copying a list take none — a copy reads the source as it is now.
- **One route does 배정, 빼기, 모두 빼기, 순서 and 등록순.** It takes the whole list, which is only safe because of that
  `updatedAt`: without it a stale screen would drop what another admin just assigned.
- **The product form and this screen guard each other.** The form sends a product's whole `categoryIds`, so assigning or
  unassigning in the 표준 카테고리 (deleting a 분류 included) bumps those products' `updatedAt`, and a product save that
  changes categories bumps the standard tree's. Reordering bumps no product. A 카테고리 리스트 is not on the product form,
  so it bumps none. Deleting a product, or taking it out of a 상품 리스트, also bumps every tree that loses an assignment
  (`unassignProduct`).
- **Bumping products takes the `option-products` lock** after `products`: an option price change rewrites many product rows
  under that lock alone, and two such updates in different row orders deadlock.
- **A 1단계 holds products or 2단계, not both.** PL-20 lets a product sit at either level, but the ERD forbids mixing: no assignment
  to a 1단계 that has 2단계 (2026-11-27, marked 「1팀 확인 필요」 there) and no 2단계 under a 1단계 with products (2026-12-15). Both are 409.
- **A 미사용 분류 takes assignments** (PL-21) — only the product form refuses it — but they do not count: a product assigned only
  to 미사용 분류, or to 2단계 under a 미사용 1단계, is 미배정. This holds for 카테고리 리스트 too (ERD), though the demo script
  counts any assignment there.
- **The 표준 카테고리 is 404 on the list routes**, so nobody renames, switches off or deletes it (PL-23). It is copied only
  through its own route, `POST /categories/lists/standard/copies` (2026-12-30 user request) — `/categories/lists/<its id>/copies`
  is still 404. That route is declared before `:id/copies`, or `standard` would be read as an id. A BP without a 표준 카테고리 gets it
  made first, as on the first read. Its 분류 use the
  same routes as any other's. A BP without one (made by older code) gets it on first read, and before any 카테고리 리스트 is
  made — a list named 「표준 카테고리」 would otherwise block it, and product registration with it.
- **List names are unique in the BP as typed**, and 「표준 카테고리」 is taken. 분류 names may repeat.
- **A copy** keeps structure, 순서, 사용 여부 and the list's own 상태 (a copy of the 표준 카테고리 starts 사용), takes new CT · CL
  codes, and drops assignments of products not in the new 상품 리스트. Per-store 분류 settings are not copied.
- **`categoryIds` copies only the checked 분류** (2026-12-30 user request — the copy popup shows the source tree with a checkbox per
  분류). Absent means every 분류, as before; an empty array or `null` is 400. A checked 2단계 brings its 1단계 along, since a 2단계 cannot
  stand without one; a checked 1단계 does not bring its 2단계 — the screen checks them itself. An id that is not in the source tree
  is 400 and nothing is made — checked before the list is made, so it comes before the name and 상품 리스트 409s
  (`pickCopiedCategories`). A 1단계 brought along this way has no assignments of its own to carry, since a
  1단계 with 2단계 cannot hold products — an app rule, not the database's; such a row would be copied too. Gaps left in `displayOrder` by unchecked siblings are kept as they are.
- **SC · CL codes have four digits and are never reissued**, across all of a BP's lists; a copy spends one CL per copied 분류 (a 1단계 brought
  along included). After 9,999 the
  answer is 409.
- **Deleting a 분류 only marks it** (user decision 2026-12-30, replacing PL-27's real delete — migration
  `20261230171706_team1_categories_soft_delete`): `categories.is_deleted` is set on it and its 2단계, and the assignments and the
  stores' 분류 사용 settings stay. Since a 1단계 never stays live under a deleted parent, a 분류 is live when its own row is: every read —
  the tree, sibling order, a new 분류's order, the 상품 화면's choices and `categories`, 미배정 (`USED_CATEGORY`), 점포 상품 관리's tabs and
  rows, the pickup menus, copying — filters `isDeleted: false`, and every write route answers a deleted 분류 404 (as a parent, 400). A 1단계
  whose 2단계 are all deleted can hold products again. Codes are still never reissued.
- **Deleting a 카테고리 리스트 only marks it** (user decision 2026-12-30 — before, it was real like a 분류). Its 분류, assignments and the
  stores' 분류 사용 settings stay, so [store products](/api/store-products.md) can show a past day of a list that was deleted. The row gets
  `is_deleted`, its `product_list_id` is cleared and the 상품 리스트 goes into `deleted_product_list_id`
  (`softDeleteCategoryLists`, migration `20261230160928_team1_category_lists_soft_delete`): the 1:1 unique stays among live lists, so the
  상품 리스트 becomes a candidate again and may get a new 카테고리 리스트, and the name is unique among live lists only (partial unique).
  Codes are still never reissued. A deleted list is gone from every route here — the list, the tree (404), edits, 분류 · assignment writes
  and copying as a source (`categoryWrite` adds `isDeleted: false`); readers that reach a list through its 상품 리스트 miss it because the
  link is cleared. Deleting a 상품 리스트 marks its 카테고리 리스트 the same way ([products](/api/products.md)).
- **A 카테고리 리스트 in use cannot be switched off or deleted** (user decision 2026-12-22, narrowed 2026-12-30). Its 쓰는 점포 are those
  of its 상품 리스트 — open stores that chose it in 점포 상품 관리 on a base or period line not yet ended ([products](/api/products.md)); being in
  적용 점포 alone no longer counts. Saving `isActive: false` on a used list (`PUT /categories/lists/:id`,
  only when it was 사용) and `DELETE` answer 409 `{ code: 'LIST_IN_USE_BY_STORES', message, stores }`; the tree carries them as
  `inUseStores`, which is always empty for the 표준 카테고리. A name change that keeps it 사용 goes through.
  The message is 「점포 N곳이 점포 상품 관리에서 쓰는 상품 리스트의 카테고리 리스트라 미사용으로 바꿀 · 삭제할 수 없습니다. 점포 상품
  관리에서 그 점포의 상품 리스트 선택을 먼저 바꿔 주세요.」 (2026-12-30).

# Rollout

The migration only turns MN000019 on, with all rights for PM000001 · BM000001. Put the screen out first — 관리자 웹 draws
every menu it gets — then `pnpm db:deploy`, then replace the api container. Other role groups get the menu from 권한 관리.
