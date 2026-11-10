// swingRulePath — 규칙대로 샀다면의 매수·매도일 추정을 확인합니다.
import { describe, expect, it } from "vitest";
import type { Candle } from "@/app/_components/PriceChart";
import { swingRulePath } from "@/app/_lib/rulePath";

const k = (time: string, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 0 });
const pick = { krxDay: "2026-10-05", endDay: "2026-10-09", buyHigh: 10_000, stop: 9_600, target: 10_800 };

describe("swingRulePath", () => {
  it("시가가 매수가 이하면 시가에 사고, 손절·익절 없이 5거래일째 종가에 정리", () => {
    const cs = [k("2026-10-02", 9_900, 9_950, 9_850, 9_900), k("2026-10-05", 9_950, 10_100, 9_900, 10_050), k("2026-10-06", 10_050, 10_200, 10_000, 10_100),
      k("2026-10-07", 10_100, 10_300, 10_000, 10_200), k("2026-10-08", 10_200, 10_400, 10_100, 10_300), k("2026-10-09", 10_300, 10_500, 10_200, 10_400),
      k("2026-10-12", 10_400, 11_000, 10_300, 10_900)];
    expect(swingRulePath(cs, pick)).toEqual({ bought: true, buyDay: "2026-10-05", buyPrice: 9_950, uncertain: false,
      exit: { day: "2026-10-09", price: 10_400, reason: "time" }, targetDay: null });
  });

  it("시가가 매수가 위면 저가가 닿았을 때만 매수가에 사고 불확실로 표시", () => {
    const cs = [k("2026-10-05", 10_200, 10_300, 9_990, 10_100)];
    expect(swingRulePath(cs, pick)).toMatchObject({ bought: true, buyPrice: 10_000, uncertain: true, exit: null });
  });

  it("저가도 매수가에 닿지 않으면 사지 않음", () => {
    expect(swingRulePath([k("2026-10-05", 10_200, 10_400, 10_100, 10_300)], pick)).toEqual({ bought: false });
  });

  it("다음 날 시가가 손절가 아래로 열리면 시가에 손절. 익절가에 닿은 날은 따로 기록", () => {
    const cs = [k("2026-10-05", 9_950, 10_900, 9_900, 10_500), k("2026-10-06", 9_500, 9_700, 9_400, 9_600)];
    expect(swingRulePath(cs, pick)).toMatchObject({ exit: { day: "2026-10-06", price: 9_500, reason: "stop" }, targetDay: "2026-10-05" });
  });

  it("장중 손절가에 닿으면 손절가에 정리", () => {
    const cs = [k("2026-10-05", 9_950, 10_000, 9_900, 9_950), k("2026-10-06", 9_900, 9_950, 9_550, 9_700)];
    expect(swingRulePath(cs, pick)).toMatchObject({ exit: { day: "2026-10-06", price: 9_600, reason: "stop" } });
  });

  it("추천일 일봉이 없으면 null", () => {
    expect(swingRulePath([k("2026-10-02", 1, 1, 1, 1)], pick)).toBeNull();
  });
});
