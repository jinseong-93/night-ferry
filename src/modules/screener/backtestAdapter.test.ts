import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import { prevDayMap, toScreenInputs, type StockMeta } from "@/modules/screener/backtestAdapter";

function bar(code: string, day: string, close: number, tradeValue: number, volume = 1000): Bar {
  return {
    code, market: "KOSPI", tradeDay: day,
    open: close, high: close, low: close, close, volume, tradeValue,
  };
}

const meta = new Map<string, StockMeta>([
  ["A", { marketCap: 50_000, excludedByMaster: false }],
  ["B", { marketCap: 500, excludedByMaster: false }],
]);

describe("toScreenInputs", () => {
  const today = [bar("A", "d2", 11_000, 3e10, 2000), bar("B", "d2", 5_000, 5e10, 3000)];
  const prev = new Map([["A", bar("A", "d1", 10_000, 1e10, 1000)], ["B", bar("B", "d1", 5_000, 1e10, 1000)]]);

  it("거래대금 순위를 매긴다", () => {
    const rows = toScreenInputs(today, prev, meta);
    expect(rows.find((r) => r.code === "B")!.tradeValueRank).toBe(1);
    expect(rows.find((r) => r.code === "A")!.tradeValueRank).toBe(2);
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
    // 신규 상장이나 장기 거래정지 직후는 상승률을 계산할 수 없습니다.
    const rows = toScreenInputs(today, new Map([["A", bar("A", "d1", 10_000, 1e10)]]), meta);
    expect(rows.map((r) => r.code)).toEqual(["A"]);
  });

  it("백테스트에 없는 항목은 null 로 둔다", () => {
    // 규칙이 "건너뜀"으로 처리해야 합니다. 모르는 것으로 떨어뜨리면 안 됩니다.
    const a = toScreenInputs(today, prev, meta)[0]!;
    expect(a.foreignNet).toBeNull();
    expect(a.institutionNet).toBeNull();
    expect(a.hasVi).toBeNull();
  });

  it("메타가 없는 종목도 처리한다", () => {
    const rows = toScreenInputs([bar("Z", "d2", 1000, 1e10)], new Map([["Z", bar("Z", "d1", 900, 1e10)]]), meta);
    expect(rows[0]!.marketCap).toBeNull();
    expect(rows[0]!.excludedByMaster).toBe(false);
  });
});

describe("prevDayMap", () => {
  const barsByDay = new Map([["d1", [bar("A", "d1", 100, 1e9), bar("B", "d1", 200, 1e9)]]]);

  it("전일 종목을 코드로 찾을 수 있게 만든다", () => {
    const m = prevDayMap(barsByDay, "d1");
    expect(m.get("A")!.close).toBe(100);
  });

  it("전일이 없으면 빈 맵이다", () => {
    expect(prevDayMap(barsByDay, undefined).size).toBe(0);
  });
});

describe("수급 연결", () => {
  const today = [bar("A", "d2", 11_000, 3e10, 2000)];
  const prev = new Map([["A", bar("A", "d1", 10_000, 1e10, 1000)]]);

  it("수급을 주면 채운다", () => {
    const flows = new Map([["A", { foreignAmt: 500, instAmt: -200 }]]);
    const r = toScreenInputs(today, prev, meta, flows)[0]!;
    expect(r.foreignNet).toBe(500);
    expect(r.institutionNet).toBe(-200);
  });

  it("수급을 안 주면 null 이라 규칙이 건너뛴다", () => {
    const r = toScreenInputs(today, prev, meta)[0]!;
    expect(r.foreignNet).toBeNull();
    expect(r.institutionNet).toBeNull();
  });

  it("해당 종목 수급이 없으면 null 이다", () => {
    const flows = new Map([["Z", { foreignAmt: 1, instAmt: 1 }]]);
    const r = toScreenInputs(today, prev, meta, flows)[0]!;
    expect(r.foreignNet).toBeNull();
  });
});
