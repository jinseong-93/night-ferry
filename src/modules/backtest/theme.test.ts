// 두 번째 바구니 B(업종 동반 상승) 선정 테스트.
import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import type { Sectors } from "@/modules/backtest/store";
import { chooseSectorLevel, hotSectors, themePicks } from "@/modules/backtest/theme";
import type { StockMeta } from "@/modules/screener/backtestAdapter";

const bar = (code: string, close: number, tradeValue = 2e10): Bar =>
  ({ code, market: "KOSPI", tradeDay: "d2", open: close, high: close, low: close, close, volume: 1, tradeValue });
const prevOf = (codes: string[]) => new Map(codes.map((c) => [c, { ...bar(c, 10_000), tradeDay: "d1" }]));
const metaOf = (codes: string[]) =>
  new Map<string, StockMeta>(codes.map((c) => [c, { marketCap: 5_000, excludedByMaster: false }]));
const sectorsOf = (m: Record<string, string>) =>
  new Map<string, Sectors>(Object.entries(m).map(([c, g]) => [c, { l: "L", m: g, s: null }]));

describe("chooseSectorLevel", () => {
  it("조건을 만족하는 가장 잘게 나눈 단계를 고른다", () => {
    // 300종목. 소분류 150개 × 2종목(중앙값 미달), 중분류 20개 × 15종목(통과), 대분류 3개(업종 수 미달).
    const sectorOf = new Map<string, Sectors>();
    for (let i = 0; i < 300; i++) {
      sectorOf.set(`C${i}`, { l: `L${i % 3}`, m: `M${i % 20}`, s: `S${i % 150}` });
    }
    const { level, stats } = chooseSectorLevel(sectorOf, sectorOf.keys());
    // 소분류는 150개 × 2종목이라 중앙값 미달, 중분류는 20개 × 15종목이라 통과
    expect(stats.find((s) => s.level === "s")!.medianSize).toBe(2);
    expect(level).toBe("m");
  });

  it("아무 단계도 조건을 못 채우면 대분류", () => {
    const sectorOf = new Map<string, Sectors>([["A", { l: "L1", m: "M1", s: "S1" }]]);
    expect(chooseSectorLevel(sectorOf, ["A"]).level).toBe("l");
  });
});

describe("hotSectors", () => {
  const codes = ["A", "B", "C", "D", "E"];
  it("+3% 이상이 3개 이상이고 20% 이상이면 동반 상승", () => {
    const bars = [bar("A", 10_300), bar("B", 10_400), bar("C", 10_500), bar("D", 10_000), bar("E", 9_900)];
    const hot = hotSectors(bars, prevOf(codes), sectorsOf({ A: "X", B: "X", C: "X", D: "X", E: "X" }), "m");
    expect([...hot]).toEqual(["X"]);
  });

  it("오른 종목이 2개뿐이면 아니다", () => {
    const bars = [bar("A", 10_300), bar("B", 10_400), bar("C", 10_100)];
    expect(hotSectors(bars, prevOf(codes), sectorsOf({ A: "X", B: "X", C: "X" }), "m").size).toBe(0);
  });

  it("3개가 올라도 업종 안에서 20% 미만이면 아니다", () => {
    const many = Array.from({ length: 20 }, (_, i) => `Z${i}`);
    const bars = [bar("A", 10_300), bar("B", 10_300), bar("C", 10_300), ...many.map((c) => bar(c, 10_000))];
    const map: Record<string, string> = { A: "X", B: "X", C: "X" };
    for (const c of many) map[c] = "X";
    expect(hotSectors(bars, prevOf(["A", "B", "C", ...many]), sectorsOf(map), "m").size).toBe(0);
  });

  it("거래대금 10억 미만 종목은 셈에서 뺀다", () => {
    const bars = [bar("A", 10_300), bar("B", 10_300), bar("C", 10_300, 5e8)];
    expect(hotSectors(bars, prevOf(["A", "B", "C"]), sectorsOf({ A: "X", B: "X", C: "X" }), "m").size).toBe(0);
  });
});

describe("themePicks", () => {
  // X 업종: A·B·C 가 +3% 이상(동반 상승), L 은 +1%(후발), D 는 +5%. Y 업종의 Q 는 +5% 지만 혼자.
  const codes = ["A", "B", "C", "D", "L", "Q"];
  const bars = [
    bar("A", 10_300, 3e10), bar("B", 10_400, 5e10), bar("C", 10_500, 1e10),
    bar("D", 10_500, 9e10), bar("L", 10_100, 4e10), bar("Q", 10_500, 8e10),
  ];
  const sec = sectorsOf({ A: "X", B: "X", C: "X", D: "X", L: "X", Q: "Y" });

  it("주도주는 동반 상승 업종에서 +2% 이상 오른 종목만, 거래대금 순", () => {
    expect(themePicks(bars, prevOf(codes), metaOf(codes), sec, "m", "leader").map((p) => p.code)).toEqual(["D", "B", "A", "C"]);
  });

  it("후발주는 동반 상승 업종에서 0 ~ +2% 미만인 종목", () => {
    expect(themePicks(bars, prevOf(codes), metaOf(codes), sec, "m", "laggard").map((p) => p.code)).toEqual(["L"]);
  });

  it("혼자 오른 업종(Y)의 종목은 고르지 않는다", () => {
    expect(themePicks(bars, prevOf(codes), metaOf(codes), sec, "m", "leader").map((p) => p.code)).not.toContain("Q");
  });

  it("매수 후보는 거래대금 100억 이상이어야 한다 (셈에는 들어가도)", () => {
    const b2 = bars.map((b) => (b.code === "C" ? { ...b, tradeValue: 5e9 } : b));
    expect(themePicks(b2, prevOf(codes), metaOf(codes), sec, "m", "leader").map((p) => p.code)).not.toContain("C");
  });
});
