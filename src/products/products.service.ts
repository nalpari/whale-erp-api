import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import {
  baseInfoBpId,
  baseInfoWrite,
  lockBaseInfo,
} from '../base-info/base-info-caller';
import { unassignProduct } from '../categories/category-tree';
import { adminNames } from '../common/admin-names';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateProductDto,
  ListProductsQueryDto,
  SaveProductDto,
  UpdateProductDto,
  UpdateProductStoresDto,
} from './dto/product.dto';
import type {
  CreateProductResponseDto,
  ProductChoicesResponseDto,
  ProductDetailResponseDto,
  ProductOptionSetDto,
  ProductPageResponseDto,
  UpdateProductResponseDto,
} from './dto/product.response.dto';
import { recordPriceChanges } from '../prices/price-history';
import { IMAGE_SELECT, ProductImagesService } from './product-images.service';
import {
  categoriesOf,
  CATEGORY_SELECT,
  editableList,
  findProduct,
  idsMatching,
  LIVE_STORE,
  PRICE_LIST_SELECT,
  priceListOf,
  PRODUCT_LIST_NOT_FOUND,
  PRODUCT_NOT_FOUND,
  STORE_SELECT,
  tabCounts,
  USED_CATEGORY,
} from './product-parts';
import {
  changeMeta,
  productOnly,
  recordProductChanges,
  snapshotProduct,
} from './product-history';
import { assertComposition } from './product-rules';
import {
  assertNotInSet,
  saveBadges,
  saveCategories,
  saveComposition,
  type SaveContext,
  saveStores,
} from './product-save';
import { ensureStandardLists, nextBaseInfoCode } from './standard-lists';

type Tx = Prisma.TransactionClient;

/** 표준 카테고리의 지우지 않은 분류(2026-12-30 — 분류도 지움 표시) */
const STANDARD = {
  categoryList: { isStandard: true },
  isDeleted: false,
} as const;
const LIVE_IMAGE = { where: { isDeleted: false }, take: 1 } as const;

const OPTION_SET_SELECT = {
  productOptionSetId: true,
  productComponentId: true,
  name: true,
  isRequired: true,
  isMultiple: true,
  isActive: true,
  productOptions: {
    orderBy: { displayOrder: 'asc' },
    select: {
      productOptionId: true,
      optionProductId: true,
      extraPriceAmount: true,
      isPriceOverridden: true,
      maxQuantity: true,
      defaultQuantity: true,
      isDefault: true,
      isActive: true,
      optionProduct: {
        select: {
          optionProductCode: true,
          name: true,
          extraPriceAmount: true,
          isActive: true,
        },
      },
    },
  },
} as const satisfies Prisma.ProductOptionSetSelect;

/**
 * 관리자 웹 「상품 정보 관리 › 단위 상품」(`/products`). 기초정보 정책서 4장과 데모 master/products.
 *
 * - 상품은 BP 하나에 한 벌이고 만들면 비활성이다. 표준 상품 리스트에는 늘 담긴다(정책서 3장).
 * - 한 번이라도 활성이던 상품은 지울 수 없다(PL-14). 아니면 가리키는 행까지 실제로 지운다.
 * - 저장은 화면 전체를 받는다. 쓰기는 BP 마다 products 잠금에 줄을 서고, 등록 · 수정 · 삭제는 lockForSave 도 잡는다.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ProductImagesService,
  ) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
    query: ListProductsQueryDto,
  ): Promise<ProductPageResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const { page, pageSize, keyword, isActive, productType, categoryId } =
      query;
    const { productListId, excludeInProductList } = query;
    if (
      productListId !== undefined &&
      !(await this.prisma.productList.count({
        where: { ...editableList(bpCodeId), productListId },
      }))
    )
      throw new NotFoundException(PRODUCT_LIST_NOT_FOUND);
    const used = { category: { ...STANDARD, ...USED_CATEGORY } };
    const where: Prisma.ProductWhereInput = {
      bpCodeId,
      ...(isActive !== undefined && { isActive }),
      ...(productType && { productType }),
      ...(keyword && {
        productId: {
          in: await idsMatching(this.prisma, bpCodeId, keyword, 'products'),
        },
      }),
      AND: [
        query.unassignedOnly ? { categoryProducts: { none: used } } : {},
        productListId !== undefined && excludeInProductList
          ? { productListItems: { none: { productListId } } }
          : {},
        categoryId
          ? {
              categoryProducts: {
                some: {
                  AND: [
                    used,
                    {
                      category: {
                        OR: [{ categoryId }, { parentCategoryId: categoryId }],
                      },
                    },
                  ],
                },
              },
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { productId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          productId: true,
          productCode: true,
          productType: true,
          name: true,
          standardPriceAmount: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          productImageFiles: { ...LIVE_IMAGE, select: { storageKey: true } },
          categoryProducts: {
            where: { category: STANDARD },
            select: CATEGORY_SELECT,
          },
          _count: {
            select: {
              productOptionSets: true,
              productListItems: {
                where: { productList: { isStandard: false, isDeleted: false } },
              },
            },
          },
        },
      }),
      this.prisma.product.count({ where }),
    ]);
    const [counts, thumbnails, inList] = await Promise.all([
      tabCounts(this.prisma, bpCodeId),
      this.images.thumbnailUrls(
        rows.map((r) => r.productImageFiles[0]?.storageKey),
      ),
      productListId !== undefined
        ? this.prisma.productListItem
            .findMany({
              where: {
                productListId,
                productId: { in: rows.map((r) => r.productId) },
              },
              select: { productId: true },
            })
            .then((r) => new Set(r.map((i) => i.productId)))
        : undefined,
    ]);
    const items = rows.map((row, i) => {
      const categories = categoriesOf(row.categoryProducts);
      return {
        productId: row.productId,
        productCode: row.productCode,
        productType: row.productType,
        name: row.name,
        standardPriceAmount: row.standardPriceAmount,
        isActive: row.isActive,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        categories,
        isUnassigned: !categories.some((c) => c.isUsed),
        productListCount: row._count.productListItems,
        optionSetCount: row._count.productOptionSets,
        thumbnailUrl: thumbnails[i],
        ...(inList && { isInProductList: inList.has(row.productId) }),
      };
    });
    return { items, total, counts };
  }

  /** 등록 · 수정 화면의 선택지 — 옵션 · 뱃지 · 점포 메뉴의 권한이 없어도 이 화면을 쓸 수 있게 한 번에 준다. */
  async choices(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<ProductChoicesResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const live = { bpCodeId, isDeleted: false, isActive: true };
    const byOrder = [
      { displayOrder: 'asc' },
      { categoryId: 'asc' },
    ] satisfies Prisma.CategoryOrderByWithRelationInput[];
    const category = { categoryId: true, name: true, isActive: true } as const;
    const [categories, badges, options, stores] = await Promise.all([
      this.prisma.category.findMany({
        where: {
          categoryList: { bpCodeId, isStandard: true },
          depth: 1,
          isDeleted: false,
        },
        orderBy: byOrder,
        select: {
          ...category,
          children: {
            where: { isDeleted: false },
            orderBy: byOrder,
            select: category,
          },
        },
      }),
      this.prisma.productBadge.findMany({
        where: live,
        orderBy: [{ createdAt: 'asc' }, { productBadgeId: 'asc' }],
        select: { productBadgeId: true, name: true, color: true },
      }),
      this.prisma.optionProduct.findMany({
        where: live,
        orderBy: [{ name: 'asc' }, { optionProductId: 'asc' }],
        select: {
          optionProductId: true,
          optionProductCode: true,
          name: true,
          extraPriceAmount: true,
          favorites: { select: { displayOrder: true } },
        },
      }),
      this.prisma.store.findMany({
        where: {
          bpCodeId,
          isDeleted: false,
          isHq: false,
          storeStatusCode: { not: 'CLOSED' },
        },
        orderBy: [{ name: 'asc' }, { storeId: 'asc' }],
        select: STORE_SELECT,
      }),
    ]);
    return {
      categories,
      badges,
      optionProducts: options.map(({ favorites, ...option }) => ({
        ...option,
        favoriteOrder: favorites[0]?.displayOrder ?? null,
      })),
      stores,
    };
  }

  async detail(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
  ): Promise<ProductDetailResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const row = await this.prisma.product.findFirst({
      where: { productId, bpCodeId },
      include: {
        productImageFiles: { ...LIVE_IMAGE, select: IMAGE_SELECT },
        categoryProducts: {
          where: { category: { isDeleted: false } },
          select: CATEGORY_SELECT,
        },
        productBadgeMappings: {
          orderBy: [{ createdAt: 'asc' }, { productBadgeId: 'asc' }],
          select: {
            productBadge: {
              select: {
                productBadgeId: true,
                name: true,
                color: true,
                isActive: true,
              },
            },
          },
        },
        components: {
          orderBy: { displayOrder: 'asc' },
          select: {
            productComponentId: true,
            componentProductId: true,
            componentProduct: {
              select: { productCode: true, name: true, isActive: true },
            },
          },
        },
        productOptionSets: {
          orderBy: { displayOrder: 'asc' },
          select: OPTION_SET_SELECT,
        },
        productStoreMappings: {
          where: LIVE_STORE,
          orderBy: [{ store: { name: 'asc' } }, { storeId: 'asc' }],
          select: {
            store: { select: { ...STORE_SELECT, storeStatusCode: true } },
          },
        },
        productListItems: {
          where: { productList: { isDeleted: false } },
          orderBy: { productListId: 'asc' },
          select: {
            productList: {
              select: {
                productListId: true,
                name: true,
                isActive: true,
                isStandard: true,
                categoryList: { select: { categoryListId: true, name: true } },
                priceLists: {
                  where: { isDeleted: false },
                  orderBy: { priceListId: 'asc' },
                  select: {
                    ...PRICE_LIST_SELECT,
                    priceListItems: {
                      where: { productId },
                      select: { basePriceAmount: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException(PRODUCT_NOT_FOUND);
    const lists = row.productListItems.map((i) => i.productList);
    const ownLists = lists.filter((l) => !l.isStandard);
    const standard = await this.prisma.categoryList.findFirst({
      where: { bpCodeId, isStandard: true },
      select: { categoryListId: true },
    });
    const categoriesIn = (categoryListId: number | undefined) =>
      categoriesOf(
        row.categoryProducts.filter(
          (c) => c.category.categoryListId === categoryListId,
        ),
      );
    const categories = categoriesIn(standard?.categoryListId);
    const [image] = row.productImageFiles;
    const [names, setProductCount] = await Promise.all([
      adminNames(this.prisma, [row.createdBy, row.updatedBy]),
      this.prisma.product.count({
        where: { components: { some: { componentProductId: productId } } },
      }),
    ]);
    const setsOf = (componentId: number | null) =>
      row.productOptionSets
        .filter((s) => s.productComponentId === componentId)
        .map(optionSetOf);
    return {
      productId,
      productCode: row.productCode,
      productType: row.productType,
      name: row.name,
      nameEn: row.nameEn,
      nameJa: row.nameJa,
      nameZhHans: row.nameZhHans,
      nameZhHant: row.nameZhHant,
      description: row.description,
      taxType: row.taxType,
      standardPriceAmount: row.standardPriceAmount,
      isActive: row.isActive,
      image: image ? await this.images.imageOf(image) : null,
      categories,
      isUnassigned: !categories.some((c) => c.isUsed),
      badges: row.productBadgeMappings.map((m) => m.productBadge),
      components: row.components.map((c) => ({
        productComponentId: c.productComponentId,
        componentProductId: c.componentProductId,
        ...c.componentProduct,
        optionSets: setsOf(c.productComponentId),
      })),
      optionSets: setsOf(null),
      isAllStores: row.isAllStores,
      stores: row.productStoreMappings.map((m) => m.store),
      productLists: ownLists.map(({ productListId, name, isActive }) => ({
        productListId,
        name,
        isActive,
      })),
      categoryLists: ownLists.flatMap(({ productListId, categoryList }) =>
        categoryList
          ? {
              ...categoryList,
              productListId,
              categories: categoriesIn(categoryList.categoryListId),
            }
          : [],
      ),
      priceLists: lists.flatMap((l) =>
        l.priceLists.map((p) => ({
          ...priceListOf(p),
          productListId: l.productListId,
          basePriceAmount: p.priceListItems[0]?.basePriceAmount ?? null,
        })),
      ),
      firstActivatedAt: row.firstActivatedAt,
      setProductCount,
      isDeletable: !row.firstActivatedAt && setProductCount === 0,
      createdAt: row.createdAt,
      createdByName: names.get(row.createdBy) ?? null,
      updatedAt: row.updatedAt,
      updatedByName: names.get(row.updatedBy) ?? null,
    };
  }

  async create(
    callerId: number,
    bp: TargetBpContext,
    dto: CreateProductDto,
  ): Promise<CreateProductResponseDto> {
    assertComposition(dto);
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      await lockForSave(tx, bpCodeId);
      const productListId = await ensureStandardLists(tx, bpCodeId);
      const product = await tx.product.create({
        data: {
          ...fieldsOf(dto),
          bpCodeId,
          productCode: await nextBaseInfoCode(tx, bpCodeId, 'PD'),
          createdBy: callerId,
          updatedBy: callerId,
        },
        select: { productId: true, productCode: true, updatedAt: true },
      });
      const { productId } = product;
      await tx.productListItem.create({
        data: { productListId, productId, createdBy: callerId },
      });
      await saveParts({ tx, bpCodeId, productId, by: callerId }, dto);
      const meta = changeMeta(callerId);
      await recordProductChanges(
        tx,
        null,
        await snapshotProduct(tx, productId),
        meta,
      );
      await recordPriceChanges(
        tx,
        'CREATE',
        [
          {
            productId,
            priceListId: null,
            beforeAmount: null,
            afterAmount: dto.standardPriceAmount,
          },
        ],
        meta,
      );
      return product;
    });
  }

  async update(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
    dto: UpdateProductDto,
  ): Promise<UpdateProductResponseDto> {
    assertComposition(dto);
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      await lockForSave(tx, bpCodeId);
      const before = await findProduct(tx, bpCodeId, productId, dto.updatedAt);
      if (before.productType === 'SINGLE' && dto.productType === 'SET')
        await assertNotInSet(tx, productId, '세트 상품으로 바꿀 수 있습니다');
      const meta = changeMeta(callerId);
      const snapshot = await snapshotProduct(tx, productId);
      await saveParts({ tx, bpCodeId, productId, by: callerId }, dto);
      if (before.standardPriceAmount !== dto.standardPriceAmount)
        await recordPriceChanges(
          tx,
          'UPDATE',
          [
            {
              productId,
              priceListId: null,
              beforeAmount: before.standardPriceAmount,
              afterAmount: dto.standardPriceAmount,
            },
          ],
          meta,
          new Map([[productId, dto.name]]),
        );
      const saved = await tx.product.update({
        where: { productId },
        data: { ...fieldsOf(dto), updatedBy: callerId },
        select: { updatedAt: true },
      });
      await recordProductChanges(
        tx,
        snapshot,
        await snapshotProduct(tx, productId),
        meta,
      );
      return saved;
    });
  }

  /** 상태 스위치 — 목록 줄에서도 누르므로 updatedAt 은 보냈을 때만 본다. 처음 켠 일시는 한 번만 적는다(PL-14). */
  async changeActive(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
    isActive: boolean,
    updatedAt?: string,
  ): Promise<UpdateProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      const { firstActivatedAt } = await findProduct(
        tx,
        bpCodeId,
        productId,
        updatedAt,
      );
      const snapshot = await snapshotProduct(tx, productId);
      const saved = await tx.product.update({
        where: { productId },
        data: {
          isActive,
          ...(isActive &&
            !firstActivatedAt && { firstActivatedAt: new Date() }),
          updatedBy: callerId,
        },
        select: { updatedAt: true },
      });
      await recordProductChanges(
        tx,
        snapshot,
        productOnly(snapshot, await snapshotProduct(tx, productId)),
        changeMeta(callerId),
      );
      return saved;
    });
  }

  /** 상세의 [대상 점포 설정] */
  async updateStores(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
    dto: UpdateProductStoresDto,
  ): Promise<UpdateProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(this.prisma, 'products', bpCodeId, async (tx) => {
      await findProduct(tx, bpCodeId, productId, dto.updatedAt);
      const snapshot = await snapshotProduct(tx, productId);
      await saveStores({ tx, bpCodeId, productId, by: callerId }, dto);
      const saved = await tx.product.update({
        where: { productId },
        data: { isAllStores: dto.isAllStores, updatedBy: callerId },
        select: { updatedAt: true },
      });
      await recordProductChanges(
        tx,
        snapshot,
        productOnly(snapshot, await snapshotProduct(tx, productId)),
        changeMeta(callerId),
      );
      return saved;
    });
  }

  /** 한 번도 활성화하지 않은 상품만 — 가리키는 행을 바깥부터 모두 지운다(가격 변경 이력 2026-12-16 · 상품 변경 이력 2026-12-24 사용자 결정). */
  async remove(
    callerId: number,
    bp: TargetBpContext,
    productId: number,
  ): Promise<void> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const keys = await baseInfoWrite(
      this.prisma,
      'products',
      bpCodeId,
      async (tx) => {
        await lockForSave(tx, bpCodeId);
        const { firstActivatedAt } = await findProduct(tx, bpCodeId, productId);
        if (firstActivatedAt)
          throw new ConflictException(
            '판매한 적이 있는 상품은 삭제할 수 없습니다. 비활성으로 바꿔 주세요.',
          );
        await assertNotInSet(tx, productId, '삭제할 수 있습니다');
        const where = { productId };
        const images = await tx.productImageFile.findMany({
          where,
          select: { storageKey: true },
        });
        await tx.storeProductServiceSetting.deleteMany({
          where: { storeProductSetting: where },
        });
        await tx.storeProductSetting.deleteMany({ where });
        await tx.productOption.deleteMany({
          where: { productOptionSet: where },
        });
        await tx.productOptionSet.deleteMany({ where });
        await tx.productComponent.deleteMany({ where });
        await tx.productStoreMapping.deleteMany({ where });
        await tx.productBadgeMapping.deleteMany({ where });
        await unassignProduct(tx, where, callerId);
        await tx.priceListItemServicePrice.deleteMany({
          where: { priceListItem: where },
        });
        await tx.priceListItem.deleteMany({ where });
        await tx.priceChangeHistory.deleteMany({ where });
        await tx.productChangeHistory.deleteMany({ where });
        await tx.productListItem.deleteMany({ where });
        await tx.productImageFile.deleteMany({ where });
        await tx.product.delete({ where });
        return images.map((i) => i.storageKey);
      },
    );
    await this.images.deleteFiles(keys);
  }
}

/** 상품 저장은 옵션 상품을 등록하고 뱃지 · 옵션의 상태를 읽어 판단한다 — products(baseInfoWrite)에 이어 정한 순서로 잠근다. */
async function lockForSave(tx: Tx, bpCodeId: number): Promise<void> {
  await lockBaseInfo(tx, 'option-products', bpCodeId);
  await lockBaseInfo(tx, 'product-badges', bpCodeId);
}

async function saveParts(ctx: SaveContext, dto: SaveProductDto): Promise<void> {
  await saveCategories(ctx, dto.categoryIds);
  await saveBadges(ctx, dto.badgeIds);
  await saveStores(ctx, dto);
  await saveComposition(ctx, dto);
}

function fieldsOf(dto: SaveProductDto) {
  return {
    productType: dto.productType,
    name: dto.name,
    nameEn: dto.nameEn ?? null,
    nameJa: dto.nameJa ?? null,
    nameZhHans: dto.nameZhHans ?? null,
    nameZhHant: dto.nameZhHant ?? null,
    description: dto.description ?? null,
    taxType: dto.taxType,
    standardPriceAmount: dto.standardPriceAmount,
    isAllStores: dto.isAllStores,
  };
}

function optionSetOf(
  set: Prisma.ProductOptionSetGetPayload<{ select: typeof OPTION_SET_SELECT }>,
): ProductOptionSetDto {
  return {
    productOptionSetId: set.productOptionSetId,
    name: set.name,
    isRequired: set.isRequired,
    isMultiple: set.isMultiple,
    isActive: set.isActive,
    options: set.productOptions.map(({ optionProduct, ...option }) => ({
      ...option,
      optionProductCode: optionProduct.optionProductCode,
      name: optionProduct.name,
      baseExtraPriceAmount: optionProduct.extraPriceAmount,
      isOptionProductActive: optionProduct.isActive,
    })),
  };
}
