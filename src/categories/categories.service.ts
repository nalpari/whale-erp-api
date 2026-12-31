import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { PrismaService } from '../prisma/prisma.service';
import { diff } from '../products/product-parts';
import { nextBaseInfoCode } from '../products/standard-lists';
import { CATEGORY_LIST_NOT_FOUND } from './category-lists.service';
import {
  categoryWrite,
  touchProducts,
  touchTree,
  type TreeRef,
  type Tx,
} from './category-tree';
import type {
  CreateCategoryDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
  UpdateCategoryProductsDto,
} from './dto/category.dto';
import type {
  CreateCategoryResponseDto,
  SaveCategoryResponseDto,
} from './dto/category.response.dto';

export const CATEGORY_NOT_FOUND = '분류를 찾을 수 없습니다';
const RELOAD = '화면을 다시 불러온 뒤 저장해 주세요.';

/**
 * 관리자 웹 「카테고리 정보 관리」(`/categories`)의 분류와 상품 배정. 표준 카테고리와 카테고리 리스트가 같은 경로를 쓴다.
 * 기초정보 정책서 5장(PL-20 ~ 22 · 27)과 데모 master/categories.
 */
@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  /** 추가 — 사용 상태로 형제 맨 아래에. 상품을 직접 배정한 1단계 아래에는 만들지 않는다 — 2단계가 생기면 화면이 1단계의 배정을 숨긴다. */
  create(
    callerId: number,
    bp: TargetBpContext,
    dto: CreateCategoryDto,
  ): Promise<CreateCategoryResponseDto> {
    const parentCategoryId = dto.parentCategoryId ?? null;
    const target = {
      where: { categoryListId: dto.categoryListId },
      updatedAt: dto.updatedAt,
      notFound: CATEGORY_LIST_NOT_FOUND,
    };
    return categoryWrite(
      this.prisma,
      callerId,
      bp,
      target,
      async (tx, { bpCodeId, categoryListId, productListId }) => {
        if (parentCategoryId !== null)
          await assertCanHaveChildren(tx, categoryListId, parentCategoryId);
        const last = await tx.category.aggregate({
          where: { categoryListId, parentCategoryId, isDeleted: false },
          _max: { displayOrder: true },
        });
        const prefix = productListId === null ? 'SC' : 'CL';
        const { categoryId } = await tx.category.create({
          data: {
            categoryListId,
            parentCategoryId,
            depth: parentCategoryId === null ? 1 : 2,
            categoryCode: await nextBaseInfoCode(tx, bpCodeId, prefix),
            name: dto.name,
            displayOrder: (last._max.displayOrder ?? 0) + 1,
            createdBy: callerId,
            updatedBy: callerId,
          },
          select: { categoryId: true },
        });
        const { updatedAt } = await touchTree(tx, categoryListId, callerId);
        return { categoryId, updatedAt };
      },
    );
  }

  update(
    callerId: number,
    bp: TargetBpContext,
    categoryId: number,
    { name, isActive, updatedAt }: UpdateCategoryDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.write(callerId, bp, categoryId, updatedAt, async (tx, list) => {
      await tx.category.update({
        where: { categoryId },
        data: { name, isActive, updatedBy: callerId },
      });
      return touchTree(tx, list.categoryListId, callerId);
    });
  }

  /** 형제 순서 — 지금 형제 전부를 받는다. 구성이 다르면 409. */
  reorder(
    callerId: number,
    bp: TargetBpContext,
    dto: ReorderCategoriesDto,
  ): Promise<SaveCategoryResponseDto> {
    const { categoryListId, parentCategoryId, categoryIds, updatedAt } = dto;
    const target = {
      where: { categoryListId },
      updatedAt,
      notFound: CATEGORY_LIST_NOT_FOUND,
    };
    return categoryWrite(this.prisma, callerId, bp, target, async (tx) => {
      const siblings = await tx.category.findMany({
        where: { categoryListId, parentCategoryId, isDeleted: false },
        select: { categoryId: true },
      });
      const wanted = new Set(categoryIds);
      if (
        siblings.length !== wanted.size ||
        siblings.some((s) => !wanted.has(s.categoryId))
      )
        throw new ConflictException(`분류 구성이 바뀌었습니다. ${RELOAD}`);
      await tx.$executeRaw`
        UPDATE "categories" c SET "display_order" = o."n"
          FROM unnest(${categoryIds}::int[]) WITH ORDINALITY AS o("id", "n")
         WHERE c."category_id" = o."id"`;
      return touchTree(tx, categoryListId, callerId);
    });
  }

  /** 배정 상품 — 남길 전부를 노출 순서로 받는다. 남는 배정의 등록일시 · 등록자는 지킨다. */
  updateProducts(
    callerId: number,
    bp: TargetBpContext,
    categoryId: number,
    { productIds, updatedAt }: UpdateCategoryProductsDto,
  ): Promise<SaveCategoryResponseDto> {
    return this.write(callerId, bp, categoryId, updatedAt, async (tx, list) => {
      const category = await tx.category.findUniqueOrThrow({
        where: { categoryId },
        select: {
          name: true,
          categoryProducts: { select: { productId: true } },
          _count: { select: { children: { where: { isDeleted: false } } } },
        },
      });
      if (productIds.length && category._count.children)
        throw new ConflictException(
          `「${category.name}」에는 2단계 분류가 있어 상품을 배정할 수 없습니다. 2단계 분류를 고른 뒤 배정하세요.`,
        );
      await assertInPool(tx, list, productIds);

      const { added, dropped } = diff(
        category.categoryProducts.map((p) => p.productId),
        productIds,
      );
      if (dropped.length)
        await tx.categoryProduct.deleteMany({
          where: { categoryId, productId: { in: dropped } },
        });
      if (productIds.length)
        await tx.$executeRaw`
          INSERT INTO "category_products" ("category_id", "product_id", "display_order", "created_by")
          SELECT ${categoryId}::int, o."id", o."n", ${callerId}::int
            FROM unnest(${productIds}::int[]) WITH ORDINALITY AS o("id", "n")
          ON CONFLICT ("category_id", "product_id") DO UPDATE SET "display_order" = EXCLUDED."display_order"`;
      await touchProducts(tx, list, [...dropped, ...added], callerId);
      return touchTree(tx, list.categoryListId, callerId);
    });
  }

  /**
   * 삭제 — 지움 표시만 한다(2026-12-30 사용자 결정, PL-27 의 실제 삭제를 바꿨다). 1단계면 그 2단계도 함께. 배정 · 점포의 분류 사용
   * 설정은 유지하고, 지운 분류는 어느 화면에도 보이지 않는다. 배정돼 있던 상품은 미배정이 될 수 있어 수정일시를 올린다.
   */
  remove(
    callerId: number,
    bp: TargetBpContext,
    categoryId: number,
    updatedAt?: string,
  ): Promise<void> {
    return this.write(callerId, bp, categoryId, updatedAt, async (tx, list) => {
      const where = {
        OR: [{ categoryId }, { parentCategoryId: categoryId }],
        isDeleted: false,
      };
      const assigned = await tx.categoryProduct.findMany({
        where: { category: where },
        distinct: ['productId'],
        select: { productId: true },
      });
      await tx.category.updateMany({
        where,
        data: { isDeleted: true, updatedBy: callerId },
      });
      const productIds = assigned.map((a) => a.productId);
      await touchProducts(tx, list, productIds, callerId);
      await touchTree(tx, list.categoryListId, callerId);
    });
  }

  private write<T>(
    callerId: number,
    bp: TargetBpContext,
    categoryId: number,
    updatedAt: string | undefined,
    work: (tx: Tx, list: TreeRef) => Promise<T>,
  ): Promise<T> {
    const target = {
      where: { categories: { some: { categoryId, isDeleted: false } } },
      updatedAt,
      notFound: CATEGORY_NOT_FOUND,
    };
    return categoryWrite(this.prisma, callerId, bp, target, work);
  }
}

async function assertCanHaveChildren(
  tx: Tx,
  categoryListId: number,
  categoryId: number,
): Promise<void> {
  const parent = await tx.category.findFirst({
    where: { categoryId, categoryListId, depth: 1, isDeleted: false },
    select: { name: true, _count: { select: { categoryProducts: true } } },
  });
  if (!parent)
    throw new BadRequestException(
      `상위 분류로 고를 수 없는 분류입니다. ${RELOAD}`,
    );
  const count = parent._count.categoryProducts;
  if (count)
    throw new ConflictException(
      `「${parent.name}」에 배정된 상품 ${count}개를 모두 빼야 2단계 분류를 만들 수 있습니다.`,
    );
}

/** 배정 후보 — 표준 카테고리는 BP 의 모든 단위 상품(PL-24), 카테고리 리스트는 그 상품 리스트에 담은 상품뿐이다(PL-25). */
async function assertInPool(
  tx: Tx,
  { bpCodeId, productListId }: TreeRef,
  productIds: number[],
): Promise<void> {
  const productId = { in: productIds };
  const count =
    productListId === null
      ? await tx.product.count({ where: { bpCodeId, productId } })
      : await tx.productListItem.count({ where: { productListId, productId } });
  if (count !== productIds.length)
    throw new BadRequestException(`배정할 수 없는 상품이 있습니다. ${RELOAD}`);
}
