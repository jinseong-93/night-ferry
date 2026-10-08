// 아깝게 떨어진 후보 고르기. 기본 조건 통과 + 규칙 하나로만 탈락한 종목만, 거래대금 순.
import { describe, expect, it } from "vitest";
import { pickNearMisses } from "@/modules/screener/live";
import type { ScreenResult } from "@/modules/screener/types";

const res = (code: string, failed: string[], tradeValue: number): ScreenResult => ({
  code, passed: failed.length === 0, failed, reasons: failed.map((f) => `${f} 사유`), skipped: [],
  metrics: { changeRate: 0.05, volumeRatio: 2, bodyRate: 0, closePosition: 0.5, volatility: 0.05, tradeValue, marketCap: 5000, pastCount: 0, pastAvg: null },
});

describe("pickNearMisses", () => {
  const results = [
    res("A", ["과거 이력"], 3e10),
    res("B", ["양봉 약함", "변동폭"], 9e10), // 두 개 탈락 → 아님
    res("C", ["종가 상단 아님"], 5e10),
    res("D", [], 8e10),                      // 통과 → 아님
    res("E", ["악재 공시"], 7e10),           // 기본 조건 미통과 → 아님
    res("F", ["변동폭"], 1e10),
    res("G", ["과거 이력"], 2e10),
  ];
  const base = new Set(["A", "B", "C", "D", "F", "G"]);

  it("규칙 하나로만 떨어진 기본 통과 종목을 거래대금 순으로 3개", () => {
    expect(pickNearMisses(results, base, new Map([["C", "씨"]])).map((n) => [n.symbol, n.name, n.rule])).toEqual([
      ["C", "씨", "종가 상단 아님"], ["A", "A", "과거 이력"], ["G", "G", "과거 이력"],
    ]);
  });

  it("사유 문장을 같이 넘긴다", () => {
    expect(pickNearMisses(results, base, new Map(), 1)[0]!.reason).toBe("종가 상단 아님 사유");
  });
});
