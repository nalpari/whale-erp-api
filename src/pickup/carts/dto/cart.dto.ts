// 고객 앱의 장바구니 값 (F-CRTEDT · S-MDCART · S-CEQTYD · S-CEOPTC). 경로는 carts.controller.ts, 요청 검사는 cart.request.dto.ts.

/** 옵션 하나 — 같은 옵션이란 옵션과 옵션 수량이 모두 같은 것이다 (S-MDCART). */
export type CartOptionInput = { productOptionId: number; quantity: number };

/** 담을 메뉴 한 줄. */
export type CartLineInput = {
  productId: number;
  quantity: number;
  options: CartOptionInput[];
};

/** 기기에 있던 줄 — 비회원 장바구니를 확인하거나 로그인 때 서버로 옮길 때 보낸다. 이름은 뺀 것을 알릴 때만 쓴다. */
export type DeviceCartLine = Omit<CartLineInput, 'options'> & {
  productName: string;
  options: (CartOptionInput & { optionName: string })[];
};

/** 줄이 없으면 점포가 없을 수 있다(빈 장바구니의 storeId 는 null) */
export type DeviceCart = { storeId: number | null; lines: DeviceCartLine[] };

/**
 * 장바구니 줄에 걸린 것 — 장바구니를 볼 때는 옵션만 본다. 품절 · 판매 중지 · 가격은 [결제하기] 확인(S-PYCHCK)에서 본다.
 * OPTION_UNAVAILABLE 은 점포가 판매를 멈춘 옵션(다시 켜면 되돌아온다), OPTION_INVALID 는 필수 묶음이 비었거나 옵션 수량이 넘친 것이다.
 */
export type CartLineIssue = 'OPTION_UNAVAILABLE' | 'OPTION_INVALID';

export class CartOptionDto {
  productOptionId: number;
  /** 지금 이름. 판매를 멈춘 옵션이면 담을 때의 이름 */
  optionName: string;
  quantity: number;
  /** 이 옵션이 메뉴 1개에 더하는 금액(원, MNU-05). 셈할 수 없으면 null */
  addedAmount: number | null;
}

export class CartLineDto {
  /** 회원 장바구니의 줄 ID — 비회원 확인에서는 null */
  cartItemId: number | null;
  productId: number;
  productName: string;
  quantity: number;
  /** 지금 적용 가격(원) */
  priceAmount: number;
  /** 할인가가 있을 때 취소선으로 보일 판매가(원). 없으면 null */
  listPriceAmount: number | null;
  options: CartOptionDto[];
  /** (가격 + 옵션 금액) × 수량. 걸린 것이 있으면 null */
  lineAmount: number | null;
  issues: CartLineIssue[];
}

export type CartNoticeCode =
  /** 장바구니 점포가 앱에 보이지 않아 장바구니를 비웠다 */
  | 'STORE_UNAVAILABLE'
  /** 지워진 메뉴를 뺐다 */
  | 'PRODUCT_REMOVED'
  /** 운영을 멈춘 옵션을 지웠다 */
  | 'OPTION_REMOVED'
  /** 합친 수량이 20을 넘어 20까지만 담았다 */
  | 'QUANTITY_CAPPED'
  /** 로그인하며 서버 장바구니를 기기 장바구니로 바꿨다 */
  | 'CART_REPLACED';

export class CartNoticeDto {
  code: CartNoticeCode;
  /** 앱이 그대로 보일 문구. 여러 줄이면 줄바꿈으로 잇는다 */
  message: string;
}

export class CartDto {
  /** 비었으면 null */
  storeId: number | null;
  /** 최근 담은 줄이 위 */
  lines: CartLineDto[];
  /** 줄 금액 합계(원). 셈할 수 없는 줄이 있으면 null */
  totalAmount: number | null;
  notices: CartNoticeDto[];
}
