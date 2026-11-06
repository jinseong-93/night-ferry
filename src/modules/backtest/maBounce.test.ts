// 이평선 눌림목 매매 시뮬레이션 테스트. 짧은 이평선(3·5일)으로 손으로 셀 수 있게 만듭니다.
import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import { randomMaTrades, simulateMaBounce, type MaParams } from "@/modules/backtest/maBounce";

const P: MaParams = {
  short: 3, long: 5, trendLookback: 2, dipLookback: 3, dipLine: "short", volMult: 1,
  minAvgTradeValue: 0, stopPct: 0.04, stopMode: "and", take: { kind: "day", pct: 0.08 }, maxHold: 10,
};

/** 종가 배열로 일봉을 만듭니다. 시가는 따로 주지 않으면 전날 종가, 신호일(10번)만 거래량 3배. */
function series(closes: number[], opens: Record<number, number> = {}): Bar[] {
  return closes.map((close, i) => ({
    code: "000001", market: "KOSPI", tradeDay: `d${String(i).padStart(2, "0")}`,
    open: opens[i] ?? (i > 0 ? closes[i - 1]! : close), high: close, low: close, close,
    volume: i === 10 ? 300 : 100, tradeValue: 1,
  }));
}

// 0~8 오름(10→18), 9 눌림(15, 3·5일선 아래), 10 회복(19, 두 선 위 + 거래량 3배) → 11일 시가 매수
const BASE = [10, 11, 12, 13, 14, 15, 16, 17, 18, 15, 19];

describe("simulateMaBounce", () => {
  it("눌렸다가 두 선 위로 회복한 다음 날 시가에 사고, 하루 +8% 난 날 종가에 판다", () => {
    const t = simulateMaBounce(series([...BASE, 19.5, 21.5], { 11: 19 }), P);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ signalDay: "d10", buyDay: "d11", buyPrice: 19, sellDay: "d12", sellPrice: 21.5, reason: "take", holdDays: 2 });
  });

  it("and: 단기선 아래이면서 −4% 이하인 날 다음 날 시가에 손절", () => {
    const t = simulateMaBounce(series([...BASE, 19.5, 18, 17.6], { 11: 19, 13: 17.5 }), P);
    expect(t[0]).toMatchObject({ reason: "stop", sellDay: "d13", sellPrice: 17.5, holdDays: 3 });
  });

  it("and 는 선만 깨고 −4% 가 안 되면 버티고, or 는 바로 손절", () => {
    const closes = [...BASE, 19.5, 18.6, 18.7, 18.8];
    const and = simulateMaBounce(series(closes, { 11: 19 }), { ...P, maxHold: 4 });
    const or = simulateMaBounce(series(closes, { 11: 19 }), { ...P, stopMode: "or", maxHold: 4 });
    expect(and[0]!.reason).toBe("time");
    expect(or[0]).toMatchObject({ reason: "stop", sellDay: "d13" });
  });

  it("익절도 손절도 없으면 보유 기한 날 종가에 정리", () => {
    const t = simulateMaBounce(series([...BASE, 19.5, 19.6, 19.7], { 11: 19 }), { ...P, maxHold: 2 });
    expect(t[0]).toMatchObject({ reason: "time", sellDay: "d12", sellPrice: 19.6, holdDays: 2 });
  });

  it("이격도 익절 — 종가가 단기선보다 pct 이상 위면 판다", () => {
    // 12일 종가 23: 3일선 (19+19.5+23)/3 = 20.5, 이격 12.2%
    const t = simulateMaBounce(series([...BASE, 19.5, 23], { 11: 19 }), { ...P, take: { kind: "gap", pct: 0.1 } });
    expect(t[0]).toMatchObject({ reason: "take", sellPrice: 23 });
  });

  it("눌림 없이 계속 오르기만 하면 신호가 없다", () => {
    expect(simulateMaBounce(series([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]), P)).toEqual([]);
  });

  it("거래량이 기준에 못 미치면 사지 않는다", () => {
    expect(simulateMaBounce(series([...BASE, 19.5, 21.5]), { ...P, volMult: 5 })).toEqual([]);
  });

  it("장기선이 내려가는 중이면 사지 않는다", () => {
    const down = [30, 29, 28, 27, 26, 25, 24, 23, 22, 18, 26, 26.5];
    expect(simulateMaBounce(series(down), P)).toEqual([]);
  });

  it("데이터가 끝날 때까지 들고 있으면 end 로 표시", () => {
    const t = simulateMaBounce(series([...BASE, 19.5, 19.6], { 11: 19 }), P);
    expect(t[0]).toMatchObject({ reason: "end", sellDay: "d12" });
  });

  it("pct 는 선과 상관없이 −4% 이하 종가면 손절", () => {
    // 12일 종가 18.2: 3일선 (19+19.5+18.2)/3 = 18.9 아래지만, and 와 달리 선을 보지 않음. 18.2 <= 18.24
    const t = simulateMaBounce(series([...BASE, 19.5, 18.2, 18], { 11: 19, 13: 17.9 }), { ...P, stopMode: "pct" });
    expect(t[0]).toMatchObject({ reason: "stop", sellDay: "d13", sellPrice: 17.9 });
  });

  it("시장 필터가 false 인 날의 신호는 사지 않는다", () => {
    const bars = series([...BASE, 19.5, 21.5], { 11: 19 });
    expect(simulateMaBounce(bars, { ...P, marketOk: (d) => d !== "d10" })).toEqual([]);
    expect(simulateMaBounce(bars, { ...P, marketOk: () => true })).toHaveLength(1);
  });

  it("기준선은 신호와 상관없이 거래대금을 넘는 날 중에서 고른 횟수만큼 만든다", () => {
    const bars = series([...BASE, 19.5, 21.5], { 11: 19 });
    expect(randomMaTrades(bars, 2, P, () => 0)).toHaveLength(2);
    expect(randomMaTrades(bars, 2, { ...P, marketOk: () => false }, () => 0)).toEqual([]);
  });
});
