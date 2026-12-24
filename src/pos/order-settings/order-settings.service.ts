import { BadRequestException, Injectable } from '@nestjs/common';
import type { PickupStoreSetting, Prisma } from '@prisma/client';
import { pickupNumberRangeOf } from '../../pickup/orders/order-rules';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, kstToday } from '../../staff-members/kst-date';
import { toKstIso } from '../to-kst-iso';
import type { OrderSettingsResponseDto } from './dto/order-settings.response.dto';
import type { PatchOrderSettingsDto } from './dto/patch-order-settings.dto';

/** 행이 없는 점포의 값 — pickup_store_settings 의 DB 기본값과 같다. */
const DEFAULTS = {
  autoCancelMinutes: 15,
  minPickupMinutes: 5,
  pickupNumberStart: 900,
  pickupNumberEnd: 999,
  nextPickupNumberStart: null,
  nextPickupNumberEnd: null,
  nextPickupNumberDate: null,
  updatedAt: null,
};

type Setting = Pick<
  PickupStoreSetting,
  Exclude<keyof typeof DEFAULTS, 'updatedAt'>
> & { updatedAt: Date | null };

function toResponse(setting: Setting, today: Date): OrderSettingsResponseDto {
  const [start, end] = pickupNumberRangeOf(setting, today);
  const next = setting.nextPickupNumberDate;
  return {
    autoCancelMinutes: setting.autoCancelMinutes,
    minPickupMinutes: setting.minPickupMinutes,
    pickupNumberRange: { start, end },
    nextPickupNumberRange:
      next && next > today
        ? {
            start: setting.nextPickupNumberStart!,
            end: setting.nextPickupNumberEnd!,
            startsOn: next.toISOString().slice(0, 10),
          }
        : null,
    updatedAt: setting.updatedAt && toKstIso(setting.updatedAt),
  };
}

/** 점포의 주문 설정(pickup_store_settings). */
@Injectable()
export class OrderSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(storeId: number): Promise<OrderSettingsResponseDto> {
    const setting = await this.prisma.pickupStoreSetting.findUnique({
      where: { storeId },
    });
    return toResponse(setting ?? DEFAULTS, kstToday());
  }

  async patch(
    storeId: number,
    {
      autoCancelMinutes,
      minPickupMinutes,
      pickupNumberRange,
    }: PatchOrderSettingsDto,
  ): Promise<OrderSettingsResponseDto> {
    if (
      autoCancelMinutes === undefined &&
      minPickupMinutes === undefined &&
      !pickupNumberRange
    )
      // 입력 검사 400 과 같이 message 를 목록으로 준다.
      throw new BadRequestException(['저장할 값을 보내 주세요.']);

    return this.prisma.$transaction(async (tx) => {
      // 잠글 행을 먼저 만든다. 두 PC 가 함께 처음 저장해도 ON CONFLICT DO NOTHING 이라 뒤 요청은 앞 커밋을 기다린다.
      await tx.pickupStoreSetting.createMany({
        data: { storeId },
        skipDuplicates: true,
      });
      await tx.$queryRaw`SELECT 1 FROM pickup_store_settings WHERE store_id = ${storeId} FOR UPDATE`;
      const setting = await tx.pickupStoreSetting.findUniqueOrThrow({
        where: { storeId },
      });
      // 날짜는 잠금을 기다린 뒤에 정한다 — 0시를 넘겨 기다렸으면 새 날짜가 오늘이다.
      const today = kstToday();

      let numbers: Prisma.PickupStoreSettingUpdateInput = {};
      if (pickupNumberRange) {
        // 오늘 번호대를 현재 값으로 적으면 지난 예약이 함께 옮겨진다. 이미 나간 번호와 겹치지 않게 새 값은 내일부터다.
        const [start, end] = pickupNumberRangeOf(setting, today);
        const isSame =
          pickupNumberRange.start === start && pickupNumberRange.end === end;
        numbers = {
          pickupNumberStart: start,
          pickupNumberEnd: end,
          nextPickupNumberStart: isSame ? null : pickupNumberRange.start,
          nextPickupNumberEnd: isSame ? null : pickupNumberRange.end,
          nextPickupNumberDate: isSame ? null : addDays(today, 1),
        };
      }
      // undefined 인 칸은 Prisma 가 쓰지 않는다.
      const saved = await tx.pickupStoreSetting.update({
        where: { storeId },
        data: { autoCancelMinutes, minPickupMinutes, ...numbers },
      });
      return toResponse(saved, today);
    });
  }
}
