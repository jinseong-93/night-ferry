import { describe, expect, it } from "vitest";
import { DEFAULT_COST } from "@/modules/backtest/cost";
import { runBacktest, topByTradeValue, type Bar } from "@/modules/backtest/engine";

function bar(code: string, day: string, close: number, open: number, tradeValue = 1e10): Bar {
  return {
    code,
    market: "KOSPI",
    tradeDay: day,
    open,
    high: Math.max(open, close),
    low: Math.min(open, close),
    close,
    volume: 1000,
    tradeValue,
  };
}

/** 이틀치 데이터. 첫날 종가 10만원, 둘째날 시가는 인자로 받습니다. */
function twoDays(nextOpen: number) {
  return {
    days: ["2026-01-05", "2026-01-06"],
    barsByDay: new Map([
      ["2026-01-05", [bar("A", "2026-01-05", 100_000, 99_000)]],
      ["2026-01-06", [bar("A", "2026-01-06", 100_000, nextOpen)]],
    ]),
  };
}

describe("runBacktest", () => {
  it("갭상승하면 자본이 는다", () => {
    const r = runBacktest({
      ...twoDays(102_000),
      select: topByTradeValue(1),
      initialCapital: 1_000_000,
    });
    expect(r.tradeCount).toBe(1);
    expect(r.finalCapital).toBeGreaterThan(1_000_000);
    expect(r.trades[0]!.qty).toBe(10); // 100만 / 10만 = 10주
  });

  it("시가가 종가와 같으면 비용만큼 잃는다", () => {
    const r = runBacktest({
      ...twoDays(100_000),
      select: topByTradeValue(1),
      initialCapital: 1_000_000,
    });
    expect(r.avgGrossReturn).toBe(0);
    expect(r.avgNetReturn).toBeLessThan(0);
    expect(r.finalCapital).toBeLessThan(1_000_000);
    expect(r.totalCost).toBeGreaterThan(0);
  });

  it("1주도 못 사면 거래하지 않는다", () => {
    const r = runBacktest({
      days: ["2026-01-05", "2026-01-06"],
      barsByDay: new Map([
        ["2026-01-05", [bar("A", "2026-01-05", 500_000, 499_000)]],
        ["2026-01-06", [bar("A", "2026-01-06", 500_000, 510_000)]],
      ]),
      select: topByTradeValue(1),
      initialCapital: 300_000, // 50만원짜리를 살 수 없음
    });
    expect(r.tradeCount).toBe(0);
    expect(r.finalCapital).toBe(300_000);
  });

  it("다음 날 거래가 없으면 건너뛴다", () => {
    const r = runBacktest({
      days: ["2026-01-05", "2026-01-06"],
      barsByDay: new Map([
        ["2026-01-05", [bar("A", "2026-01-05", 10_000, 9_900)]],
        ["2026-01-06", []], // 거래정지 등
      ]),
      select: topByTradeValue(1),
      initialCapital: 1_000_000,
    });
    expect(r.tradeCount).toBe(0);
  });

  it("마지막 날에는 매수하지 않는다", () => {
    // 팔 날이 없기 때문입니다.
    const r = runBacktest({
      days: ["2026-01-05"],
      barsByDay: new Map([["2026-01-05", [bar("A", "2026-01-05", 10_000, 9_900)]]]),
      select: topByTradeValue(1),
      initialCapital: 1_000_000,
    });
    expect(r.tradeCount).toBe(0);
    expect(r.daily).toHaveLength(0);
  });

  it("자본을 종목 수로 나눠 배분한다", () => {
    const r = runBacktest({
      days: ["2026-01-05", "2026-01-06"],
      barsByDay: new Map([
        ["2026-01-05", [
          bar("A", "2026-01-05", 10_000, 9_900, 3e10),
          bar("B", "2026-01-05", 20_000, 19_900, 2e10),
        ]],
        ["2026-01-06", [
          bar("A", "2026-01-06", 10_000, 10_100),
          bar("B", "2026-01-06", 20_000, 20_200),
        ]],
      ]),
      select: topByTradeValue(2),
      initialCapital: 1_000_000,
    });
    expect(r.tradeCount).toBe(2);
    // 50만원씩 → A 50주, B 25주
    expect(r.trades.find((t) => t.code === "A")!.qty).toBe(50);
    expect(r.trades.find((t) => t.code === "B")!.qty).toBe(25);
  });

  it("최대 낙폭을 잰다", () => {
    const days = ["d1", "d2", "d3"];
    const mk = (day: string, close: number, open: number) =>
      [bar("A", day, close, open)] as Bar[];
    const r = runBacktest({
      days,
      barsByDay: new Map([
        ["d1", mk("d1", 10_000, 10_000)],
        ["d2", mk("d2", 10_000, 8_000)], // -20% 갭하락
        ["d3", mk("d3", 10_000, 10_000)],
      ]),
      select: topByTradeValue(1),
      initialCapital: 1_000_000,
    });
    expect(r.maxDrawdown).toBeGreaterThan(0.15);
  });
});

describe("topByTradeValue", () => {
  const bars = [
    bar("A", "d1", 10_000, 10_000, 1e10),
    bar("B", "d1", 20_000, 20_000, 5e10),
    bar("C", "d1", 30_000, 30_000, 3e10),
  ];

  it("거래대금 순으로 고른다", () => {
    expect(topByTradeValue(2)(bars, "d1").map((p) => p.code)).toEqual(["B", "C"]);
  });

  it("거래대금 하한을 적용한다", () => {
    const picks = topByTradeValue(5, { minTradeValue: 2e10 })(bars, "d1");
    expect(picks.map((p) => p.code)).toEqual(["B", "C"]);
  });

  it("주가 상한을 적용한다 — D1 의 10만원 이하 조건", () => {
    const picks = topByTradeValue(5, { maxPrice: 25_000 })(bars, "d1");
    expect(picks.map((p) => p.code)).toEqual(["B", "A"]);
  });
});

describe("비용의 무게", () => {
  it("수수료가 없으면 결과가 나아진다", () => {
    const input = {
      ...twoDays(100_500),
      select: topByTradeValue(1),
      initialCapital: 1_000_000,
    };
    const withFee = runBacktest(input);
    const noFee = runBacktest({ ...input, cost: { ...DEFAULT_COST, commissionRate: 0 } });
    expect(noFee.finalCapital).toBeGreaterThan(withFee.finalCapital);
  });
});
