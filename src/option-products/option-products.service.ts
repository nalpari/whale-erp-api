import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, baseInfoWrite } from '../base-info/base-info-caller';
import { nameKey } from '../base-info/name-key';
import { isSameMillisecond } from '../common/updated-at';
import { PrismaService } from '../prisma/prisma.service';
import { changeMeta, optionProductPriceRow } from '../products/product-history';
import type {
  CreateOptionProductDto,
  ListOptionProductsQueryDto,
  UpdateOptionProductDto,
} from './dto/option-product.dto';
import type {
  CreateOptionProductResponseDto,
  FavoriteOptionProductListResponseDto,
  OptionProductDetailResponseDto,
  OptionProductDuplicateDto,
  OptionProductItemDto,
  OptionProductListResponseDto,
  OptionProductNameAvailabilityResponseDto,
  UpdateOptionProductResponseDto,
} from './dto/option-product.response.dto';
import { FAVORITE_MAX, nextOptionProductCode } from './option-product-rules';

type Tx = Prisma.TransactionClient;

const NOT_FOUND = '옵션 상품을 찾을 수 없습니다';
const CHANGED_MEANWHILE =
  '다른 관리자가 먼저 수정했습니다. 최신 정보를 불러온 뒤 다시 저장해 주세요.';
const INACTIVE_FAVORITE = '비활성 옵션 상품은 즐겨찾기에 넣을 수 없습니다.';
const FAVORITES_FULL = `즐겨찾기는 ${FAVORITE_MAX}개까지 둘 수 있습니다. 오른쪽에서 하나를 빼 주세요.`;
const FAVORITES_CHANGED =
  '다른 관리자가 즐겨찾기를 먼저 바꿨습니다. 목록을 다시 불러온 뒤 순서를 바꿔 주세요.';
const IN_USE =
  '쓰는 단위 상품이 있어 삭제할 수 없습니다. 비활성으로 바꿔 주세요.';
const NAME_DUPLICATED_CODE = 'OPTION_PRODUCT_NAME_DUPLICATED';

const ITEM_SELECT = {
  optionProductId: true,
  optionProductCode: true,
  name: true,
  extraPriceAmount: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  favorites: { select: { displayOrder: true } },
} as const;
type ItemRow = Prisma.OptionProductGetPayload<{ select: typeof ITEM_SELECT }>;

/**
 * 관리자 웹 「옵션 상품 관리」(`/option-products`). 기초정보 정책서 PL-1 · PL-12 · PL-44 · PL-45 와 데모 master/option-products.
 *
 * - 옵션 상품은 BP 하나에 한 벌이다. 이름은 공백 · 대소문자를 빼고 겹치지 않고, 코드 OP+6자리는 BP 마다 센다.
 * - 즐겨찾기는 BP 공통 10개, 활성만. 비활성으로 바꾸거나 지우면 빠지고 뒤 번호를 당긴다.
 * - 쓰는 단위 상품이 있으면 지울 수 없다. 추가 가격을 바꾸면 쓰는 상품 가운데 따로 바꾸지 않은 줄에도 반영한다(PL-45).
 */
@Injectable()
export class OptionProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
    query: ListOptionProductsQueryDto,
  ): Promise<OptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const { page, pageSize, keyword, isActive, favoriteOnly, unusedOnly } =
      query;
    const all = { bpCodeId, isDeleted: false };
    const where: Prisma.OptionProductWhereInput = {
      ...all,
      ...(isActive !== undefined && { isActive }),
      ...(favoriteOnly && { favorites: { some: {} } }),
      ...(unusedOnly && { productOptions: { none: {} } }),
      ...(keyword && {
        optionProductId: { in: await this.idsMatching(bpCodeId, keyword) },
      }),
    };
    const [rows, total, allCount, activeCount, unused] =
      await this.prisma.$transaction([
        this.prisma.optionProduct.findMany({
          where,
          select: ITEM_SELECT,
          orderBy: [{ optionProductCode: 'desc' }, { optionProductId: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.optionProduct.count({ where }),
        this.prisma.optionProduct.count({ where: all }),
        this.prisma.optionProduct.count({ where: { ...all, isActive: true } }),
        this.prisma.optionProduct.count({
          where: { ...all, productOptions: { none: {} } },
        }),
      ]);
    const counts = await this.productCounts(rows.map((r) => r.optionProductId));
    return {
      items: rows.map((row) => itemOf(row, counts.get(row.optionProductId))),
      total,
      counts: {
        all: allCount,
        active: activeCount,
        inactive: allCount - activeCount,
        unused,
      },
    };
  }

  async detail(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
  ): Promise<OptionProductDetailResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const row = await findOne(this.prisma, bpCodeId, optionProductId);
    const lines = await this.prisma.productOption.findMany({
      where: { optionProductId },
      orderBy: [
        { productOptionSet: { product: { productCode: 'desc' } } },
        { productOptionSetId: 'asc' },
      ],
      select: {
        productOptionSet: {
          select: {
            name: true,
            product: { select: { name: true } },
            productId: true,
          },
        },
      },
    });
    const usages = lines.map(({ productOptionSet: set }) => ({
      productId: set.productId,
      productName: set.product.name,
      optionSetName: set.name,
    }));
    return {
      ...itemOf(row, new Set(usages.map((u) => u.productId)).size),
      createdAt: row.createdAt,
      favoriteOrder: row.favorites[0]?.displayOrder ?? null,
      usages,
      isDeletable: usages.length === 0,
    };
  }

  /** 등록 팝업이 입력하는 동안 부르는 이름 확인. 저장할 때 다시 본다. */
  async nameAvailability(
    callerId: number,
    bp: TargetBpContext,
    name: string,
  ): Promise<OptionProductNameAvailabilityResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const duplicate = await findDuplicate(this.prisma, bpCodeId, name);
    return { available: !duplicate, duplicate };
  }

  async create(
    callerId: number,
    bp: TargetBpContext,
    dto: CreateOptionProductDto,
  ): Promise<CreateOptionProductResponseDto> {
    if (dto.isFavorite && !dto.isActive)
      throw new BadRequestException(INACTIVE_FAVORITE);
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        await assertNameFree(tx, bpCodeId, dto.name);
        const favoriteOrder = dto.isFavorite
          ? nextFavoriteOrder(await favoriteRows(tx, bpCodeId))
          : null;
        const { optionProductId, optionProductCode } =
          await insertOptionProduct(tx, bpCodeId, callerId, dto);
        if (favoriteOrder !== null)
          await tx.optionProductFavorite.create({
            data: {
              bpCodeId,
              optionProductId,
              displayOrder: favoriteOrder,
              createdBy: callerId,
            },
          });
        return { optionProductId, optionProductCode, favoriteOrder };
      },
    );
  }

  async update(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
    dto: UpdateOptionProductDto,
  ): Promise<UpdateOptionProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        const row = await findOne(tx, bpCodeId, optionProductId);
        if (!isSameMillisecond(row.updatedAt, dto.updatedAt))
          throw new ConflictException(CHANGED_MEANWHILE);
        await assertNameFree(tx, bpCodeId, dto.name, optionProductId);
        if (!dto.isActive) await dropFavorite(tx, bpCodeId, optionProductId);
        if (row.extraPriceAmount !== dto.extraPriceAmount)
          await applyPrice(tx, optionProductId, dto, callerId);
        return tx.optionProduct.update({
          where: { optionProductId },
          data: {
            name: dto.name,
            extraPriceAmount: dto.extraPriceAmount,
            isActive: dto.isActive,
            updatedBy: callerId,
          },
          select: { updatedAt: true },
        });
      },
    );
  }

  /** 목록 줄의 상태 스위치 — 정한 값으로 두는 것이라 updatedAt 을 받지 않는다. */
  async changeActive(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
    isActive: boolean,
  ): Promise<UpdateOptionProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        await findOne(tx, bpCodeId, optionProductId);
        if (!isActive) await dropFavorite(tx, bpCodeId, optionProductId);
        return tx.optionProduct.update({
          where: { optionProductId },
          data: { isActive, updatedBy: callerId },
          select: { updatedAt: true },
        });
      },
    );
  }

  async remove(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
  ): Promise<void> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    await baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        await findOne(tx, bpCodeId, optionProductId);
        if (await tx.productOption.count({ where: { optionProductId } }))
          throw new ConflictException(IN_USE);
        await dropFavorite(tx, bpCodeId, optionProductId);
        await tx.optionProduct.update({
          where: { optionProductId },
          data: { isDeleted: true, updatedBy: callerId },
        });
      },
    );
  }

  async favorites(
    callerId: number,
    bp: TargetBpContext,
  ): Promise<FavoriteOptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return favoriteList(this.prisma, bpCodeId);
  }

  /** 맨 뒤에 넣는다. 이미 있으면 그대로 둔다. */
  async addFavorite(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
  ): Promise<FavoriteOptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        const option = await findOne(tx, bpCodeId, optionProductId);
        const rows = await favoriteRows(tx, bpCodeId);
        if (!rows.some((r) => r.optionProductId === optionProductId)) {
          if (!option.isActive) throw new ConflictException(INACTIVE_FAVORITE);
          await tx.optionProductFavorite.create({
            data: {
              bpCodeId,
              optionProductId,
              displayOrder: nextFavoriteOrder(rows),
              createdBy: callerId,
            },
          });
        }
        return favoriteList(tx, bpCodeId);
      },
    );
  }

  /** 빼고 뒤 번호를 당긴다. 즐겨찾기가 아니면 그대로 둔다. */
  async removeFavorite(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
  ): Promise<FavoriteOptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        await findOne(tx, bpCodeId, optionProductId);
        await dropFavorite(tx, bpCodeId, optionProductId);
        return favoriteList(tx, bpCodeId);
      },
    );
  }

  /** 끌어서 바꾼 순서 — 지금 목록 전부를 받는다. 구성이 다르면 그사이 바뀐 것이라 409. */
  async reorderFavorites(
    callerId: number,
    bp: TargetBpContext,
    optionProductIds: number[],
  ): Promise<FavoriteOptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return baseInfoWrite(
      this.prisma,
      'option-products',
      bpCodeId,
      async (tx) => {
        const rows = await favoriteRows(tx, bpCodeId);
        const byId = new Map(rows.map((r) => [r.optionProductId, r]));
        const ordered = optionProductIds.flatMap((id) => byId.get(id) ?? []);
        if (
          ordered.length !== rows.length ||
          optionProductIds.length !== rows.length
        )
          throw new ConflictException(FAVORITES_CHANGED);
        await renumber(tx, ordered);
        return favoriteList(tx, bpCodeId);
      },
    );
  }

  /** 옵션마다 쓰는 단위 상품 수 — 한 상품의 여러 묶음에 있어도 하나다. */
  private async productCounts(ids: number[]): Promise<Map<number, number>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: number; count: number }[]>`
      SELECT o."option_product_id" AS "id", count(DISTINCT s."product_id")::int AS "count"
        FROM "product_options" o JOIN "product_option_sets" s USING ("product_option_set_id")
       WHERE o."option_product_id" IN (${Prisma.join(ids)})
       GROUP BY 1`;
    return new Map(rows.map((r) => [r.id, r.count]));
  }

  /** 이름이나 코드에 글자가 들어 있는 옵션 — 공백 · 대소문자를 빼고 본다. */
  private async idsMatching(
    bpCodeId: number,
    keyword: string,
  ): Promise<number[]> {
    const key = nameKey(Prisma.sql`${keyword}::text`);
    const rows = await this.prisma.$queryRaw<{ id: number }[]>`
      SELECT "option_product_id" AS "id"
        FROM "option_products"
       WHERE "bp_code_id" = ${bpCodeId} AND NOT "is_deleted"
         AND (strpos(${nameKey(Prisma.sql`"name"`)}, ${key}) > 0
              OR strpos(lower("option_product_code"), ${key}) > 0)`;
    return rows.map((r) => r.id);
  }
}

function itemOf(row: ItemRow, productCount = 0): OptionProductItemDto {
  return {
    optionProductId: row.optionProductId,
    optionProductCode: row.optionProductCode,
    name: row.name,
    extraPriceAmount: row.extraPriceAmount,
    isActive: row.isActive,
    isFavorite: row.favorites.length > 0,
    productCount,
    updatedAt: row.updatedAt,
  };
}

async function findOne(
  db: Tx | PrismaService,
  bpCodeId: number,
  optionProductId: number,
): Promise<ItemRow> {
  const row = await db.optionProduct.findFirst({
    where: { optionProductId, bpCodeId, isDeleted: false },
    select: ITEM_SELECT,
  });
  if (!row) throw new NotFoundException(NOT_FOUND);
  return row;
}

/** 공백 · 대소문자를 뺀 이름이 같은 옵션 상품. 단위 상품 저장이 새 옵션을 등록할 때도 쓴다. */
export async function findDuplicate(
  db: Tx | PrismaService,
  bpCodeId: number,
  name: string,
  exceptId = 0,
): Promise<OptionProductDuplicateDto | null> {
  const rows = await db.$queryRaw<OptionProductDuplicateDto[]>`
    SELECT "option_product_id" AS "optionProductId",
           "option_product_code" AS "optionProductCode",
           "name", "is_active" AS "isActive"
      FROM "option_products"
     WHERE "bp_code_id" = ${bpCodeId} AND NOT "is_deleted"
       AND "option_product_id" <> ${exceptId}
       AND ${nameKey(Prisma.sql`"name"`)} = ${nameKey(Prisma.sql`${name}::text`)}`;
  return rows[0] ?? null;
}

/** 코드를 매겨 넣는다 — option-products 잠금을 잡고 이름이 겹치지 않는 것을 본 뒤에 부른다. */
export async function insertOptionProduct(
  tx: Tx,
  bpCodeId: number,
  callerId: number,
  {
    name,
    extraPriceAmount,
    isActive,
  }: { name: string; extraPriceAmount: number; isActive: boolean },
): Promise<{ optionProductId: number; optionProductCode: string }> {
  // 지운 옵션까지 본다 — 코드는 다시 쓰지 않는다.
  const last = await tx.optionProduct.findFirst({
    where: { bpCodeId },
    orderBy: { optionProductCode: 'desc' },
    select: { optionProductCode: true },
  });
  return tx.optionProduct.create({
    data: {
      bpCodeId,
      optionProductCode: nextOptionProductCode(last?.optionProductCode ?? null),
      name,
      extraPriceAmount,
      isActive,
      createdBy: callerId,
      updatedBy: callerId,
    },
    select: { optionProductId: true, optionProductCode: true },
  });
}

async function assertNameFree(
  tx: Tx,
  bpCodeId: number,
  name: string,
  exceptId?: number,
): Promise<void> {
  const duplicate = await findDuplicate(tx, bpCodeId, name, exceptId);
  if (duplicate)
    throw new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      message: `이미 있는 옵션 상품명입니다(${duplicate.optionProductCode}).`,
      code: NAME_DUPLICATED_CODE,
      duplicate,
    });
}

/**
 * 바뀐 추가 가격을 따로 바꾸지 않은 옵션 줄에 반영한다(PL-45). 그 상품의 수정일시도 올린다 — 바뀌기 전에 연 상품 수정
 * 화면이 옛 가격을 그대로 저장해 되돌리는 것을 409 로 막는다. 따라 바뀐 옵션 줄마다 상품 변경 이력을 남긴다(2026-12-24).
 */
async function applyPrice(
  tx: Tx,
  optionProductId: number,
  { extraPriceAmount, name }: { extraPriceAmount: number; name: string },
  updatedBy: number,
): Promise<void> {
  const lines = { optionProductId, isPriceOverridden: false };
  const changed = await tx.productOption.findMany({
    where: { ...lines, extraPriceAmount: { not: extraPriceAmount } },
    orderBy: { productOptionId: 'asc' },
    select: {
      productOptionId: true,
      extraPriceAmount: true,
      productOptionSet: {
        select: {
          productOptionSetId: true,
          name: true,
          product: {
            select: { productId: true, productCode: true, name: true },
          },
        },
      },
    },
  });
  await tx.product.updateMany({
    where: {
      productOptionSets: { some: { productOptions: { some: lines } } },
    },
    data: { updatedBy },
  });
  await tx.productOption.updateMany({
    where: lines,
    data: { extraPriceAmount, updatedBy },
  });
  if (!changed.length) return;
  const meta = changeMeta(updatedBy);
  await tx.productChangeHistory.createMany({
    data: changed.map(({ productOptionSet: set, ...option }) =>
      optionProductPriceRow(
        {
          productId: set.product.productId,
          productCode: set.product.productCode,
          productName: set.product.name,
          productOptionSetId: set.productOptionSetId,
          optionSetName: set.name,
          productOptionId: option.productOptionId,
          optionProductId,
          optionProductName: name,
          beforeAmount: option.extraPriceAmount,
          afterAmount: extraPriceAmount,
        },
        meta,
      ),
    ),
  });
}

function favoriteRows(db: Tx | PrismaService, bpCodeId: number) {
  return db.optionProductFavorite.findMany({
    where: { bpCodeId },
    orderBy: [{ displayOrder: 'asc' }, { optionProductFavoriteId: 'asc' }],
    select: {
      optionProductFavoriteId: true,
      optionProductId: true,
      displayOrder: true,
      optionProduct: {
        select: {
          optionProductCode: true,
          name: true,
          extraPriceAmount: true,
        },
      },
    },
  });
}
type FavoriteRow = Awaited<ReturnType<typeof favoriteRows>>[number];

async function favoriteList(
  db: Tx | PrismaService,
  bpCodeId: number,
): Promise<FavoriteOptionProductListResponseDto> {
  const rows = await favoriteRows(db, bpCodeId);
  return {
    items: rows.map(({ optionProductId, optionProduct }) => ({
      optionProductId,
      optionProductCode: optionProduct.optionProductCode,
      name: optionProduct.name,
      extraPriceAmount: optionProduct.extraPriceAmount,
    })),
    total: rows.length,
  };
}

function nextFavoriteOrder(rows: FavoriteRow[]): number {
  if (rows.length >= FAVORITE_MAX) throw new ConflictException(FAVORITES_FULL);
  return rows.length + 1;
}

async function dropFavorite(
  tx: Tx,
  bpCodeId: number,
  optionProductId: number,
): Promise<void> {
  const rows = await favoriteRows(tx, bpCodeId);
  const target = rows.find((r) => r.optionProductId === optionProductId);
  if (!target) return;
  await tx.optionProductFavorite.delete({
    where: { optionProductFavoriteId: target.optionProductFavoriteId },
  });
  await renumber(
    tx,
    rows.filter((r) => r !== target),
  );
}

/** 받은 순서대로 1부터 — 번호가 바뀐 줄만 고친다. */
async function renumber(tx: Tx, rows: FavoriteRow[]): Promise<void> {
  for (const [i, row] of rows.entries())
    if (row.displayOrder !== i + 1)
      await tx.optionProductFavorite.update({
        where: { optionProductFavoriteId: row.optionProductFavoriteId },
        data: { displayOrder: i + 1 },
      });
}
