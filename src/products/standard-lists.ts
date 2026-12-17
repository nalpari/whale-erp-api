import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lockBaseInfo } from '../base-info/base-info-caller';

type Tx = Pick<
  Prisma.TransactionClient,
  '$executeRaw' | '$queryRaw' | 'productList' | 'categoryList'
>;

/**
 * 다음 상품 코드(PD) · 카테고리 리스트 코드(CT). 이 표들은 행을 지우므로 「가장 큰 코드 + 1」이 아니라
 * base_info_code_counters 에서 센다 — 지운 코드가 다시 나오지 않는다. 그 행이 잠기므로 동시에 불러도 겹치지 않는다.
 */
export async function nextBaseInfoCode(
  tx: Pick<Tx, '$queryRaw'>,
  bpCodeId: number,
  prefix: 'PD' | 'CT',
): Promise<string> {
  const [{ last }] = await tx.$queryRaw<{ last: number }[]>`
    INSERT INTO "base_info_code_counters" AS c ("bp_code_id", "code_prefix", "last_number")
    VALUES (${bpCodeId}, ${prefix}, 1)
    ON CONFLICT ("bp_code_id", "code_prefix") DO UPDATE SET "last_number" = c."last_number" + 1
    RETURNING c."last_number" AS "last"`;
  if (last > 999_999)
    throw new ConflictException('코드를 더 만들 수 없습니다.');
  return `${prefix}${String(last).padStart(6, '0')}`;
}

/**
 * BP 의 표준 상품 리스트 ID — 없으면 표준 카테고리와 함께 만든다(정책서 3장 · PL-23). 회원가입 · 플랫폼 BP 등록이 BP 를 만들 때 부르고,
 * 쓰는 쪽(상품 · 점포 등록)도 이것으로 읽는다 — 마이그레이션과 컨테이너 교체 사이에 옛 코드가 만든 BP 도 채워진다.
 * products 잠금을 잡는다. 시스템이 넣는 값이라 등록자는 없다.
 */
export async function ensureStandardLists(
  tx: Tx,
  bpCodeId: number,
): Promise<number> {
  await lockBaseInfo(tx, 'products', bpCodeId);
  const standard = { bpCodeId, isStandard: true };
  const found = await tx.productList.findFirst({
    where: standard,
    select: { productListId: true },
  });
  if (found) return found.productListId;
  await tx.categoryList.create({
    data: {
      ...standard,
      categoryListCode: await nextBaseInfoCode(tx, bpCodeId, 'CT'),
      name: '표준 카테고리',
    },
  });
  const { productListId } = await tx.productList.create({
    data: { ...standard, name: '표준 상품 리스트', isActive: true },
    select: { productListId: true },
  });
  return productListId;
}
