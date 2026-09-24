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

describe("매도 슬리피지", () => {
  const base = {
    days: ["2026-01-05", "2026-01-06"],
    barsByDay: new Map([
      ["2026-01-05", [bar("A", "2026-01-05", 100_000, 99_000)]],
      ["2026-01-06", [bar("A", "2026-01-06", 100_000, 101_000)]],
    ]),
    select: topByTradeValue(1),
    initialCapital: 1_000_000,
  };

  it("슬리피지가 없으면 시가 그대로 판다", () => {
    const r = runBacktest(base);
    expect(r.trades[0]!.sellPrice).toBe(101_000);
  });

  it("슬리피지만큼 낮은 가격에 팔린다", () => {
    // 20bp = 0.2%
    const r = runBacktest({ ...base, sellSlippageBps: 20 });
    expect(r.trades[0]!.sellPrice).toBe(100_798); // floor(101000 × 0.998)
  });

  it("슬리피지가 커지면 성과가 나빠진다", () => {
    const none = runBacktest(base);
    const some = runBacktest({ ...base, sellSlippageBps: 20 });
    const lots = runBacktest({ ...base, sellSlippageBps: 50 });
    expect(some.finalCapital).toBeLessThan(none.finalCapital);
    expect(lots.finalCapital).toBeLessThan(some.finalCapital);
  });

  it("슬리피지 30bp 는 왕복 비용의 13% 를 더 얹는 셈이다", () => {
    // 왕복 비용이 0.228% 인데 슬리피지 0.3% 는 그보다 큽니다.
    // 이 전략에서 슬리피지가 비용만큼 중요하다는 뜻입니다.
    const r = runBacktest({ ...base, sellSlippageBps: 30 });
    const noSlip = runBacktest(base);
    const diff = noSlip.avgNetReturn - r.avgNetReturn;
    expect(diff).toBeGreaterThan(0.0025);
  });
});

describe("positionSlots — 자본 배분", () => {
  /** 통과 종목이 1개뿐인 날 */
  const oneCandidate = {
    days: ["d1", "d2"],
    barsByDay: new Map([
      ["d1", [bar("A", "d1", 10_000, 10_000)]],
      ["d2", [bar("A", "d2", 10_000, 11_000)]],
    ]),
    select: topByTradeValue(1),
    initialCapital: 900_000,
  };

  it("자리 수를 안 주면 고른 종목 수로 나눈다 (과거 동작)", () => {
    const r = runBacktest(oneCandidate);
    expect(r.trades[0]!.qty).toBe(90); // 90만 전부
  });

  it("자리 수를 주면 후보가 적어도 그만큼만 넣는다", () => {
    // 3자리인데 1종목만 통과 → 30만원만 투입, 나머지는 현금
    const r = runBacktest({ ...oneCandidate, positionSlots: 3 });
    expect(r.trades[0]!.qty).toBe(30);
  });

  it("후보가 자리보다 많으면 후보 수로 나눈다", () => {
    // 자리가 2인데 3종목을 고르면 3으로 나눠야 다 삽니다.
    const r = runBacktest({
      days: ["d1", "d2"],
      barsByDay: new Map([
        ["d1", [bar("A","d1",10_000,10_000,3e10), bar("B","d1",10_000,10_000,2e10), bar("C","d1",10_000,10_000,1e10)]],
        ["d2", [bar("A","d2",10_000,10_100), bar("B","d2",10_000,10_100), bar("C","d2",10_000,10_100)]],
      ]),
      select: topByTradeValue(3),
      initialCapital: 900_000,
      positionSlots: 2,
    });
    expect(r.tradeCount).toBe(3);
    expect(r.trades.every((t) => t.qty === 30)).toBe(true);
  });

  it("집중 배분이 꼬리 손익을 부풀린다", () => {
    const concentrated = runBacktest(oneCandidate);
    const spread = runBacktest({ ...oneCandidate, positionSlots: 3 });
    expect(Math.abs(concentrated.trades[0]!.netPnl)).toBeGreaterThan(
      Math.abs(spread.trades[0]!.netPnl) * 2,
    );
  });
});
