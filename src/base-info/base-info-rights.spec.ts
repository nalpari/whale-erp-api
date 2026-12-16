import { MENU_PERMISSION } from '../auth/menu-permission.guard';
import { OptionProductsController } from '../option-products/option-products.controller';
import { ProductBadgesController } from '../product-badges/product-badges.controller';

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
