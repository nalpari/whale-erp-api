import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import {
  baseInfoBpId,
  baseInfoWrite,
  lockBaseInfo,
} from '../base-info/base-info-caller';
import type { PrismaService } from '../prisma/prisma.service';
import { assertFresh } from '../products/product-parts';

export type Tx = Prisma.TransactionClient;

/** 고치고 있는 트리 — 표준 카테고리면 productListId 가 null 이다 */
export interface TreeRef {
  bpCodeId: number;
  categoryListId: number;
  productListId: number | null;
  isActive: boolean;
}

/** 트리 하나의 쓰기 — BP 의 products 잠금을 잡고, 이 BP 의 트리인지(404)와 낡은 화면인지(409)를 본다. */
export async function categoryWrite<T>(
  prisma: PrismaService,
  callerId: number,
  bp: TargetBpContext,
  target: {
    where: Prisma.CategoryListWhereInput;
    updatedAt: string | undefined;
    notFound: string;
  },
  work: (tx: Tx, list: TreeRef) => Promise<T>,
): Promise<T> {
  const bpCodeId = await baseInfoBpId(prisma, callerId, bp);
  return baseInfoWrite(prisma, 'products', bpCodeId, async (tx) => {
    const list = await tx.categoryList.findFirst({
      where: { ...target.where, bpCodeId },
      select: {
        bpCodeId: true,
        categoryListId: true,
        productListId: true,
        isActive: true,
        updatedAt: true,
      },
    });
    if (!list) throw new NotFoundException(target.notFound);
    assertFresh(list, target.updatedAt);
    return work(tx, list);
  });
}

/** 트리의 수정자 · 수정일시를 올린다 — 분류나 배정만 바뀌어도. 화면의 저장은 모두 이 값으로 낡았는지를 본다. */
export function touchTree(
  tx: Tx,
  categoryListId: number,
  updatedBy: number,
  data: { name?: string; isActive?: boolean } = {},
): Promise<{ updatedAt: Date }> {
  return tx.categoryList.update({
    where: { categoryListId },
    data: { ...data, updatedBy },
    select: { updatedAt: true },
  });
}

/**
 * 표준 카테고리의 배정이 바뀐 상품의 수정일시를 올린다 — 상품 수정 화면은 카테고리를 통째로 보내므로, 올리지 않으면 열어 둔
 * 화면이 이 변경을 말없이 되돌린다. 카테고리 리스트의 배정은 그 화면이 다루지 않아 올리지 않는다.
 * 옵션 가격 변경도 (products 잠금 없이) 상품 여러 행을 고치므로, option-products 잠금으로 줄을 세워 교착을 막는다.
 */
export async function touchProducts(
  tx: Tx,
  list: TreeRef,
  productIds: number[],
  updatedBy: number,
): Promise<void> {
  if (list.productListId !== null || !productIds.length) return;
  await lockBaseInfo(tx, 'option-products', list.bpCodeId);
  await tx.product.updateMany({
    where: { productId: { in: productIds } },
    data: { updatedBy },
  });
}

/**
 * 상품을 지우거나 상품 리스트에서 뺄 때 배정을 푼다. 풀린 배정이 있는 트리는 수정일시를 올린다 — 올리지 않으면 리스트에서 뺐다가
 * 다시 담은 상품의 풀린 배정을 열어 둔 카테고리 화면의 저장이 되살린다(지웠거나 빠진 채인 상품은 후보 검사가 막는다). where 에는 상품과, 한 상품 리스트에서만 빼면 그 리스트를 넣는다.
 */
export async function unassignProduct(
  tx: Tx,
  where: { productId: number; productListId?: number },
  updatedBy: number,
): Promise<void> {
  const { productId, productListId } = where;
  const list = { productListId };
  await tx.categoryList.updateMany({
    where: {
      ...list,
      categories: { some: { categoryProducts: { some: { productId } } } },
    },
    data: { updatedBy },
  });
  await tx.categoryProduct.deleteMany({
    where: { productId, category: { categoryList: list } },
  });
}

/** 분류를 실제로 지운다 — 점포의 분류 사용 설정 · 상품 배정 · 2단계 · 1단계 순서(외래키가 모두 RESTRICT). */
export async function deleteCategories(
  tx: Tx,
  where: Prisma.CategoryWhereInput,
): Promise<void> {
  await tx.storeCategorySetting.deleteMany({ where: { category: where } });
  await tx.categoryProduct.deleteMany({ where: { category: where } });
  await tx.category.deleteMany({ where: { AND: [where, { depth: 2 }] } });
  await tx.category.deleteMany({ where });
}
