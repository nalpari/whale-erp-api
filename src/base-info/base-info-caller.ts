import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isPlatformRole } from '../admin-scope/admin-scope.service';
import { ACCOUNT_UNAVAILABLE_MESSAGE } from '../auth/access-messages';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import type { PrismaService } from '../prisma/prisma.service';

export const BP_NOT_CHOSEN = '기초정보를 볼 BP 를 골라 주세요.';

/**
 * 기초정보(상품 · 옵션 상품 · 상품 뱃지)를 다루는 BP — 기초정보는 BP 하나에 한 벌이다(PL-1). BP 계정은 소속 BP, 플랫폼 계정은
 * 상단에서 고른 BP(X-Bp-Code-Id)이고, 고르지 않았으면 400 이다 — 플랫폼 BP 에는 기초정보가 없다. 메뉴 권한은 가드가 봤다.
 */
export async function baseInfoBpId(
  prisma: PrismaService,
  adminAccountId: number,
  bp: TargetBpContext,
): Promise<number> {
  const admin = await prisma.adminAccount.findFirst({
    where: { adminAccountId, isDeleted: false, accountStatusCode: 'ACTIVE' },
    select: {
      bpCodeId: true,
      roleTypeCode: true,
      bpCode: { select: { isPlatform: true } },
    },
  });
  if (!admin) throw new ForbiddenException(ACCOUNT_UNAVAILABLE_MESSAGE);
  if (!isPlatformRole(admin.roleTypeCode, admin.bpCode.isPlatform))
    return admin.bpCodeId;
  if (bp.bpCodeId === admin.bpCodeId)
    throw new BadRequestException(BP_NOT_CHOSEN);
  return bp.bpCodeId;
}

/**
 * 한 BP 의 쓰기를 한 줄로 세운다(트랜잭션이 끝나면 풀린다) — 이름 중복 확인 · 옵션 코드 채번 · 즐겨찾기 10개와 순서가
 * 모두 「읽고 판단해 쓰기」라, 잠그지 않으면 동시 저장 둘이 같은 값을 읽는다.
 *
 * products 는 단위 상품 · 상품 리스트 · 카테고리 · 가격 · 점포 적용이 같이 쓰는 잠금이다. 둘 이상 잡을 때는 늘
 * products → option-products → product-badges 순서로 잡는다 — 어긋나면 교착이다.
 */
export async function lockBaseInfo(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  resource: 'products' | 'option-products' | 'product-badges',
  bpCodeId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${resource}:${bpCodeId}`}))`;
}
