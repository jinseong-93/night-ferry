// OBV 신호 계산 테스트.
import { describe, expect, it } from "vitest";
import { OBV_HIGH, OBV_KNOWN, OBV_UP, obvSignals } from "@/modules/backtest/obv";

const pts = (closes: number[], vol = 100) => closes.map((close) => ({ close, volume: vol }));

describe("obvSignals", () => {
  it("과거가 lookback 만큼 없으면 0(모름)", () => {
    const s = obvSignals(pts([10, 11, 12]), 3);
    expect([...s]).toEqual([0, 0, 0]);
  });

  it("계속 오르면 UP 과 HIGH 가 모두 켜진다", () => {
    const s = obvSignals(pts([10, 11, 12, 13, 14]), 3);
    expect(s[3]).toBe(OBV_KNOWN | OBV_UP | OBV_HIGH);
    expect(s[4]).toBe(OBV_KNOWN | OBV_UP | OBV_HIGH);
  });

  it("계속 내리면 둘 다 꺼진다", () => {
    const s = obvSignals(pts([14, 13, 12, 11, 10]), 3);
    expect(s[4]).toBe(OBV_KNOWN);
  });

  it("UP 이지만 HIGH 는 아닌 경우 — 올랐다가 일부 되돌림", () => {
    // OBV: 0, 100, 200, 300, 200 → 3일 전(100)보다 높지만 직전 최고(300)보다 낮음
    const s = obvSignals(pts([10, 11, 12, 13, 12]), 3);
    expect(s[4]).toBe(OBV_KNOWN | OBV_UP);
  });

  it("종가가 같은 날은 OBV 가 변하지 않는다", () => {
    // OBV: 0, 0, 0, 0 → 3일 전과 같으므로 UP 아님, 직전 최고와 같으므로 HIGH
    const s = obvSignals(pts([10, 10, 10, 10]), 3);
    expect(s[3]).toBe(OBV_KNOWN | OBV_HIGH);
  });

  it("거래량 크기를 반영한다 — 큰 거래량 하락 한 번이 작은 상승 여럿을 이긴다", () => {
    const p = [
      { close: 10, volume: 100 }, { close: 11, volume: 100 }, { close: 12, volume: 100 },
      { close: 11, volume: 1000 }, { close: 12, volume: 100 },
    ];
    // OBV: 0, 100, 200, -800, -700 → 3일 전(100)보다 낮음
    expect(obvSignals(p, 3)[4]).toBe(OBV_KNOWN);
  });
});
