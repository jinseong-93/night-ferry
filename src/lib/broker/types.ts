// 증권사 추상화. 로컬 개발·테스트에서 MockBroker 로 갈아끼우기 위한 인터페이스입니다.

export type Side = "buy" | "sell";

export type Holding = {
  symbol: string;
  qty: number;
  /** 평균 매입가 (원) */
  avgPrice: number;
  /** 현재가 (원) */
  currentPrice: number;
};

export type Balance = {
  /** 주문 가능 현금 (원) */
  cash: number;
  holdings: Holding[];
};

export type OrderRequest = {
  symbol: string;
  side: Side;
  qty: number;
  /** 지정가 (원). 생략하고 ordDvsn 도 없으면 시장가입니다. */
  price?: number;
  /**
   * KIS 주문구분 코드(ORD_DVSN). 생략하면 price 유무로 지정가/시장가가 갈립니다.
   * 시간외 종가 매수처럼 특수 구분이 필요할 때 직접 넣습니다.
   * 값은 lib/broker/kis.ts 의 ORD_DVSN 을 쓰세요.
   */
  ordDvsn?: string;
  /** 조건가격(CNDT_PRIC). 스톱지정가 주문에만 씁니다 — 이 가격에 닿으면 price 지정가 주문이 살아납니다. */
  condPrice?: number;
};

export type OrderResult = {
  /** 증권사 주문번호 */
  orderNo: string;
  /** 한국거래소전송주문조직번호. 정정·취소에 주문번호와 같이 필요합니다. */
  orgNo?: string;
};

export interface Broker {
  getBalance(): Promise<Balance>;
  placeOrder(req: OrderRequest): Promise<OrderResult>;
}
