// 단기 역추세(RSI(2)) 시뮬레이션 테스트. 손으로 셀 수 있게 짧은 선(장기 10일·청산 3일)으로 봅니다.
import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import { randomRsiTrades, rsi, simulateRsiReversion, type RsiParams } from "@/modules/backtest/rsiReversion";

const P: RsiParams = {
  rsiLen: 2, entryBelow: 50, trendLen: 10, entry: "close", exit: "sma", exitLen: 3, exitRsi: 70,
  maxHold: 5, stopPct: null, minAvgTradeValue: 0,
};

function series(closes: number[], opens: Record<number, number> = {}): Bar[] {
  return closes.map((close, i) => ({
    code: "AAA", market: "KOSPI", tradeDay: `d${String(i).padStart(2, "0")}`,
    open: opens[i] ?? (i > 0 ? closes[i - 1]! : close), high: close, low: close, close, volume: 1, tradeValue: 1,
  }));
}

// 0~19 하루 1씩 오름(10→29), 20일 30, 21·22일 조금 빠짐(29.5, 29) → 22일 RSI(2) 40 으로 신호
const RISE = Array.from({ length: 20 }, (_, i) => 10 + i);
const BASE = [...RISE, 30, 29.5, 29];

describe("rsi", () => {
  it("와일더 방식", () => {
    const r = rsi([1, 2, 3, 2], 2);
    expect(r[1]).toBeNaN();
    expect(r[2]).toBe(100);
    expect(r[3]).toBe(50);
  });
});

describe("simulateRsiReversion", () => {
  it("장기선 위에서 RSI 가 낮아진 날 종가에 사고, 3일선 위로 올라온 날 종가에 판다", () => {
    const t = simulateRsiReversion(series([...BASE, 30]), P);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ signalDay: "d22", buyDay: "d22", buyPrice: 29, sellDay: "d23", sellPrice: 30, reason: "take", holdDays: 1 });
  });

  it("다음 날 시가 매수면 그날 종가부터 본다", () => {
    const t = simulateRsiReversion(series([...BASE, 30], { 23: 29.2 }), { ...P, entry: "nextOpen" });
    expect(t[0]).toMatchObject({ buyDay: "d23", buyPrice: 29.2, sellDay: "d23", reason: "take" });
  });

  it("손절을 주면 −N% 종가 다음 날 시가에 판다", () => {
    const t = simulateRsiReversion(series([...BASE, 27, 26.5], { 24: 26.8 }), { ...P, stopPct: 0.05 });
    expect(t[0]).toMatchObject({ reason: "stop", sellDay: "d24", sellPrice: 26.8 });
  });

  it("반등이 없으면 기한 날 종가에 정리", () => {
    const t = simulateRsiReversion(series([...BASE, 28.9, 28.8, 28.7]), { ...P, maxHold: 2 });
    expect(t[0]).toMatchObject({ reason: "time", sellDay: "d24", sellPrice: 28.8, holdDays: 2 });
  });

  it("장기선 아래면 RSI 가 낮아도 사지 않는다", () => {
    const down = [...Array.from({ length: 20 }, (_, i) => 40 - i), 20, 19, 18, 19];
    expect(simulateRsiReversion(series(down), P)).toEqual([]);
  });
});

describe("randomRsiTrades", () => {
  it("장기선 위인 날 중에서 고른 횟수만큼 같은 청산 규칙으로 거래를 만든다", () => {
    const t = randomRsiTrades(series([...BASE, 30]), 3, P, () => 0);
    expect(t).toHaveLength(3);
    expect(t[0]!.signalDay).toBe("d20");
  });
});
