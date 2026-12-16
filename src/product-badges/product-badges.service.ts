import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ProductBadgeClass } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId, lockBaseInfo } from '../base-info/base-info-caller';
import { nameKey } from '../base-info/name-key';
import { isSameMillisecond } from '../common/updated-at';
import { DB_ENUMS } from '../enums/db-enums.generated';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateProductBadgeDto,
  ListProductBadgesQueryDto,
  UpdateProductBadgeDto,
} from './dto/product-badge.dto';
import type {
  CreateProductBadgeResponseDto,
  ProductBadgeDetailResponseDto,
  ProductBadgeListResponseDto,
  UpdateProductBadgeResponseDto,
} from './dto/product-badge.response.dto';

type Tx = Prisma.TransactionClient;

const NOT_FOUND = '상품 뱃지를 찾을 수 없습니다';
const CHANGED_MEANWHILE =
  '다른 관리자가 먼저 수정했습니다. 최신 정보를 불러온 뒤 다시 저장해 주세요.';
const CLASS_LABELS = new Map<string, string>(DB_ENUMS.ProductBadgeClass);

const ITEM_SELECT = {
  productBadgeId: true,
  badgeClass: true,
  name: true,
  color: true,
  isActive: true,
  updatedAt: true,
} as const;

/**
 * 관리자 웹 「상품 뱃지 관리」(`/product-badges`). front okf master.md 「상품 뱃지」와 데모 master/product-badges.
 *
 * - 뱃지는 BP 하나에 한 벌이고 명칭은 분류와 상관없이 공백 · 대소문자를 빼고 겹치지 않는다. 기본 다섯은 BP 가 생길 때
 *   넣고(default-badges.ts) 여느 뱃지와 똑같이 고치고 끄고 지운다.
 * - 어느 상품이 쓰는지는 보이지 않는다(2026-12-16 사용자 지정). 지울 수 있는지만 알린다.
 * - **뱃지를 상품에 다는 API 가 아직 없다**(표 product_badge_mappings 는 있다). 그래서 지금은 늘 지울 수 있다. 단위 상품을 만들 때 단 상품이 있으면 막는다.
 */
@Injectable()
export class ProductBadgesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
    query: ListProductBadgesQueryDto,
  ): Promise<ProductBadgeListResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const { page, pageSize, keyword, badgeClass, isActive } = query;
    const where: Prisma.ProductBadgeWhereInput = {
      bpCodeId,
      isDeleted: false,
      ...(badgeClass && { badgeClass }),
      ...(isActive !== undefined && { isActive }),
      ...(keyword && {
        productBadgeId: { in: await this.idsMatching(bpCodeId, keyword) },
      }),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.productBadge.findMany({
        where,
        select: ITEM_SELECT,
        orderBy: [{ createdAt: 'desc' }, { productBadgeId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.productBadge.count({ where }),
    ]);
    return { items, total };
  }

  async detail(
    callerId: number,
    bp: TargetBpContext,
    productBadgeId: number,
  ): Promise<ProductBadgeDetailResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const row = await findOne(this.prisma, bpCodeId, productBadgeId);
    return { ...row, isDeletable: true };
  }

  async create(
    callerId: number,
    bp: TargetBpContext,
    dto: CreateProductBadgeDto,
  ): Promise<CreateProductBadgeResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'product-badges', bpCodeId);
      await assertNameFree(tx, bpCodeId, dto.name);
      return tx.productBadge.create({
        data: {
          bpCodeId,
          badgeClass: dto.badgeClass,
          name: dto.name,
          color: dto.color,
          isActive: dto.isActive,
          createdBy: callerId,
          updatedBy: callerId,
        },
        select: { productBadgeId: true },
      });
    });
  }

  async update(
    callerId: number,
    bp: TargetBpContext,
    productBadgeId: number,
    dto: UpdateProductBadgeDto,
  ): Promise<UpdateProductBadgeResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'product-badges', bpCodeId);
      const row = await findOne(tx, bpCodeId, productBadgeId);
      if (!isSameMillisecond(row.updatedAt, dto.updatedAt))
        throw new ConflictException(CHANGED_MEANWHILE);
      await assertNameFree(tx, bpCodeId, dto.name, productBadgeId);
      return tx.productBadge.update({
        where: { productBadgeId },
        data: {
          badgeClass: dto.badgeClass,
          name: dto.name,
          color: dto.color,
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
    productBadgeId: number,
    isActive: boolean,
  ): Promise<UpdateProductBadgeResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    return this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'product-badges', bpCodeId);
      await findOne(tx, bpCodeId, productBadgeId);
      return tx.productBadge.update({
        where: { productBadgeId },
        data: { isActive, updatedBy: callerId },
        select: { updatedAt: true },
      });
    });
  }

  async remove(
    callerId: number,
    bp: TargetBpContext,
    productBadgeId: number,
  ): Promise<void> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    await this.prisma.$transaction(async (tx) => {
      await lockBaseInfo(tx, 'product-badges', bpCodeId);
      await findOne(tx, bpCodeId, productBadgeId);
      await tx.productBadge.update({
        where: { productBadgeId },
        data: { isDeleted: true, updatedBy: callerId },
      });
    });
  }

  /** 명칭에 글자가 들어 있는 뱃지 — 공백 · 대소문자를 빼고 본다. */
  private async idsMatching(
    bpCodeId: number,
    keyword: string,
  ): Promise<number[]> {
    const rows = await this.prisma.$queryRaw<{ id: number }[]>`
      SELECT "product_badge_id" AS "id"
        FROM "product_badges"
       WHERE "bp_code_id" = ${bpCodeId} AND NOT "is_deleted"
         AND strpos(${nameKey(Prisma.sql`"name"`)}, ${nameKey(Prisma.sql`${keyword}::text`)}) > 0`;
    return rows.map((r) => r.id);
  }
}

async function findOne(
  db: Tx | PrismaService,
  bpCodeId: number,
  productBadgeId: number,
) {
  const row = await db.productBadge.findFirst({
    where: { productBadgeId, bpCodeId, isDeleted: false },
    select: { ...ITEM_SELECT, createdAt: true },
  });
  if (!row) throw new NotFoundException(NOT_FOUND);
  return row;
}

async function assertNameFree(
  tx: Tx,
  bpCodeId: number,
  name: string,
  exceptId = 0,
): Promise<void> {
  const [duplicate] = await tx.$queryRaw<
    { badgeClass: ProductBadgeClass; name: string }[]
  >`
    SELECT "badge_class"::text AS "badgeClass", "name"
      FROM "product_badges"
     WHERE "bp_code_id" = ${bpCodeId} AND NOT "is_deleted"
       AND "product_badge_id" <> ${exceptId}
       AND ${nameKey(Prisma.sql`"name"`)} = ${nameKey(Prisma.sql`${name}::text`)}`;
  if (duplicate)
    throw new ConflictException(
      `이미 있는 명칭입니다(${CLASS_LABELS.get(duplicate.badgeClass)} · ${duplicate.name}).`,
    );
}
