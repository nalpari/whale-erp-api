import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TargetBpContext } from '../auth/menu-permission.guard';
import { baseInfoBpId } from '../base-info/base-info-caller';
import { adminNames } from '../common/admin-names';
import { PrismaService } from '../prisma/prisma.service';
import { idsMatching } from '../products/product-parts';
import { addDays, kstDayStart } from '../staff-members/kst-date';
import type { ListPriceHistoriesQueryDto } from './dto/price.dto';
import type { PriceHistoryPageResponseDto } from './dto/price.response.dto';
import type { SalesService } from './price-rules';

/** 가격 변경 이력(PL-37) — 표준가격 · 가격 리스트의 바뀐 칸 하나가 한 줄이다. 쓰기는 각 저장이 한다. */
@Injectable()
export class PriceHistoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    callerId: number,
    bp: TargetBpContext,
    query: ListPriceHistoriesQueryDto,
  ): Promise<PriceHistoryPageResponseDto> {
    const bpCodeId = await baseInfoBpId(this.prisma, callerId, bp);
    const { page, pageSize, keyword, from, to, priceKinds, priceListId } =
      query;
    if (from && to && from > to)
      throw new BadRequestException('변경일 끝은 시작일 이후로 선택해 주세요.');
    const where: Prisma.PriceChangeHistoryWhereInput = {
      product: { bpCodeId },
      priceListId,
      // 이관 줄과 상품 등록의 첫 표준가격 줄은 추적용이다 — 이 화면은 2026-12-24 전과 같은 줄만 보여 준다(상품 등록은 그전엔 이력을 쓰지 않았다)
      AND: [
        { changeType: { not: 'MIGRATION' } },
        { NOT: { changeType: 'CREATE', priceListId: null } },
      ],
      ...(keyword && {
        productId: {
          in: await idsMatching(this.prisma, bpCodeId, keyword, 'products'),
        },
      }),
      changedAt: {
        ...(from && { gte: kstDayStart(new Date(from)) }),
        ...(to && { lt: kstDayStart(addDays(new Date(to), 1)) }),
      },
      ...(priceKinds && {
        OR: priceKinds.map((kind) =>
          kind === 'STANDARD'
            ? { priceListId: null }
            : { priceList: { priceListType: kind } },
        ),
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.priceChangeHistory.findMany({
        where,
        orderBy: [{ changedAt: 'desc' }, { priceChangeHistoryId: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          priceChangeHistoryId: true,
          changedAt: true,
          changedBy: true,
          serviceCode: true,
          beforeAmount: true,
          afterAmount: true,
          product: {
            select: { productId: true, productCode: true, name: true },
          },
          priceList: {
            select: {
              priceListId: true,
              name: true,
              priceListType: true,
              isDeleted: true,
            },
          },
        },
      }),
      this.prisma.priceChangeHistory.count({ where }),
    ]);
    const names = await adminNames(
      this.prisma,
      rows.map((r) => r.changedBy),
    );
    return {
      items: rows.map(({ changedBy, serviceCode, priceList, ...row }) => ({
        ...row,
        serviceCode: serviceCode as SalesService | null,
        priceKind: priceList?.priceListType ?? 'STANDARD',
        priceList: priceList && {
          priceListId: priceList.priceListId,
          name: priceList.name,
          isDeleted: priceList.isDeleted,
        },
        changedByName: names.get(changedBy) ?? null,
      })),
      total,
    };
  }
}
