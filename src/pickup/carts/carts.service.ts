import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { INVALID_SESSION_MESSAGE } from '../../auth-session/auth-session.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  type CatalogProduct,
  StoreCatalogService,
} from '../catalog/store-catalog.service';
import {
  checkLine,
  type LineIssue,
  MAX_CART_LINES,
  MAX_LINE_QUANTITY,
} from '../orders/order-rules';
import { isOpenForBusiness } from '../stores/store-open';
import { CART_RETENTION_MS } from './cart-purge';
import type {
  CartDto,
  CartLineDto,
  CartLineInput,
  CartLineIssue,
  CartNoticeDto,
  CartOptionInput,
  DeviceCart,
} from './dto/cart.dto';

/** 장바구니 줄 — 회원 장바구니의 행이거나 기기에서 보낸 줄이다(cartItemId null). */
type StoredLine = {
  cartItemId: number | null;
  productId: number;
  productName: string;
  quantity: number;
  options: (CartOptionInput & { optionName: string })[];
};

const NOTICE = {
  STORE_UNAVAILABLE: '주문할 수 없는 점포라 장바구니를 비웠습니다.',
  QUANTITY_CAPPED: '한 메뉴는 최대 20개까지 담을 수 있습니다.',
  CART_REPLACED:
    '이전에 담아 둔 장바구니는 삭제되고, 지금 담은 메뉴로 바뀌었습니다.', // wording-check-ignore 명세 원문(F-CRTEDT)
} as const;

const fail = (
  status: HttpStatus,
  code: string,
  message: string,
  extra: object = {},
) => new HttpException({ statusCode: status, code, message, ...extra }, status);
const itemNotFound = () =>
  fail(
    HttpStatus.NOT_FOUND,
    'CART_ITEM_NOT_FOUND',
    '장바구니에 없는 메뉴입니다.',
  );

const itemInclude = {
  options: { orderBy: { productOptionId: 'asc' } },
} satisfies Prisma.PickupCartItemInclude;

/**
 * 회원 장바구니 (F-CRTEDT) — 비회원 장바구니는 기기에 있고, 여기서는 확인(inspect)만 한다.
 *
 * 쓰는 트랜잭션은 모두 회원 행 FOR KEY SHARE → 회원별 advisory lock → 장바구니 행 FOR UPDATE 차례로 잡는다. 탈퇴는
 * 회원 행 FOR UPDATE → 장바구니 삭제, 결제 승인(completePayment)은 주문 행 → 장바구니 행 차례이므로 엇갈리지 않는다.
 */
@Injectable()
export class CartsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: StoreCatalogService,
  ) {}

  /**
   * 장바구니 열기 — 되돌아오지 않는 변경만 정리하고 알린다: 앱에 보이지 않는 점포면 비우고, 지워진 메뉴를 빼고,
   * 운영을 멈춘 옵션을 지운다. 품절 · 판매 중지 · 주문받기 · 가격은 보지 않는다 (F-CRTEDT 확인 시점).
   */
  async open(
    customerId: number,
    extra: CartNoticeDto[] = [],
    attempt = 0,
  ): Promise<CartDto> {
    const now = new Date();
    // 카탈로그는 잠그기 전에 읽는다 — 잠금을 쥔 채 풀에서 연결을 더 빌리면 풀이 바닥날 수 있고, 승인도 그만큼 기다린다
    const cart = await this.prisma.pickupCart.findUnique({
      where: { customerId },
      include: {
        items: {
          include: itemInclude,
          orderBy: [{ createdAt: 'desc' }, { pickupCartItemId: 'desc' }],
        },
      },
    });
    if (!cart || isExpired(cart.updatedAt, now)) {
      // 7일이 지났으면 lock 이 지운다
      if (cart)
        await this.prisma.$transaction((tx) => this.lock(tx, customerId, now));
      return emptyCart(extra);
    }
    const result = await this.review(
      cart.storeId,
      cart.items.map(toStored),
      now,
    );
    const applied = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, customerId, now);
      // 읽은 뒤 누가 바꿨거나(담기 · 고치기 · 다른 열기의 정리) 승인으로 비워졌으면, 읽은 값으로 지우거나 고치지 않는다
      const current = await tx.pickupCartItem.findMany({
        where: { customerId },
        include: itemInclude,
      });
      if (
        locked?.storeId !== cart.storeId ||
        signatureOf(current) !== signatureOf(cart.items)
      )
        return false;
      if (!result) {
        await tx.pickupCart.delete({ where: { customerId } });
        return true;
      }
      // 줄 번호로만 지우고 고친다 — 읽은 뒤 더 담긴 줄은 건드리지 않는다
      const { removedItemIds, removedOptions, mergedItems } = result;
      if (removedItemIds.length)
        await tx.pickupCartItem.deleteMany({
          where: { pickupCartItemId: { in: removedItemIds } },
        });
      if (removedOptions.length)
        await tx.pickupCartItemOption.deleteMany({
          where: {
            OR: removedOptions.map(({ cartItemId, productOptionId }) => ({
              pickupCartItemId: cartItemId,
              productOptionId,
            })),
          },
        });
      for (const { cartItemId, quantity } of mergedItems)
        await tx.pickupCartItem.updateMany({
          where: { pickupCartItemId: cartItemId },
          data: { quantity },
        });
      // 다 빠졌으면 장바구니 행도 지운다 — 행이 있으면 줄이 하나 이상이다
      if (!(await tx.pickupCartItem.count({ where: { customerId } })))
        await tx.pickupCart.delete({ where: { customerId } });
      return true;
    });
    // 바뀐 장바구니를 다시 읽는다. 계속 바뀌면 두 번까지만 — 그 뒤로는 정리하지 않은 채 읽은 값을 준다
    if (!applied && attempt < 2)
      return this.open(customerId, extra, attempt + 1);
    if (!result) return emptyCart([...extra, storeUnavailable()]);
    return { ...result.view, notices: [...extra, ...result.view.notices] };
  }

  /** 비회원 장바구니 확인 — 회원 장바구니를 열 때와 같은 것을 보고 정리한 줄을 준다. 아무것도 저장하지 않는다. */
  async inspect(device: DeviceCart): Promise<CartDto> {
    const lines = device.lines.map((line) => ({ ...line, cartItemId: null }));
    const { storeId } = device;
    if (!lines.length || storeId === null) return emptyCart();
    const result = await this.review(storeId, lines, new Date());
    return result ? result.view : emptyCart([storeUnavailable()]);
  }

  /**
   * 담기 (S-MDCART) — 같은 메뉴 · 같은 옵션 줄이 있으면 수량을 늘리고(20까지), 없으면 새 줄을 위에 만든다.
   * 다른 점포 메뉴가 있으면 replaceOtherStore 일 때만 앞의 메뉴를 모두 지우고 담는다.
   */
  async add(
    customerId: number,
    request: {
      storeId: number;
      line: CartLineInput;
      replaceOtherStore: boolean;
    },
  ): Promise<CartDto> {
    const { storeId, line } = request;
    const now = new Date();
    const product = await this.orderableProduct(storeId, line, now, {
      requireOpen: true,
    });
    let capped = false;
    await this.prisma.$transaction(async (tx) => {
      const cart = await this.lock(tx, customerId, now);
      if (cart && cart.storeId !== storeId) {
        if (!request.replaceOtherStore)
          throw fail(
            HttpStatus.CONFLICT,
            'CART_OTHER_STORE',
            '장바구니에는 같은 점포의 메뉴만 담을 수 있습니다. 이전에 담은 메뉴를 삭제하고, 선택한 메뉴를 장바구니에 담을까요?',
            { cartStoreId: cart.storeId },
          );
        // 행은 두고 줄만 지운다 — 행을 지우고 새로 만들면 겹친 결제 승인의 장바구니 비우기가 새 행을 놓친다
        await tx.pickupCartItem.deleteMany({ where: { customerId } });
        await tx.pickupCart.update({
          where: { customerId },
          data: { storeId, createdAt: now, updatedAt: now },
        });
      } else if (cart)
        await tx.pickupCart.update({
          where: { customerId },
          data: { updatedAt: now },
        });
      else
        await tx.pickupCart.create({
          data: { customerId, storeId, createdAt: now, updatedAt: now },
        });

      const items = await tx.pickupCartItem.findMany({
        where: { customerId },
        include: itemInclude,
      });
      const same = items.find((item) => isSameLine(toStored(item), line));
      if (same) {
        const total = same.quantity + line.quantity;
        capped = total > MAX_LINE_QUANTITY;
        // 다시 담으면 최근 담은 줄이 되어 위로 간다
        await tx.pickupCartItem.update({
          where: { pickupCartItemId: same.pickupCartItemId },
          data: {
            quantity: Math.min(total, MAX_LINE_QUANTITY),
            createdAt: now,
          },
        });
        return;
      }
      if (items.length >= MAX_CART_LINES) throw cartFull();
      await tx.pickupCartItem.create({
        data: {
          customerId,
          productId: line.productId,
          productName: product.name,
          quantity: line.quantity,
          createdAt: now,
          options: { create: namedOptions(line.options, product) },
        },
      });
    });
    return this.open(customerId, capped ? [quantityCapped()] : []);
  }

  /** 수량 바꾸기 (S-CEQTYD). 1~20 은 부르는 쪽이 검사한다. */
  async changeQuantity(
    customerId: number,
    cartItemId: number,
    quantity: number,
  ): Promise<CartDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockedItem(tx, customerId, cartItemId);
      await tx.pickupCartItem.update({
        where: { pickupCartItemId: cartItemId },
        data: { quantity },
      });
    });
    return this.open(customerId);
  }

  /**
   * 옵션 바꾸기 (S-CEOPTC) — 메뉴 상세와 같은 규칙으로 확인한다. 바꾼 결과가 다른 줄과 같은 메뉴 · 같은 옵션이면
   * 그 줄을 이 줄에 합친다(20까지).
   */
  async changeOptions(
    customerId: number,
    cartItemId: number,
    options: CartOptionInput[],
  ): Promise<CartDto> {
    const now = new Date();
    // 메뉴 값은 잠그기 전에 읽는다(open 과 같은 까닭). 줄의 메뉴 · 점포는 바뀌지 않는다 — 점포를 바꾸면 줄이 지워진다
    const before = await this.prisma.pickupCartItem.findFirst({
      where: { pickupCartItemId: cartItemId, customerId },
      include: { cart: { select: { storeId: true } } },
    });
    if (!before) throw itemNotFound();
    // 준비중이어도 장바구니는 고칠 수 있다 — 주문받기는 [결제하기] 확인이 본다
    const product = await this.orderableProduct(
      before.cart.storeId,
      { productId: before.productId, quantity: before.quantity, options },
      now,
      { requireOpen: false },
    );
    let capped = false;
    await this.prisma.$transaction(async (tx) => {
      const { item } = await this.lockedItem(tx, customerId, cartItemId);
      const line = {
        productId: item.productId,
        quantity: item.quantity,
        options,
      };
      const others = await tx.pickupCartItem.findMany({
        where: { customerId, pickupCartItemId: { not: cartItemId } },
        include: itemInclude,
      });
      const same = others.find((other) => isSameLine(toStored(other), line));
      let quantity = item.quantity;
      if (same) {
        const total = item.quantity + same.quantity;
        capped = total > MAX_LINE_QUANTITY;
        quantity = Math.min(total, MAX_LINE_QUANTITY);
        await tx.pickupCartItem.delete({
          where: { pickupCartItemId: same.pickupCartItemId },
        });
      }
      await tx.pickupCartItemOption.deleteMany({
        where: { pickupCartItemId: cartItemId },
      });
      await tx.pickupCartItem.update({
        where: { pickupCartItemId: cartItemId },
        data: {
          quantity,
          productName: product.name,
          options: { create: namedOptions(options, product) },
        },
      });
    });
    return this.open(customerId, capped ? [quantityCapped()] : []);
  }

  /** 지우기 (S-CEQTYD) — 확인 없이 바로. 마지막 줄이면 장바구니도 지운다. */
  async remove(customerId: number, cartItemId: number): Promise<CartDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockedItem(tx, customerId, cartItemId);
      await tx.pickupCartItem.delete({
        where: { pickupCartItemId: cartItemId },
      });
      const left = await tx.pickupCartItem.count({ where: { customerId } });
      if (!left) await tx.pickupCart.delete({ where: { customerId } });
    });
    return this.open(customerId);
  }

  /**
   * 로그인 때 기기 장바구니 옮기기 (F-CRTEDT 저장 위치) — 기기 장바구니가 비었으면 서버 장바구니를 그대로 쓴다.
   * 둘 다 있으면 합치지 않고 기기 장바구니로 바꾸고 알린다. 가격 · 품절은 저장하지 않고 열 때 다시 본다.
   * 줄 수 · 수량 · 같은 줄 합치기는 기기가 담을 때 이미 지켰다고 보고, 줄 수 · 수량의 범위만 부르는 쪽이 검사한다.
   */
  async replace(customerId: number, device: DeviceCart): Promise<CartDto> {
    const { storeId } = device;
    if (!device.lines.length || storeId === null) return this.open(customerId);
    // 기기 줄을 먼저 정리해 본다 — 점포가 앱에 보이지 않거나 남는 줄이 없으면 바꾸지 않는다. 바꾼 뒤 열면 비워져
    // 서버 장바구니까지 잃는다
    const now = new Date();
    const checked = await this.review(
      storeId,
      device.lines.map((line) => ({ ...line, cartItemId: null })),
      now,
    );
    if (!checked) return this.open(customerId, [storeUnavailable()]);
    if (!checked.view.lines.length)
      return this.open(customerId, checked.view.notices);
    const replaced = await this.prisma.$transaction(async (tx) => {
      const cart = await this.lock(tx, customerId, now);
      // 행은 두고 줄만 바꾼다(add 와 같은 까닭)
      if (cart) {
        await tx.pickupCartItem.deleteMany({ where: { customerId } });
        await tx.pickupCart.update({
          where: { customerId },
          data: { storeId, createdAt: now, updatedAt: now },
        });
      } else
        await tx.pickupCart.create({
          data: { customerId, storeId, createdAt: now, updatedAt: now },
        });
      // 담은 순서를 지킨다 — 기기 줄은 최근 담은 것이 위다
      for (const [i, line] of device.lines.entries())
        await tx.pickupCartItem.create({
          data: {
            customerId,
            productId: line.productId,
            productName: line.productName,
            quantity: line.quantity,
            createdAt: new Date(now.getTime() - i),
            options: {
              create: line.options.map((o) => ({
                productOptionId: o.productOptionId,
                optionName: o.optionName,
                quantity: o.quantity,
              })),
            },
          },
        });
      return !!cart;
    });
    return this.open(customerId, replaced ? [cartReplaced()] : []);
  }

  /** 회원별로 차례를 정하고 장바구니 행을 잠근다. 7일이 지난 장바구니는 지우고 없는 것으로 본다. */
  private async lock(
    tx: Prisma.TransactionClient,
    customerId: number,
    now: Date,
  ): Promise<{ storeId: number; updatedAt: Date } | null> {
    // 가드가 확인한 뒤 탈퇴했을 수 있다 — 탈퇴가 장바구니를 지운 뒤 다시 만들지 않게 탈퇴(FOR UPDATE)와 차례를 맞춘다.
    // FOR KEY SHARE 는 탈퇴만 기다리고 비밀번호 변경 같은 회원 행 수정은 막지 않는다
    const [customer] = await tx.$queryRaw<
      { customerId: number }[]
    >`SELECT customer_id AS "customerId" FROM customers WHERE customer_id = ${customerId} AND status = 'ACTIVE' FOR KEY SHARE`;
    if (!customer) throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    // 행이 없을 때 둘이 함께 만들지 않게 — 행 잠금만으로는 없는 행을 막을 수 없다
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pickup_carts:customer:${customerId}`}, 0))`;
    const [cart] = await tx.$queryRaw<
      { storeId: number; updatedAt: Date }[]
    >`SELECT store_id AS "storeId", updated_at AS "updatedAt" FROM pickup_carts WHERE customer_id = ${customerId} FOR UPDATE`;
    if (!cart) return null;
    if (isExpired(cart.updatedAt, now)) {
      await tx.pickupCart.delete({ where: { customerId } });
      return null;
    }
    return cart;
  }

  /** 장바구니를 잠그고 그 줄을 찾는다. 바꾸는 것이므로 마지막으로 바꾼 시각도 고친다. */
  private async lockedItem(
    tx: Prisma.TransactionClient,
    customerId: number,
    cartItemId: number,
  ) {
    const now = new Date();
    const cart = await this.lock(tx, customerId, now);
    const item =
      cart &&
      (await tx.pickupCartItem.findFirst({
        where: { pickupCartItemId: cartItemId, customerId },
      }));
    if (!cart || !item) throw itemNotFound();
    await tx.pickupCart.update({
      where: { customerId },
      data: { updatedAt: now },
    });
    return { cart, item };
  }

  /**
   * 담거나 옵션을 바꿀 수 있는지 — 앱에 보이는 점포의 보이는 메뉴이고, 품절이 아니고 옵션이 맞아야 한다 (S-MDCART · S-CEOPTC).
   * 담기는 영업중 점포여야 한다 (MNU-15).
   */
  private async orderableProduct(
    storeId: number,
    line: CartLineInput,
    now: Date,
    { requireOpen }: { requireOpen: boolean },
  ): Promise<CatalogProduct> {
    const [store, setting] = await Promise.all([
      this.catalog.findStore(storeId),
      this.prisma.pickupStoreSetting.findUnique({ where: { storeId } }),
    ]);
    if (!store)
      throw fail(
        HttpStatus.NOT_FOUND,
        'STORE_NOT_FOUND',
        '점포를 찾을 수 없습니다.',
      );
    // 메뉴 화면과 같은 영업중(1분) — 결제를 막는 30초 기준은 [결제하기] 확인이 본다
    if (requireOpen && !isOpenForBusiness(setting, now))
      throw fail(
        HttpStatus.CONFLICT,
        'STORE_NOT_OPEN',
        '준비중인 점포라 담을 수 없습니다.',
      );
    const products = await this.catalog.findProducts(
      store,
      [line.productId],
      now,
    );
    const product = products.get(line.productId);
    const { issues } = checkLine(line, product);
    if (!product || issues.length)
      throw fail(
        HttpStatus.CONFLICT,
        'LINE_NOT_ORDERABLE',
        '담을 수 없는 메뉴입니다.',
        { issues },
      );
    return product;
  }

  /**
   * 열 때의 정리와 보일 값. 앱에 보이지 않는 점포면 null — 장바구니를 비울 차례다.
   * 줄은 받은 순서 그대로 둔다.
   */
  private async review(
    storeId: number,
    lines: StoredLine[],
    now: Date,
  ): Promise<{
    view: CartDto;
    removedItemIds: number[];
    removedOptions: { cartItemId: number; productOptionId: number }[];
    /** 합친 줄의 새 수량 */
    mergedItems: { cartItemId: number; quantity: number }[];
  } | null> {
    const store = await this.catalog.findStore(storeId);
    if (!store) return null;
    const [products, operating] = await Promise.all([
      this.catalog.findProducts(
        store,
        lines.map((l) => l.productId),
        now,
      ),
      this.catalog.findOperatingOptions(
        lines.flatMap((l) => l.options.map((o) => o.productOptionId)),
      ),
    ]);

    const removedProducts: StoredLine[] = [];
    const removedOptions: {
      line: StoredLine;
      optionName: string;
      productOptionId: number;
    }[] = [];
    const kept = lines.flatMap((line) => {
      const product = products.get(line.productId);
      if (!product) {
        removedProducts.push(line);
        return [];
      }
      const options = line.options.filter((o) => {
        const isOperating = operating.get(o.productOptionId) === line.productId;
        if (!isOperating)
          removedOptions.push({
            line,
            optionName: o.optionName,
            productOptionId: o.productOptionId,
          });
        return isOperating;
      });
      return [{ line: { ...line, options }, product }];
    });

    // 옵션을 지워 같은 메뉴 · 같은 옵션이 된 줄은 위의 줄에 합친다(20까지, S-MDCART)
    const merged: typeof kept = [];
    const mergedAway: StoredLine[] = [];
    const grown = new Set<(typeof kept)[number]>();
    let capped = false;
    for (const entry of kept) {
      const same = merged.find((m) => isSameLine(m.line, entry.line));
      if (!same) {
        merged.push(entry);
        continue;
      }
      const total = same.line.quantity + entry.line.quantity;
      capped ||= total > MAX_LINE_QUANTITY;
      same.line = {
        ...same.line,
        quantity: Math.min(total, MAX_LINE_QUANTITY),
      };
      mergedAway.push(entry.line);
      grown.add(same);
    }

    const notices: CartNoticeDto[] = [];
    if (removedProducts.length)
      notices.push({
        code: 'PRODUCT_REMOVED',
        message: `판매하지 않는 메뉴를 장바구니에서 뺐습니다. ${unique(removedProducts.map((l) => l.productName)).join(', ')}`,
      });
    if (removedOptions.length)
      notices.push({
        code: 'OPTION_REMOVED',
        message: removedOptions
          .map(
            ({ line, optionName }) =>
              `${line.productName} - ${optionName}은(는) 옵션으로 제공되지 않아 삭제했습니다.`,
          )
          .join('\n'),
      });

    if (capped) notices.push(quantityCapped());

    const viewLines = merged.map(({ line, product }) => viewOf(line, product));
    return {
      view: {
        storeId: viewLines.length ? storeId : null,
        lines: viewLines,
        totalAmount: viewLines.every((l) => l.lineAmount !== null)
          ? viewLines.reduce((sum, l) => sum + l.lineAmount!, 0)
          : null,
        notices,
      },
      removedItemIds: [...removedProducts, ...mergedAway].flatMap((l) =>
        l.cartItemId === null ? [] : [l.cartItemId],
      ),
      mergedItems: [...grown].flatMap(({ line }) =>
        line.cartItemId === null
          ? []
          : [{ cartItemId: line.cartItemId, quantity: line.quantity }],
      ),
      removedOptions: removedOptions.flatMap(({ line, productOptionId }) =>
        line.cartItemId === null
          ? []
          : [{ cartItemId: line.cartItemId, productOptionId }],
      ),
    };
  }
}

/** 보일 줄 — 가격은 노출 · 품절과 상관없이 셈한다. 걸린 것은 옵션만 준다. */
function viewOf(line: StoredLine, product: CatalogProduct): CartLineDto {
  const { issues, priced } = checkLine(line, {
    ...product,
    isVisible: true,
    isSoldOut: false,
  });
  const lineIssues = issues.filter(
    (i: LineIssue): i is CartLineIssue =>
      i === 'OPTION_UNAVAILABLE' || i === 'OPTION_INVALID',
  );
  // 고른 옵션이 품절이어도 checkLine 은 금액을 셈한다 — 장바구니 보기에서는 품절을 보지 않는다
  return {
    cartItemId: line.cartItemId,
    productId: line.productId,
    productName: product.name,
    quantity: line.quantity,
    priceAmount: product.priceAmount,
    listPriceAmount: product.listPriceAmount,
    options: line.options.map((o) => {
      const p = priced?.options.find(
        (x) => x.productOptionId === o.productOptionId,
      );
      return {
        productOptionId: o.productOptionId,
        optionName: p?.optionName ?? o.optionName,
        quantity: o.quantity,
        addedAmount: p?.addedAmount ?? null,
      };
    }),
    lineAmount: lineIssues.length ? null : (priced?.lineAmount ?? null),
    issues: lineIssues,
  };
}

const toStored = (item: {
  pickupCartItemId: number;
  productId: number;
  productName: string;
  quantity: number;
  options: { productOptionId: number; optionName: string; quantity: number }[];
}): StoredLine => ({
  cartItemId: item.pickupCartItemId,
  productId: item.productId,
  productName: item.productName,
  quantity: item.quantity,
  options: item.options.map(({ productOptionId, optionName, quantity }) => ({
    productOptionId,
    optionName,
    quantity,
  })),
});

/** 같은 메뉴 · 같은 옵션 — 옵션과 옵션 수량이 모두 같다 (S-MDCART). */
function isSameLine(
  a: Pick<StoredLine, 'productId' | 'options'>,
  b: CartLineInput,
): boolean {
  const key = (options: CartOptionInput[]) =>
    options
      .map((o) => `${o.productOptionId}:${o.quantity}`)
      .sort()
      .join(',');
  return a.productId === b.productId && key(a.options) === key(b.options);
}

/** 확인을 지난 옵션에 지금 이름을 붙인다. */
function namedOptions(options: CartOptionInput[], product: CatalogProduct) {
  const names = new Map(
    product.optionSets.flatMap((set) =>
      set.options.map((o) => [o.productOptionId, o.name] as const),
    ),
  );
  return options.map((o) => ({
    productOptionId: o.productOptionId,
    optionName: names.get(o.productOptionId)!,
    quantity: o.quantity,
  }));
}

const unique = (values: string[]) => [...new Set(values)];
/** 줄 번호 · 수량 · 옵션 — 읽은 뒤 장바구니가 바뀌었는지 가른다. */
const signatureOf = (
  items: {
    pickupCartItemId: number;
    quantity: number;
    options: { productOptionId: number; quantity: number }[];
  }[],
) =>
  items
    .map(
      (i) =>
        `${i.pickupCartItemId}:${i.quantity}:${i.options
          .map((o) => `${o.productOptionId}x${o.quantity}`)
          .sort()
          .join('+')}`,
    )
    .sort()
    .join(',');
const isExpired = (updatedAt: Date, now: Date) =>
  now.getTime() - updatedAt.getTime() > CART_RETENTION_MS;
const emptyCart = (notices: CartNoticeDto[] = []): CartDto => ({
  storeId: null,
  lines: [],
  totalAmount: null,
  notices,
});
const storeUnavailable = (): CartNoticeDto => ({
  code: 'STORE_UNAVAILABLE',
  message: NOTICE.STORE_UNAVAILABLE,
});
const quantityCapped = (): CartNoticeDto => ({
  code: 'QUANTITY_CAPPED',
  message: NOTICE.QUANTITY_CAPPED,
});
const cartReplaced = (): CartNoticeDto => ({
  code: 'CART_REPLACED',
  message: NOTICE.CART_REPLACED,
});
const cartFull = () =>
  fail(
    HttpStatus.CONFLICT,
    'CART_FULL',
    '장바구니가 가득 찼습니다. 최대 20개 항목까지 담을 수 있습니다.',
  );
