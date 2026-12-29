import { PATH_METADATA } from '@nestjs/common/constants';
import { BpCodeGroupsController } from '../bp-code-groups/bp-code-groups.controller';
import { BpHolidaysController } from '../bp-holidays/bp-holidays.controller';
import { BpMastersController } from '../bp-masters/bp-masters.controller';
import { BpRoleGroupsController } from '../bp-role-groups/bp-role-groups.controller';
import { CodeGroupsController } from '../code-groups/code-groups.controller';
import { ContractSendController } from '../contracts/contract-send.controller';
import { ContractTemplatesController } from '../contracts/contract-templates.controller';
import { ContractsController } from '../contracts/contracts.controller';
import { InquiriesController } from '../inquiries/inquiries.controller';
import { SupportInquiriesController } from '../inquiries/support-inquiries.controller';
import { LeadsAdminController } from '../leads/leads-admin.controller';
import { OptionProductsController } from '../option-products/option-products.controller';
import { PlatformAdminsController } from '../platform-admins/platform-admins.controller';
import { collectApiMenuUrls } from '../platform-menus/api-menu-urls.service';
import { PlatformMenusController } from '../platform-menus/platform-menus.controller';
import { PayslipsController } from '../payslips/payslips.controller';
import { PlatformRoleGroupsController } from '../platform-role-groups/platform-role-groups.controller';
import { ProductBadgesController } from '../product-badges/product-badges.controller';
import { ProductListsController } from '../products/product-lists.controller';
import { ProductsController } from '../products/products.controller';
import { CategoriesController } from '../categories/categories.controller';
import { CategoryListsController } from '../categories/category-lists.controller';
import { PricesController } from '../prices/prices.controller';
import { StoreProductsController } from '../store-products/store-products.controller';
import { PublicHolidaysController } from '../public-holidays/public-holidays.controller';
import {
  PlatformFaqsController,
  PlatformNoticesController,
} from '../posts/posts.controller';
import {
  SupportFaqsController,
  SupportNoticesController,
} from '../posts/support-posts.controller';
import { RetirementController } from '../staff-members/retirement.controller';
import { StaffMemberSummaryController } from '../staff-members/staff-member-summary.controller';
import { StaffMembersController } from '../staff-members/staff-members.controller';
import { StoresController } from '../stores/stores.controller';
import { StaffMemberTodosController } from '../todos/staff-member-todos.controller';
import { TodosController } from '../todos/todos.controller';
import { WorkSchedulesController } from '../work-schedules/work-schedules.controller';
import { menuUrlOf } from './menu-permission.guard';
import { PasswordResetLinkAdminController } from './password-reset-link-admin.controller';

/**
 * 경로 방식 `@MenuPermission` 컨트롤러가 어느 메뉴로 판정되는지 — 컨트롤러 경로를 바꾸면 그 API 가 다른 메뉴(또는
 * 없는 메뉴, 모두 403)로 판정되므로, 바꾼 사람이 이 표와 메뉴 URL 마이그레이션을 함께 고치게 한다.
 *
 * 오른쪽 값은 마이그레이션이 넣은 menus.url 이다:
 * - `/stores`(MN000002) — 20261006000100_team1_initial_data
 * - `/staff-members`(MN000005) · `/contracts`(MN000006) · `/payslips`(MN000009) · `/work-schedules`(MN000010) ·
 *   `/todos`(MN000026)
 *   — 20261015110333_team3_menu_single_level_urls
 * - `/support-notices`(MN000035) · `/support-faqs`(MN000043) · `/support-inquiries`(MN000036)
 *   — 20261015150000_team3_support_menu_split
 * - `/platform-admins`(MN000213) · `/platform-role-groups`(MN000214) · `/platform-menus`(MN000215) ·
 *   `/code-groups`(MN000216) · `/bp-code-groups`(MN000014) · `/public-holidays`(MN000217) ·
 *   `/bp-holidays`(MN000015) · `/bp-masters`(MN000203) · `/bp-role-groups`(MN000013) — 20261019144438_team1_menu_single_level_urls
 * - `/platform-notices`(MN000219) · `/platform-faqs`(MN000220) · `/platform-inquiries`(MN000221) ·
 *   `/platform-leads`(MN000222) — 20261020161147_team3_community_menu_single_level_urls
 * - `/option-products` · `/product-badges`(코드는 DB 마다 다르다) — 20261216095746_team1_option_products_badges
 * - MN000017 `/products` — 20261006000100_team1_initial_data, 켜기는 20261217091151_team1_products_api
 * - MN000019 `/categories` — 20261006000100_team1_initial_data, 켜기는 20261217103515_team1_categories_menu
 * - MN000018 `/prices` — 20261006000100_team1_initial_data, 켜기는 20261217131334_team1_prices_menu
 * - `/store-products`(코드는 DB 마다 다르다) — 20261228134014_team1_store_products_menu
 */
const EXPECTED: [string, abstract new (...args: never[]) => unknown, string][] =
  [
    ['StoresController', StoresController, '/stores'],
    ['PlatformAdminsController', PlatformAdminsController, '/platform-admins'],
    [
      'PlatformRoleGroupsController',
      PlatformRoleGroupsController,
      '/platform-role-groups',
    ],
    ['PlatformMenusController', PlatformMenusController, '/platform-menus'],
    ['CodeGroupsController', CodeGroupsController, '/code-groups'],
    ['BpCodeGroupsController', BpCodeGroupsController, '/bp-code-groups'],
    ['BpMastersController', BpMastersController, '/bp-masters'],
    ['BpRoleGroupsController', BpRoleGroupsController, '/bp-role-groups'],
    ['PublicHolidaysController', PublicHolidaysController, '/public-holidays'],
    ['BpHolidaysController', BpHolidaysController, '/bp-holidays'],
    ['OptionProductsController', OptionProductsController, '/option-products'],
    ['ProductBadgesController', ProductBadgesController, '/product-badges'],
    ['ProductsController', ProductsController, '/products'],
    ['ProductListsController', ProductListsController, '/products'],
    ['CategoryListsController', CategoryListsController, '/categories'],
    ['CategoriesController', CategoriesController, '/categories'],
    ['PricesController', PricesController, '/prices'],
    ['StoreProductsController', StoreProductsController, '/store-products'],
    ['StaffMembersController', StaffMembersController, '/staff-members'],
    ['RetirementController', RetirementController, '/staff-members'],
    [
      'PasswordResetLinkAdminController',
      PasswordResetLinkAdminController,
      '/staff-members',
    ],
    [
      'StaffMemberTodosController',
      StaffMemberTodosController,
      '/staff-members',
    ],
    [
      'StaffMemberSummaryController',
      StaffMemberSummaryController,
      '/staff-members',
    ],
    ['PayslipsController', PayslipsController, '/payslips'],
    ['ContractsController', ContractsController, '/contracts'],
    ['ContractSendController', ContractSendController, '/contracts'],
    ['ContractTemplatesController', ContractTemplatesController, '/contracts'],
    ['TodosController', TodosController, '/todos'],
    ['WorkSchedulesController', WorkSchedulesController, '/work-schedules'],
    [
      'SupportInquiriesController',
      SupportInquiriesController,
      '/support-inquiries',
    ],
    ['InquiriesController', InquiriesController, '/platform-inquiries'],
    ['LeadsAdminController', LeadsAdminController, '/platform-leads'],
    [
      'PlatformNoticesController',
      PlatformNoticesController,
      '/platform-notices',
    ],
    ['PlatformFaqsController', PlatformFaqsController, '/platform-faqs'],
    ['SupportNoticesController', SupportNoticesController, '/support-notices'],
    ['SupportFaqsController', SupportFaqsController, '/support-faqs'],
  ];

describe('컨트롤러 경로 ↔ 메뉴 URL 대응', () => {
  it.each(EXPECTED)('%s 는 메뉴 %p 로 판정된다', (_name, cls, url) => {
    expect(menuUrlOf(Reflect.getMetadata(PATH_METADATA, cls) as unknown)).toBe(
      url,
    );
  });

  // 표의 컨트롤러가 모두 경로 방식이어야 API 권한 주소에 들어가 메뉴 관리에서 URL 이 고정된다.
  it('표의 컨트롤러는 모두 API 권한 주소로 모인다', () => {
    expect(collectApiMenuUrls(EXPECTED.map(([, cls]) => cls))).toEqual(
      new Set(EXPECTED.map(([, , url]) => url)),
    );
  });
});
