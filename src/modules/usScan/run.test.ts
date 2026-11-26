// usScan 순수 함수 — 일봉 변환과 지수 60일선 판정을 확인합니다.
import { describe, expect, it } from "vitest";
import { closeAboveMa, compactBars, toBars } from "@/modules/usScan/run";

const row = { symbol: "AAPL", tradeDay: "2026-11-06", open: 2_701_234, high: 2_755_000, low: 2_690_000, close: 2_745_678, volume: 100, tradeValue: 27_000 };

describe("usScan", () => {
  it("1/10000 달러 정수를 판정용 달러로 바꿉니다", () => {
    expect(toBars([row])[0]).toMatchObject({ code: "AAPL", close: 274.5678, tradeValue: 27_000 });
  });
  it("차트용은 센트까지 반올림합니다", () => {
    expect(compactBars([row])).toEqual([["2026-11-06", 270.12, 275.5, 269, 274.57, 100]]);
  });
  it("종가가 이동평균 위인지, 값이 모자라면 null", () => {
    expect(closeAboveMa([1, 2, 3], 3)).toBe(true);
    expect(closeAboveMa([3, 2, 1], 3)).toBe(false);
    expect(closeAboveMa([1, 2], 3)).toBeNull();
  });
});
