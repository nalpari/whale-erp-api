import { PrismaService } from '../../prisma/prisma.service';
import { StoreCatalogService } from './store-catalog.service';

/** 판매 채널 — 채널마다 가격 · 판매 여부 설정 줄이 따로라, 읽는 쿼리가 그 채널 줄만 골라야 한다. */
describe('StoreCatalogService 판매 채널', () => {
  const store = { storeId: 7, bpCodeId: 8 };
  const now = new Date('2026-12-29T03:00:00Z');

  function setup() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      productListSchedule: { findFirst: jest.fn().mockResolvedValue(null) },
      product: { findMany },
    } as unknown as PrismaService;
    return { service: new StoreCatalogService(prisma), findMany };
  }

  /** product.findMany 의 include 에 쓰인 채널 코드들 */
  type ChannelInclude = {
    priceListItems: {
      include: {
        priceListItemServicePrices: { where: { serviceCode: string } };
      };
    };
    storeProductSettings: {
      include: {
        storeProductServiceSettings: { where: { serviceCode: string } };
      };
    };
  };

  /** product.findMany 의 include 에 쓰인 채널 코드들 */
  function channelsOf(findMany: jest.Mock): string[] {
    const [[args]] = findMany.mock.calls as [[{ include: ChannelInclude }]];
    const { include } = args;
    return [
      include.priceListItems.include.priceListItemServicePrices.where
        .serviceCode,
      include.storeProductSettings.include.storeProductServiceSettings.where
        .serviceCode,
    ];
  }

  it('채널을 주지 않으면 픽업오더 설정으로 읽는다', async () => {
    const { service, findMany } = setup();
    await service.findMenu(store, 50, now);
    expect(channelsOf(findMany)).toEqual(['PICK_UP_ORDER', 'PICK_UP_ORDER']);
  });

  it('POS 를 주면 POS 설정으로 읽는다', async () => {
    const { service, findMany } = setup();
    await service.findMenu(store, 50, now, 'POS');
    expect(channelsOf(findMany)).toEqual(['POS', 'POS']);
  });
});
