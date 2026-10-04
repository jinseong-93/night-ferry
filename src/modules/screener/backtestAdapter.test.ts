import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import { prevDayMap, toScreenInputs, type StockMeta } from "@/modules/screener/backtestAdapter";

function bar(code: string, day: string, close: number, tradeValue: number, volume = 1000): Bar {
  return {
    code, market: "KOSPI", tradeDay: day,
    open: close - 100, high: close + 200, low: close - 300, close, volume, tradeValue,
  };
}

const meta = new Map<string, StockMeta>([
  ["A", { marketCap: 50_000, excludedByMaster: false }],
  ["B", { marketCap: 500, excludedByMaster: false }],
]);

describe("toScreenInputs", () => {
  const today = [bar("A", "d2", 11_000, 3e10, 2000), bar("B", "d2", 5_000, 5e10, 3000)];
  const prev = new Map([
    ["A", bar("A", "d1", 10_000, 1e10, 1000)],
    ["B", bar("B", "d1", 5_000, 1e10, 1000)],
  ]);

  it("거래대금 순위를 기록한다", () => {
    const rows = toScreenInputs(today, prev, meta);
    expect(rows.find((r) => r.code === "B")!.tradeValueRank).toBe(1);
    expect(rows.find((r) => r.code === "A")!.tradeValueRank).toBe(2);
  });

  it("OHLC 를 전부 넘긴다", () => {
    // 새 조건들이 시가·저가를 씁니다.
    const a = toScreenInputs(today, prev, meta).find((r) => r.code === "A")!;
    expect(a.open).toBe(10_900);
    expect(a.high).toBe(11_200);
    expect(a.low).toBe(10_700);
    expect(a.close).toBe(11_000);
  });

  it("VI 는 조회한 종목만 값을 갖고, 조회 안 한 종목은 null(모름)이다", () => {
    const rows = toScreenInputs(today, prev, meta, { vi: new Map([["A", true]]) });
    expect(rows.find((r) => r.code === "A")!.hasVi).toBe(true);
    expect(rows.find((r) => r.code === "B")!.hasVi).toBeNull();
    const none = toScreenInputs(today, prev, meta, { vi: new Map([["A", false]]) });
    expect(none.find((r) => r.code === "A")!.hasVi).toBe(false);
    expect(toScreenInputs(today, prev, meta).every((r) => r.hasVi === null)).toBe(true);
  });

  it("전일 종가와 거래량을 붙인다", () => {
    const a = toScreenInputs(today, prev, meta).find((r) => r.code === "A")!;
    expect(a.prevClose).toBe(10_000);
    expect(a.prevVolume).toBe(1000);
  });

  it("종목 메타를 붙인다", () => {
    const a = toScreenInputs(today, prev, meta).find((r) => r.code === "A")!;
    expect(a.marketCap).toBe(50_000);
    expect(a.excludedByMaster).toBe(false);
  });

  it("전일 데이터가 없으면 제외한다", () => {
    const rows = toScreenInputs(today, new Map([["A", bar("A", "d1", 10_000, 1e10)]]), meta);
    expect(rows.map((r) => r.code)).toEqual(["A"]);
  });

  it("VI 는 과거 데이터가 없어 항상 null 이다", () => {
    expect(toScreenInputs(today, prev, meta)[0]!.hasVi).toBeNull();
  });
});

describe("과거 이력 연결", () => {
  const today = [bar("A", "d2", 11_000, 3e10, 2000)];
  const prev = new Map([["A", bar("A", "d1", 10_000, 1e10, 1000)]]);

  it("주면 채운다", () => {
    const past = new Map([["A", [0.01, 0.02]]]);
    expect(toScreenInputs(today, prev, meta, { past })[0]!.pastOutcomes).toEqual([0.01, 0.02]);
  });

  it("안 주면 undefined 라 규칙이 건너뛴다", () => {
    expect(toScreenInputs(today, prev, meta)[0]!.pastOutcomes).toBeUndefined();
  });

  it("해당 종목 이력이 없으면 undefined 다", () => {
    const past = new Map([["Z", [0.01]]]);
    expect(toScreenInputs(today, prev, meta, { past })[0]!.pastOutcomes).toBeUndefined();
  });
});

describe("공시 연결", () => {
  const today = [bar("A", "d2", 11_000, 3e10, 2000)];
  const prev = new Map([["A", bar("A", "d1", 10_000, 1e10, 1000)]]);

  it("주면 채운다", () => {
    const disc = new Map([["A", ["주요사항보고서(유상증자결정)"]]]);
    expect(toScreenInputs(today, prev, meta, { disclosures: disc })[0]!.disclosureTitles)
      .toEqual(["주요사항보고서(유상증자결정)"]);
  });

  it("공시 맵은 줬는데 그 종목이 없으면 빈 배열이다", () => {
    // "모름(undefined)" 과 "공시 없음([])" 은 다릅니다.
    // 그날 공시를 다 받아왔다면 없는 종목은 진짜 공시가 없는 것입니다.
    const disc = new Map([["Z", ["분기보고서"]]]);
    expect(toScreenInputs(today, prev, meta, { disclosures: disc })[0]!.disclosureTitles).toEqual([]);
  });

  it("공시 맵 자체를 안 주면 undefined 라 규칙이 건너뛴다", () => {
    expect(toScreenInputs(today, prev, meta)[0]!.disclosureTitles).toBeUndefined();
  });
});

describe("prevDayMap", () => {
  const barsByDay = new Map([["d1", [bar("A", "d1", 100, 1e9), bar("B", "d1", 200, 1e9)]]]);

  it("전일 종목을 코드로 찾을 수 있게 만든다", () => {
    expect(prevDayMap(barsByDay, "d1").get("A")!.close).toBe(100);
  });

  it("전일이 없으면 빈 맵이다", () => {
    expect(prevDayMap(barsByDay, undefined).size).toBe(0);
  });
});
