import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, lockBaseInfo } from '../base-info/base-info-caller';
import { nameKey } from '../base-info/name-key';
import { isSameMillisecond } from '../common/updated-at';
import { PrismaService } from '../prisma/prisma.service';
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
 * - **단위 상품 API 가 아직 없다**(표는 20261216140127 에 있다). 쓰는 단위 상품 수는 0, 목록은 비어 있고 삭제를 막지 않는다. 단위 상품을 만들 때 여기에
 *   쓰는 수 · 「안 쓰는 옵션」 거르기 · 삭제 막기 · 바꾸지 않은 옵션 줄의 가격 반영(PL-45, 잠정)을 잇는다.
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
    const { page, pageSize, keyword, isActive, favoriteOnly } = query;
    const all = { bpCodeId, isDeleted: false };
    // unusedOnly 는 단위 상품이 생기기 전까지 모든 옵션이 맞는다 — 거를 것이 없다.
    const where: Prisma.OptionProductWhereInput = {
      ...all,
      ...(isActive !== undefined && { isActive }),
      ...(favoriteOnly && { favorites: { some: {} } }),
      ...(keyword && {
        optionProductId: { in: await this.idsMatching(bpCodeId, keyword) },
      }),
    };
    const [rows, total, allCount, activeCount] = await this.prisma.$transaction(
      [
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
      ],
    );
    return {
      items: rows.map(itemOf),
      total,
      counts: {
        all: allCount,
        active: activeCount,
        inactive: allCount - activeCount,
        unused: allCount,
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
    return {
      ...itemOf(row),
      createdAt: row.createdAt,
      favoriteOrder: row.favorites[0]?.displayOrder ?? null,
      usages: [],
      isDeletable: true,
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
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
      await assertNameFree(tx, bpCodeId, dto.name);
      const favoriteOrder = dto.isFavorite
        ? nextFavoriteOrder(await favoriteRows(tx, bpCodeId))
        : null;
      // 지운 옵션까지 본다 — 코드는 다시 쓰지 않는다.
      const last = await tx.optionProduct.findFirst({
        where: { bpCodeId },
        orderBy: { optionProductCode: 'desc' },
        select: { optionProductCode: true },
      });
      const optionProductCode = nextOptionProductCode(
        last?.optionProductCode ?? null,
      );
      const { optionProductId } = await tx.optionProduct.create({
        data: {
          bpCodeId,
          optionProductCode,
          name: dto.name,
          extraPriceAmount: dto.extraPriceAmount,
          isActive: dto.isActive,
          createdBy: callerId,
          updatedBy: callerId,
        },
        select: { optionProductId: true },
      });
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
    });
  }

  async update(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
    dto: UpdateOptionProductDto,
  ): Promise<UpdateOptionProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
      const row = await findOne(tx, bpCodeId, optionProductId);
      if (!isSameMillisecond(row.updatedAt, dto.updatedAt))
        throw new ConflictException(CHANGED_MEANWHILE);
      await assertNameFree(tx, bpCodeId, dto.name, optionProductId);
      if (!dto.isActive) await dropFavorite(tx, bpCodeId, optionProductId);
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
    });
  }

  /** 목록 줄의 상태 스위치 — 정한 값으로 두는 것이라 updatedAt 을 받지 않는다. */
  async changeActive(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
    isActive: boolean,
  ): Promise<UpdateOptionProductResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
      await findOne(tx, bpCodeId, optionProductId);
      if (!isActive) await dropFavorite(tx, bpCodeId, optionProductId);
      return tx.optionProduct.update({
        where: { optionProductId },
        data: { isActive, updatedBy: callerId },
        select: { updatedAt: true },
      });
    });
  }

  async remove(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
  ): Promise<void> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    await this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
      await findOne(tx, bpCodeId, optionProductId);
      await dropFavorite(tx, bpCodeId, optionProductId);
      await tx.optionProduct.update({
        where: { optionProductId },
        data: { isDeleted: true, updatedBy: callerId },
      });
    });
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
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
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
    });
  }

  /** 빼고 뒤 번호를 당긴다. 즐겨찾기가 아니면 그대로 둔다. */
  async removeFavorite(
    callerId: number,
    bp: TargetBpContext,
    optionProductId: number,
  ): Promise<FavoriteOptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
      await findOne(tx, bpCodeId, optionProductId);
      await dropFavorite(tx, bpCodeId, optionProductId);
      return favoriteList(tx, bpCodeId);
    });
  }

  /** 끌어서 바꾼 순서 — 지금 목록 전부를 받는다. 구성이 다르면 그사이 바뀐 것이라 409. */
  async reorderFavorites(
    callerId: number,
    bp: TargetBpContext,
    optionProductIds: number[],
  ): Promise<FavoriteOptionProductListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'option-products', bpCodeId);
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
    });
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

function itemOf(row: ItemRow): OptionProductItemDto {
  return {
    optionProductId: row.optionProductId,
    optionProductCode: row.optionProductCode,
    name: row.name,
    extraPriceAmount: row.extraPriceAmount,
    isActive: row.isActive,
    isFavorite: row.favorites.length > 0,
    productCount: 0,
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

async function findDuplicate(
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
