import { describe, expect, it } from "vitest";
import {
  breakEvenReturn,
  buyCost,
  DEFAULT_COST,
  roundTripCostRate,
  sellCost,
  settle,
} from "@/modules/backtest/cost";

describe("거래세", () => {
  it("2026년 코스피·코스닥 모두 0.20% 다", () => {
    expect(DEFAULT_COST.taxRate.KOSPI).toBe(0.002);
    expect(DEFAULT_COST.taxRate.KOSDAQ).toBe(0.002);
  });
});

describe("buyCost", () => {
  it("매수에는 세금이 붙지 않는다", () => {
    // 100만원 × 0.0140527% = 140.527 → 140원 (원 미만 절사)
    expect(buyCost(1_000_000)).toBe(140);
  });
});

describe("sellCost", () => {
  it("매도에는 수수료와 세금이 함께 붙는다", () => {
    // 수수료 140 + 세금 100만 × 0.2% = 2000 → 2140
    expect(sellCost(1_000_000, "KOSPI")).toBe(2140);
    // 세금이 수수료보다 14배 큽니다. 비용의 정체는 거래세입니다.
    expect(sellCost(1_000_000, "KOSPI") - buyCost(1_000_000)).toBe(2000);
  });
});

describe("roundTripCostRate", () => {
  it("왕복 비용은 약 0.228% 다", () => {
    const r = roundTripCostRate("KOSPI");
    expect(r).toBeCloseTo(0.00228, 5);
  });

  it("수수료가 0이면 거래세만 남아 0.20% 다", () => {
    const free = { ...DEFAULT_COST, commissionRate: 0 };
    expect(roundTripCostRate("KOSPI", free)).toBeCloseTo(0.002, 6);
  });
});

describe("breakEvenReturn", () => {
  it("약 0.228% 올라야 본전이다", () => {
    expect(breakEvenReturn("KOSPI")).toBeCloseTo(0.00228, 4);
  });

  it("손익분기만큼 오르면 순손익이 0 근처다", () => {
    const buyPrice = 100_000;
    const be = breakEvenReturn("KOSPI");
    const sellPrice = Math.round(buyPrice * (1 + be));
    const r = settle({ buyPrice, sellPrice, qty: 10, market: "KOSPI" });
    // 원 단위 절사 때문에 정확히 0은 아니고 ±0.01% 안에 듭니다.
    expect(Math.abs(r.netReturn)).toBeLessThan(0.0001);
  });
});

describe("settle", () => {
  it("가격이 그대로면 비용만큼 잃는다", () => {
    const r = settle({ buyPrice: 100_000, sellPrice: 100_000, qty: 10, market: "KOSPI" });
    expect(r.grossReturn).toBe(0);
    expect(r.netReturn).toBeLessThan(0);
    expect(r.netReturn).toBeCloseTo(-0.00228, 4);
  });

  it("비용이 수익을 깎는다", () => {
    // 1% 상승
    const r = settle({ buyPrice: 100_000, sellPrice: 101_000, qty: 10, market: "KOSPI" });
    expect(r.grossReturn).toBeCloseTo(0.01, 6);
    expect(r.netReturn).toBeCloseTo(0.01 - 0.0023, 4);
    expect(r.netPnl).toBeLessThan(r.sellAmount - r.buyAmount);
  });

  it("하락하면 비용이 손실을 키운다", () => {
    const r = settle({ buyPrice: 100_000, sellPrice: 99_000, qty: 10, market: "KOSPI" });
    expect(r.netReturn).toBeLessThan(r.grossReturn);
  });

  it("D3 기준 33만원 한 종목의 왕복 비용은 약 750원이다", () => {
    const r = settle({ buyPrice: 33_000, sellPrice: 33_000, qty: 10, market: "KOSPI" });
    expect(r.buyAmount).toBe(330_000);
    expect(r.cost).toBeGreaterThan(700);
    expect(r.cost).toBeLessThan(800);
  });
});

describe("연간 누적 비용 — 브리프 3.7 의 경고", () => {
  it("연 250회 왕복하면 비용만 누적 43% 를 넘는다", () => {
    const rt = roundTripCostRate("KOSPI");
    // 복리로 깎이는 효과
    const remaining = (1 - rt) ** 250;
    expect(1 - remaining).toBeGreaterThan(0.43);
  });

  it("D4 로 쉬는 날이 있으면 매매 횟수가 줄어 비용도 준다", () => {
    const rt = roundTripCostRate("KOSPI");
    const full = 1 - (1 - rt) ** 250;
    const paused = 1 - (1 - rt) ** 225; // 연 25일 쉼
    expect(paused).toBeLessThan(full);
  });
});
