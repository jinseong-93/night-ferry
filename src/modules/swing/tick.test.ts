// 테마 스윙 장중 판단 테스트. 손절이 비는 순간이 없는지가 핵심입니다.
import { describe, expect, it } from "vitest";
import { decide, decideBuys, stopLimit, T, type MarketState, type Pos } from "@/modules/swing/tick";

const pos = (o: Partial<Pos> = {}): Pos => ({
  id: 1, symbol: "000001", status: "open", qty: 10, buyPrice: 10_000, stopPrice: 9_600, targetPrice: 10_800,
  stopMode: "order", stopOrderNo: "S1", stopOrderDay: "2026-10-08", holdUntil: "2026-10-15",
  buyOrderNo: "B1", sellOrderNo: null, sellReason: null, targetAlertedDay: null, ...o,
});
const mkt = (o: Partial<MarketState> = {}): MarketState => ({
  today: "2026-10-08", nowMin: 10 * 60 + 30, price: new Map([["000001", 10_000]]), fills: new Map(), openOrderNos: new Set(["S1"]), ...o,
});

describe("stopLimit", () => {
  it("조건가보다 2호가 아래", () => {
    expect(stopLimit(9_600)).toBe(9_580);
    expect(stopLimit(48_100)).toBe(48_000);
  });
});

describe("매수 중", () => {
  const b = pos({ status: "buying", buyPrice: null, stopOrderNo: null, stopOrderDay: null });
  it("다 채워지면 확정", () => {
    expect(decide(b, mkt({ nowMin: 9 * 60 + 5, fills: new Map([["B1", { qty: 10, price: 9_950 }]]) })))
      .toEqual({ kind: "confirmBuy", id: 1, qty: 10, price: 9_950 });
  });
  it("10:00 전 덜 채워졌으면 기다린다", () => {
    expect(decide(b, mkt({ nowMin: 9 * 60 + 30, fills: new Map([["B1", { qty: 4, price: 9_950 }]]) }))).toBeNull();
  });
  it("10:00 이 지나면 남은 것을 취소한다 — 일부 체결분은 넘긴다", () => {
    expect(decide(b, mkt({ nowMin: T.buyEnd, fills: new Map([["B1", { qty: 4, price: 9_950 }]]) })))
      .toEqual({ kind: "cancelBuy", id: 1, filledQty: 4, filledPrice: 9_950 });
  });
});

describe("보유 — 손절", () => {
  it("오늘 스톱이 안 걸려 있으면 건다 (날이 바뀌어도 다시)", () => {
    expect(decide(pos({ stopOrderNo: null }), mkt())).toMatchObject({ kind: "placeStop", condPrice: 9_600, limitPrice: 9_580 });
    expect(decide(pos({ stopOrderDay: "2026-10-07" }), mkt())).toMatchObject({ kind: "placeStop" });
  });
  it("걸었던 스톱이 미체결 목록에서 사라졌고 체결도 아니면 알린다(→ 감시 전환)", () => {
    expect(decide(pos(), mkt({ openOrderNos: new Set() }))).toEqual({ kind: "stopMissing", id: 1 });
  });
  it("스톱이 체결되면 손절 확정", () => {
    expect(decide(pos(), mkt({ openOrderNos: new Set(), fills: new Map([["S1", { qty: 10, price: 9_590 }]]) })))
      .toEqual({ kind: "stopFilled", id: 1, price: 9_590 });
  });
  it("갭 하락으로 스톱 지정가 아래면 시장가로 판다", () => {
    expect(decide(pos(), mkt({ price: new Map([["000001", 9_500]]) }))).toEqual({ kind: "sell", id: 1, reason: "stop" });
  });
  it("스톱 지정가 위·손절가 아래(스톱이 처리 중)면 기다린다", () => {
    expect(decide(pos(), mkt({ price: new Map([["000001", 9_590]]) }))).toBeNull();
  });
  it("감시 모드는 손절가 이하에서 판다", () => {
    expect(decide(pos({ stopMode: "watch" }), mkt({ price: new Map([["000001", 9_600]]) }))).toEqual({ kind: "sell", id: 1, reason: "stop" });
    expect(decide(pos({ stopMode: "watch" }), mkt({ price: new Map([["000001", 9_610]]) }))).toBeNull();
  });
});

describe("보유 — 시간 청산·목표", () => {
  it("5거래일째 15:10 이후 판다", () => {
    expect(decide(pos({ holdUntil: "2026-10-08" }), mkt({ nowMin: T.timeExit }))).toEqual({ kind: "sell", id: 1, reason: "time" });
    expect(decide(pos({ holdUntil: "2026-10-08" }), mkt({ nowMin: T.timeExit - 1 }))).toBeNull();
  });
  it("목표가 이상이면 하루 한 번 알린다", () => {
    expect(decide(pos(), mkt({ price: new Map([["000001", 10_800]]) }))).toEqual({ kind: "targetAlert", id: 1, price: 10_800 });
    expect(decide(pos({ targetAlertedDay: "2026-10-08" }), mkt({ price: new Map([["000001", 10_800]]) }))).toBeNull();
  });
});

describe("청산 중", () => {
  it("[팔기] 요청이 있으면 매도를 낸다", () => {
    expect(decide(pos({ status: "closing", sellReason: "target" }), mkt())).toEqual({ kind: "sell", id: 1, reason: "target" });
  });
  it("매도가 다 체결되면 확정", () => {
    expect(decide(pos({ status: "closing", sellOrderNo: "X1" }), mkt({ fills: new Map([["X1", { qty: 10, price: 10_850 }]]) })))
      .toEqual({ kind: "confirmSell", id: 1, price: 10_850 });
  });
});

describe("시간대", () => {
  it("09:00 전에는 아무것도 하지 않는다", () => {
    expect(decide(pos({ stopOrderNo: null }), mkt({ nowMin: 8 * 60 + 55 }))).toBeNull();
  });
  it("15:20 이후에는 새 주문을 내지 않지만 체결 확정은 한다", () => {
    expect(decide(pos({ stopOrderNo: null }), mkt({ nowMin: T.close }))).toBeNull();
    expect(decide(pos(), mkt({ nowMin: T.close, fills: new Map([["S1", { qty: 10, price: 9_590 }]]) }))).toMatchObject({ kind: "stopFilled" });
  });
});

describe("decideBuys", () => {
  const picks = [{ id: 1, symbol: "A", buyHigh: 10_000, qty: 16 }, { id: 2, symbol: "B", buyHigh: 10_000, qty: 16 }];
  it("매수 구간에만, 현금 순서대로", () => {
    expect(decideBuys(picks, mkt({ nowMin: 9 * 60 }), 200_000)).toEqual([
      { pickId: 1, symbol: "A", qty: 16, price: 10_000 },
      { pickId: 2, symbol: "B", qty: 4, price: 10_000 },
    ]);
    expect(decideBuys(picks, mkt({ nowMin: T.buyEnd }), 500_000)).toEqual([]);
    expect(decideBuys(picks, mkt({ nowMin: 8 * 60 + 59 }), 500_000)).toEqual([]);
  });
});
