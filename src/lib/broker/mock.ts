// 로컬 개발·테스트용 가짜 증권사. 실제 주문을 보내지 않고 메모리에서만 처리합니다.
import type { Balance, Broker, Holding, OrderRequest, OrderResult } from "@/lib/broker/types";

export class MockBroker implements Broker {
  private cash: number;
  private holdings: Map<string, Holding>;
  private seq = 0;
  /** 보낸 주문 기록. 테스트에서 검증용으로 읽습니다. */
  readonly placed: OrderRequest[] = [];

  constructor(init: { cash?: number; holdings?: Holding[] } = {}) {
    this.cash = init.cash ?? 1_000_000;
    this.holdings = new Map((init.holdings ?? []).map((h) => [h.symbol, { ...h }]));
  }

  async getBalance(): Promise<Balance> {
    return { cash: this.cash, holdings: [...this.holdings.values()].map((h) => ({ ...h })) };
  }

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    if (req.qty < 1) throw new Error(`수량은 1주 이상이어야 합니다: ${req.qty}`);

    const existing = this.holdings.get(req.symbol);
    const price = req.price ?? existing?.currentPrice ?? 0;
    if (price <= 0) {
      throw new Error(`${req.symbol} 체결가를 알 수 없습니다. price 를 넘기거나 보유 종목이어야 합니다.`);
    }

    if (req.side === "buy") {
      const cost = price * req.qty;
      if (cost > this.cash) throw new Error(`현금 부족: 필요 ${cost}원, 보유 ${this.cash}원`);
      this.cash -= cost;
      const qty = (existing?.qty ?? 0) + req.qty;
      const avgPrice = existing
        ? Math.round((existing.avgPrice * existing.qty + cost) / qty)
        : price;
      this.holdings.set(req.symbol, { symbol: req.symbol, qty, avgPrice, currentPrice: price });
    } else {
      if (!existing || existing.qty < req.qty) {
        throw new Error(`${req.symbol} 보유 수량 부족: 요청 ${req.qty}주, 보유 ${existing?.qty ?? 0}주`);
      }
      this.cash += price * req.qty;
      const qty = existing.qty - req.qty;
      if (qty === 0) this.holdings.delete(req.symbol);
      else this.holdings.set(req.symbol, { ...existing, qty, currentPrice: price });
    }

    this.placed.push({ ...req });
    return { orderNo: `MOCK${String(++this.seq).padStart(6, "0")}` };
  }

  /** 테스트에서 현재가를 움직일 때 씁니다. */
  setPrice(symbol: string, currentPrice: number) {
    const h = this.holdings.get(symbol);
    if (h) this.holdings.set(symbol, { ...h, currentPrice });
  }
}
