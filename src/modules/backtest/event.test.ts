// 두 번째 바구니 A(호재 공시 종가매매) 종목 선정 테스트.
import { describe, expect, it } from "vitest";
import type { Bar } from "@/modules/backtest/engine";
import { eventPicks } from "@/modules/backtest/event";
import type { StockMeta } from "@/modules/screener/backtestAdapter";

function bar(code: string, close: number, tradeValue = 2e10): Bar {
  return { code, market: "KOSDAQ", tradeDay: "d2", open: close, high: close, low: close, close, volume: 1000, tradeValue };
}
const prev = (codes: string[]) => new Map(codes.map((c) => [c, { ...bar(c, 10_000), tradeDay: "d1" }]));
const meta = (codes: string[], over: Partial<StockMeta> = {}) =>
  new Map(codes.map((c) => [c, { marketCap: 5_000, excludedByMaster: false, ...over }]));
const GOOD = ["단일판매ㆍ공급계약체결"];

describe("eventPicks", () => {
  it("호재 공시가 있고 기준을 넘으면 고른다", () => {
    const p = eventPicks([bar("A", 10_500)], prev(["A"]), meta(["A"]), new Map([["A", GOOD]]));
    expect(p.map((x) => x.code)).toEqual(["A"]);
  });

  it("공시가 없거나 중립이면 고르지 않는다", () => {
    expect(eventPicks([bar("A", 10_500)], prev(["A"]), meta(["A"]), new Map())).toEqual([]);
    expect(eventPicks([bar("A", 10_500)], prev(["A"]), meta(["A"]), new Map([["A", ["주주총회소집결의"]]]))).toEqual([]);
  });

  it("호재와 악재가 섞이면 악재로 보고 고르지 않는다", () => {
    const t = new Map([["A", ["단일판매ㆍ공급계약체결", "유상증자결정"]]]);
    expect(eventPicks([bar("A", 10_500)], prev(["A"]), meta(["A"]), t)).toEqual([]);
  });

  it("떨어진 종목과 +22% 를 넘는 종목은 뺀다. 보합(0%)과 +22% 는 포함 — D1 과 같은 경계", () => {
    const codes = ["DOWN", "FLAT", "UP22", "UP23"];
    const bars = [bar("DOWN", 9_900), bar("FLAT", 10_000), bar("UP22", 12_200), bar("UP23", 12_300)];
    const t = new Map(codes.map((c) => [c, GOOD]));
    expect(eventPicks(bars, prev(codes), meta(codes), t).map((x) => x.code).sort()).toEqual(["FLAT", "UP22"]);
  });

  it("마스터 제외·시총 미달·거래대금 미달은 뺀다", () => {
    const t = new Map([["A", GOOD]]);
    expect(eventPicks([bar("A", 10_500)], prev(["A"]), meta(["A"], { excludedByMaster: true }), t)).toEqual([]);
    expect(eventPicks([bar("A", 10_500)], prev(["A"]), meta(["A"], { marketCap: 999 }), t)).toEqual([]);
    expect(eventPicks([bar("A", 10_500, 9e9)], prev(["A"]), meta(["A"]), t)).toEqual([]);
  });

  it("전일 일봉이나 메타가 없으면 판정할 수 없어 뺀다", () => {
    const t = new Map([["A", GOOD]]);
    expect(eventPicks([bar("A", 10_500)], new Map(), meta(["A"]), t)).toEqual([]);
    expect(eventPicks([bar("A", 10_500)], prev(["A"]), new Map(), t)).toEqual([]);
  });

  it("거래대금이 큰 순서로 돌려준다", () => {
    const codes = ["S", "L", "M"];
    const bars = [bar("S", 10_500, 1.1e10), bar("L", 10_500, 9e10), bar("M", 10_500, 3e10)];
    const t = new Map(codes.map((c) => [c, GOOD]));
    expect(eventPicks(bars, prev(codes), meta(codes), t).map((x) => x.code)).toEqual(["L", "M", "S"]);
  });
});
