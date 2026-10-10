// 주간 리포트 계산 테스트. 슬리피지 방향, 규칙 채점 묶음, 멈추는 기준이 맞아야 합니다.
import { describe, expect, it } from "vitest";
import { settle } from "@/modules/backtest/cost";
import { d1Stats, ruleScores, shadowReturn, stopWarnings, swingStats, weeklyMessage, type D1Trade, type ScoredCandidate } from "@/modules/report/weekly";

const t = (o: Partial<D1Trade> = {}): D1Trade => ({
  buyDay: "2026-10-12", symbol: "000001", market: "KOSPI", buyPrice: 10_000, sellPrice: 10_100, close: 10_000, nextOpen: 10_150, ...o,
});

describe("d1Stats", () => {
  it("순수익은 백테스트와 같은 settle() 로 낸다", () => {
    const s = d1Stats([t()]);
    expect(s.avg).toBeCloseTo(settle({ buyPrice: 10_000, sellPrice: 10_100, qty: 1, market: "KOSPI" }).netReturn);
  });
  it("슬리피지는 불리한 쪽이 양수 — 매수는 종가보다 비싸게, 매도는 시가보다 싸게", () => {
    const s = d1Stats([t({ buyPrice: 10_020, close: 10_000, sellPrice: 10_100, nextOpen: 10_150 })]);
    expect(s.buySlip).toBeCloseTo(0.002);
    expect(s.sellSlip).toBeCloseTo(1 - 10_100 / 10_150);
    expect(s.totalSlip).toBeCloseTo(0.002 + (1 - 10_100 / 10_150));
  });
  it("종가로 채운 매수는 성과에는 넣고 매수 슬리피지에서는 뺀다", () => {
    const s = d1Stats([t({ buyPrice: 10_000, close: 10_000, buyEstimated: true }), t({ buyPrice: 10_030, close: 10_000 })]);
    expect(s.count).toBe(2);
    expect(s.estimated).toBe(1);
    expect(s.buySlip).toBeCloseTo(0.003);
  });
  it("매도가를 모르는 거래는 성과에서 빼고 따로 센다", () => {
    const s = d1Stats([t(), t({ sellPrice: null })]);
    expect(s.count).toBe(1);
    expect(s.open).toBe(1);
  });
});

describe("ruleScores", () => {
  const rows: ScoredCandidate[] = [
    { krxDay: "d", passed: true, failed: [], netReturn: 0.01 },
    { krxDay: "d", passed: false, failed: ["과거 이력"], netReturn: -0.02 },
    { krxDay: "d", passed: false, failed: ["과거 이력"], netReturn: -0.01 },
    { krxDay: "d", passed: false, failed: ["양봉 약함", "변동폭"], netReturn: 0.05 }, // 두 개 탈락 — 규칙별 채점 제외
    { krxDay: "d", passed: false, failed: null, netReturn: 0.03 },                     // 기록 전 데이터 — 규칙별 제외
  ];
  it("규칙 하나로만 떨어진 종목만 규칙별로 묶는다", () => {
    const r = ruleScores(rows);
    expect(r.byRule).toEqual([{ rule: "과거 이력", n: 2, avg: -0.015 }]);
    expect(r.passed).toEqual({ n: 1, avg: 0.01 });
    expect(r.all.n).toBe(5);
  });
});

describe("stopWarnings", () => {
  const swingOk = swingStats([], []);
  it("D1 30건 이상 · 슬리피지 20bp 초과면 경고", () => {
    const many = Array.from({ length: 30 }, () => t({ buyPrice: 10_020, sellPrice: 10_130, nextOpen: 10_150 })); // 20bp + 약 20bp
    expect(stopWarnings(d1Stats(many), swingOk)[0]).toContain("슬리피지");
  });
  it("29건이면 아직 판단하지 않는다", () => {
    const few = Array.from({ length: 29 }, () => t({ buyPrice: 10_020, sellPrice: 10_130, nextOpen: 10_150 }));
    expect(stopWarnings(d1Stats(few), swingOk)).toEqual([]);
  });
  it("D1 60건 이상 · 평균 ≤ 0 이면 경고", () => {
    const losing = Array.from({ length: 60 }, () => t({ sellPrice: 9_990, nextOpen: 9_990 }));
    expect(stopWarnings(d1Stats(losing), swingOk).some((w) => w.includes("중단 기준"))).toBe(true);
  });
  it("테마 스윙 40건 · 평균 < 0 이어도 건너뛴 추천이 플러스면 경고하지 않는다", () => {
    const closed = Array.from({ length: 40 }, () => ({ symbol: "A", market: "KOSPI" as const, buyPrice: 10_000, sellPrice: 9_800, soldDay: "d", reason: "stop" }));
    expect(stopWarnings(d1Stats([]), swingStats(closed, [{ symbol: "B", response: "skipped", netReturn: 0.02 }]))).toEqual([]);
    expect(stopWarnings(d1Stats([]), swingStats(closed, [{ symbol: "B", response: "skipped", netReturn: -0.02 }]))[0]).toContain("테마 스윙");
  });
});

describe("weeklyMessage", () => {
  it("데이터가 없어도 깨지지 않고 세 절을 보여 준다", () => {
    const m = weeklyMessage({ weekLabel: "10-12~10-16", d1All: [], d1Week: [], scores: [], scoreSince: "2026-10-12", swingClosed: [], swingWeek: [], shadows: [] });
    expect(m).toContain("[종가매매 D1]");
    expect(m).toContain("[D1 규칙 채점");
    expect(m).toContain("[테마 스윙]");
    expect(m).not.toContain("🚨");
  });
});

describe("shadowReturn", () => {
  const bar = (open: number, low: number, close: number) => ({ open, low, close });
  const five = [bar(9_900, 9_800, 10_000), bar(10_000, 9_900, 10_100), bar(10_100, 10_000, 10_200), bar(10_200, 10_100, 10_300), bar(10_300, 10_200, 10_500)];
  it("시가가 상한보다 낮으면 시가에 사서 5거래일째 종가에 판다", () => {
    expect(shadowReturn(10_000, five, "KOSPI")).toBeCloseTo(settle({ buyPrice: 9_900, sellPrice: 10_500, qty: 1, market: "KOSPI" }).netReturn);
  });
  it("추천일 저가가 상한보다 높으면 못 산 것으로 본다", () => {
    expect(shadowReturn(9_700, five, "KOSPI")).toBeNull();
  });
  it("5거래일이 안 됐으면 아직 모른다", () => {
    expect(shadowReturn(10_000, five.slice(0, 4), "KOSPI")).toBeNull();
  });
});
