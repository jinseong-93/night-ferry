// 이평선 눌림목 "지금 상태" 스캔 테스트. 짧은 선(3·5일)으로 손으로 셀 수 있게 봅니다.
import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import { scanMaHold, type ScanParams } from "@/modules/backtest/maScan";

const P: ScanParams = {
  short: 3, long: 5, trendLookback: 2, dipLookback: 3,
  maxDayMove: 0.03, maxFiveDayMove: 0.15, maxAboveShort: 0.05, minAvgTradeValue: 0,
};
const series = (closes: number[]): Bar[] =>
  closes.map((close, i) => ({ code: "AAA", market: "KOSPI", tradeDay: `d${String(i).padStart(2, "0")}`, open: close, high: close, low: close, close, volume: 1, tradeValue: 1 }));

// 0~8 오름(10→18), 9 눌림(16, 3일선 아래), 10 회복(17.6), 11 잠잠(17.8)
const BASE = [10, 11, 12, 13, 14, 15, 16, 17, 18, 16, 17.6, 17.8];

describe("scanMaHold", () => {
  it("눌렸다가 두 선 위로 돌아와 잠잠하면 고른다", () => {
    const h = scanMaHold(series(BASE), P);
    expect(h).not.toBeNull();
    expect(h).toMatchObject({ day: "d11", close: 17.8, daysSinceRecover: 2 });
    expect(h!.deepestDip).toBeLessThan(0);
    expect(h!.dayMove).toBeCloseTo(0.0114, 3);
  });

  it("오늘 크게 움직이면 뺀다", () => {
    expect(scanMaHold(series([...BASE.slice(0, 11), 18.6]), P)).toBeNull(); // +5.7%
  });

  it("단기선에서 멀리 떠났으면 뺀다", () => {
    expect(scanMaHold(series(BASE), { ...P, maxAboveShort: 0.01 })).toBeNull();
  });

  it("최근에 눌린 적이 없으면 뺀다", () => {
    expect(scanMaHold(series([10, 11, 12, 13, 14, 15, 16, 17, 18, 18.2, 18.4, 18.5]), P)).toBeNull();
  });

  it("지금 선 아래면 뺀다", () => {
    // 16.7: 3일선 (16+17.6+16.7)/3 = 16.77 아래
    expect(scanMaHold(series([...BASE.slice(0, 11), 16.7]), { ...P, maxDayMove: 0.06 })).toBeNull();
  });

  it("장기선이 내려가는 중이면 뺀다", () => {
    expect(scanMaHold(series([30, 29, 28, 27, 26, 25, 24, 23, 22, 20, 22.5, 22.6]), P)).toBeNull();
  });

  it("데이터가 모자라면 뺀다", () => {
    expect(scanMaHold(series([10, 11, 12]), P)).toBeNull();
  });
});
