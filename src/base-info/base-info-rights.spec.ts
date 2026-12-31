import { MENU_PERMISSION } from '../auth/menu-permission.guard';
import { CategoriesController } from '../categories/categories.controller';
import { CategoryListsController } from '../categories/category-lists.controller';
import { OptionProductsController } from '../option-products/option-products.controller';
import { ProductBadgesController } from '../product-badges/product-badges.controller';
import { PricesController } from '../prices/prices.controller';
import { ProductListsController } from '../products/product-lists.controller';
import { ProductsController } from '../products/products.controller';

const rightsOf = (controller: { prototype: object }) =>
  Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(controller.prototype))
      .filter(([name]) => name !== 'constructor')
      .map(([name, { value }]) => [
        name,
        Reflect.getMetadata(MENU_PERMISSION, value as object) as unknown,
      ]),
  );
const [read, create, update, remove] = [
  'read',
  'create',
  'update',
  'delete',
].map((action) => ({ action }));

describe('기초정보 경로의 메뉴 권한', () => {
  it('옵션 상품 — 즐겨찾기를 바꾸는 것은 수정 권한', () =>
    expect(rightsOf(OptionProductsController)).toEqual({
      list: read,
      favorites: read,
      nameAvailability: read,
      detail: read,
      create,
      update,
      changeActive: update,
      reorderFavorites: update,
      addFavorite: update,
      removeFavorite: update,
      remove,
    }));

  it('단위 상품 — 이미지 · 대상 점포는 수정 권한', () =>
    expect(rightsOf(ProductsController)).toEqual({
      list: read,
      choices: read,
      detail: read,
      create,
      update,
      changeActive: update,
      updateStores: update,
      putImage: update,
      removeImage: update,
      remove,
    }));

  it('상품 리스트 — 상품을 담고 빼는 것은 리스트 수정, 복사는 등록 권한', () =>
    expect(rightsOf(ProductListsController)).toEqual({
      list: read,
      detail: read,
      products: read,
      create,
      copy: create,
      update,
      changeActive: update,
      addProducts: update,
      addProduct: update,
      removeProduct: update,
      updateStores: update,
      remove,
    }));

  it('분류 — 순서와 상품 배정은 수정 권한', () =>
    expect(rightsOf(CategoriesController)).toEqual({
      create,
      reorder: update,
      update,
      updateProducts: update,
      remove,
    }));

  it('카테고리 리스트 — 복사는 등록 권한', () =>
    expect(rightsOf(CategoryListsController)).toEqual({
      list: read,
      choices: read,
      standard: read,
      detail: read,
      create,
      copyStandard: create,
      copy: create,
      update,
      remove,
    }));

  it('가격 리스트 — 기간 · 가격 저장은 수정 권한', () =>
    expect(rightsOf(PricesController)).toEqual({
      list: read,
      choices: read,
      table: read,
      histories: read,
      detail: read,
      create,
      saveItems: update,
      savePeriod: update,
      remove,
    }));

  it('상품 뱃지', () =>
    expect(rightsOf(ProductBadgesController)).toEqual({
      list: read,
      detail: read,
      create,
      update,
      changeActive: update,
      remove,
    }));
});
