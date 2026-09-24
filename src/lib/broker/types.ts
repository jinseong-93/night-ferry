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
  /**
   * 지정가 (원). 생략하면 시장가입니다.
   * 종가 체결 구간 전용 주문구분은 아직 넣지 않았습니다. docs/DECISIONS.md D5 확인 후 추가하세요.
   */
  price?: number;
};

export type OrderResult = {
  /** 증권사 주문번호 */
  orderNo: string;
};

export interface Broker {
  getBalance(): Promise<Balance>;
  placeOrder(req: OrderRequest): Promise<OrderResult>;
}
