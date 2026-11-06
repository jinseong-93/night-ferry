// 포트폴리오 시뮬레이션 테스트. 비용 0 으로 두고 손으로 셀 수 있는 숫자만 씁니다.
import { describe, expect, it } from "vitest";
import { curveStats, simulatePortfolio, type Candidate, type PfParams } from "@/modules/backtest/portfolio";

const cand = (code: string, buyDay: string, buyPrice: number, sellDay: string, sellPrice: number, score = 1): Candidate => ({
  code, market: "KOSPI", signalDay: buyDay, buyDay, buyPrice, sellDay, sellPrice, reason: "take", holdDays: 1, score,
});
const free: PfParams = { capital: 1000, slots: 2, buyCost: () => 0, sellCost: () => 0 };
const DAYS = ["d1", "d2", "d3"];
const flat = () => undefined; // 종가를 모르면 마지막 가격(매수가)으로 평가

describe("simulatePortfolio", () => {
  it("자리당 평가액 ÷ 자리 수만큼 정수 주로 사고, 매도일에 판다", () => {
    const r = simulatePortfolio(DAYS, [cand("A", "d1", 100, "d2", 110)], flat, free);
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]).toMatchObject({ code: "A", qty: 5, netPnl: 50 });
    expect(r.equity.map((e) => e.value)).toEqual([1000, 1050, 1050]);
  });

  it("자리가 차면 점수 낮은 순으로만 사고 나머지는 건너뛴다", () => {
    const cs = [cand("A", "d1", 100, "d3", 100, 30), cand("B", "d1", 100, "d3", 100, 10), cand("C", "d1", 100, "d3", 100, 20)];
    const r = simulatePortfolio(DAYS, cs, flat, free);
    expect(r.trades.map((t) => t.code).sort()).toEqual(["B", "C"]);
    expect(r.skipped).toBe(1);
  });

  it("이미 들고 있는 종목은 또 사지 않는다", () => {
    const cs = [cand("A", "d1", 100, "d3", 100), cand("A", "d2", 100, "d3", 100)];
    const r = simulatePortfolio(DAYS, cs, flat, free);
    expect(r.trades).toHaveLength(1);
    expect(r.skipped).toBe(1);
  });

  it("판 날 같은 날 매수 후보는 판 돈으로 산다", () => {
    const cs = [cand("A", "d1", 100, "d2", 100), cand("B", "d1", 100, "d2", 100), cand("C", "d2", 100, "d3", 100)];
    const r = simulatePortfolio(DAYS, cs, flat, free);
    expect(r.trades.map((t) => t.code)).toEqual(["A", "B", "C"]);
  });

  it("다음 날 시가에 사서 그날 판 거래도 처리한다", () => {
    const r = simulatePortfolio(DAYS, [{ ...cand("A", "d2", 100, "d2", 120), buyAtOpen: true }], flat, free);
    expect(r.trades[0]).toMatchObject({ qty: 5, netPnl: 100 });
    expect(r.equity[1]!.held).toBe(0);
  });

  it("비용을 넣어도 현금을 넘겨 사지 않는다", () => {
    const p: PfParams = { ...free, slots: 1, buyCost: (a) => a * 0.1 };
    const r = simulatePortfolio(DAYS, [cand("A", "d1", 100, "d2", 100)], flat, p);
    // 1000 원으로 100원짜리 + 10% 비용 → 9주(990)
    expect(r.trades[0]!.qty).toBe(9);
  });

  it("보유 중에는 종가로 평가한다", () => {
    const close = (code: string, day: string) => (code === "A" && day === "d2" ? 80 : undefined);
    const r = simulatePortfolio(DAYS, [cand("A", "d1", 100, "d3", 100)], close, free);
    expect(r.equity[1]!.value).toBe(900); // 500 현금 + 5주 × 80
  });
});

describe("simulatePortfolio — 하루 안의 시간 순서", () => {
  it("그날 종가에 판 돈과 자리로 같은 날 시가에 사지 않는다", () => {
    // 자리 1개. A 는 d2 종가에 팔리고, B 는 d2 시가 매수 후보 → 시가에는 아직 A 를 들고 있어 못 산다
    const p: PfParams = { ...free, slots: 1 };
    const cs = [cand("A", "d1", 100, "d2", 100), { ...cand("B", "d2", 100, "d3", 100), buyAtOpen: true }];
    const r = simulatePortfolio(DAYS, cs, flat, p);
    expect(r.trades.map((t) => t.code)).toEqual(["A"]);
    expect(r.skipped).toBe(1);
  });

  it("시가 손절로 빈 자리는 같은 날 시가 매수에 쓴다", () => {
    const p: PfParams = { ...free, slots: 1 };
    const cs = [{ ...cand("A", "d1", 100, "d2", 90), reason: "stop" as const }, { ...cand("B", "d2", 100, "d3", 100), buyAtOpen: true }];
    const r = simulatePortfolio(DAYS, cs, flat, p);
    expect(r.trades.map((t) => t.code)).toEqual(["A", "B"]);
  });

  it("종가 매수 후보는 그날 종가에 판 자리를 쓴다", () => {
    const p: PfParams = { ...free, slots: 1 };
    const cs = [cand("A", "d1", 100, "d2", 100), cand("B", "d2", 100, "d3", 100)];
    expect(simulatePortfolio(DAYS, cs, flat, p).trades.map((t) => t.code)).toEqual(["A", "B"]);
  });
});

describe("curveStats", () => {
  it("최대 낙폭과 최종값", () => {
    const s = curveStats([{ day: "2020-01-01", value: 100 }, { day: "2020-06-01", value: 50 }, { day: "2021-01-01", value: 120 }], 100);
    expect(s.mdd).toBeCloseTo(0.5);
    expect(s.final).toBe(120);
    expect(s.cagr).toBeCloseTo(0.2, 1);
  });
});
