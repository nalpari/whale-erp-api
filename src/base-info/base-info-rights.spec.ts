import { MENU_PERMISSION } from '../auth/menu-permission.guard';
import { OptionProductsController } from '../option-products/option-products.controller';
import { ProductBadgesController } from '../product-badges/product-badges.controller';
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

  it('상품 리스트 — 상품을 담고 빼는 것은 리스트 수정이다', () =>
    expect(rightsOf(ProductListsController)).toEqual({
      list: read,
      detail: read,
      create,
      update,
      changeActive: update,
      addProduct: update,
      removeProduct: update,
      updateStores: update,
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
