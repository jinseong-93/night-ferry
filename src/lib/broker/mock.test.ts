import { describe, expect, it } from "vitest";
import { MockBroker } from "@/lib/broker/mock";

describe("MockBroker", () => {
  it("매수하면 현금이 줄고 보유가 생긴다", async () => {
    const b = new MockBroker({ cash: 1_000_000 });
    await b.placeOrder({ symbol: "005930", side: "buy", qty: 3, price: 100_000 });

    const bal = await b.getBalance();
    expect(bal.cash).toBe(700_000);
    expect(bal.holdings).toHaveLength(1);
    expect(bal.holdings[0]).toMatchObject({ symbol: "005930", qty: 3, avgPrice: 100_000 });
  });

  it("현금이 모자라면 거부한다", async () => {
    const b = new MockBroker({ cash: 100_000 });
    await expect(
      b.placeOrder({ symbol: "005930", side: "buy", qty: 3, price: 100_000 }),
    ).rejects.toThrow("현금 부족");
  });

  it("보유 수량보다 많이 팔 수 없다", async () => {
    const b = new MockBroker({ cash: 1_000_000 });
    await b.placeOrder({ symbol: "005930", side: "buy", qty: 1, price: 100_000 });
    await expect(
      b.placeOrder({ symbol: "005930", side: "sell", qty: 2, price: 100_000 }),
    ).rejects.toThrow("보유 수량 부족");
  });

  it("전량 매도하면 보유에서 사라진다", async () => {
    const b = new MockBroker({ cash: 1_000_000 });
    await b.placeOrder({ symbol: "005930", side: "buy", qty: 2, price: 100_000 });
    await b.placeOrder({ symbol: "005930", side: "sell", qty: 2, price: 110_000 });

    const bal = await b.getBalance();
    expect(bal.holdings).toHaveLength(0);
    expect(bal.cash).toBe(1_020_000); // 100만 - 20만 + 22만
  });

  it("추가 매수하면 평균단가를 다시 계산한다", async () => {
    const b = new MockBroker({ cash: 1_000_000 });
    await b.placeOrder({ symbol: "005930", side: "buy", qty: 1, price: 100_000 });
    await b.placeOrder({ symbol: "005930", side: "buy", qty: 1, price: 120_000 });

    const bal = await b.getBalance();
    expect(bal.holdings[0]?.avgPrice).toBe(110_000);
  });

  it("보낸 주문을 기록한다", async () => {
    const b = new MockBroker({ cash: 1_000_000 });
    const { orderNo } = await b.placeOrder({ symbol: "005930", side: "buy", qty: 1, price: 50_000 });
    expect(orderNo).toMatch(/^MOCK\d{6}$/);
    expect(b.placed).toHaveLength(1);
  });
});
