// 미국 일봉 응답 해석 테스트. 행 모양은 2026-11-06 probe:us 실제 응답에서 따왔습니다.
import { describe, expect, it } from "vitest";
import { lastCompleteUsDay, parseUsRow, symbolVariants } from "@/modules/backtest/usPrices";

describe("parseUsRow", () => {
  it("가격은 1/10000 달러 정수, 거래량·거래대금은 정수로", () => {
    const r = parseUsRow("AAPL", { xymd: "20200828", clos: "120.9559", open: "122.1238", high: "122.5405", low: "120.7330", tvol: "46907479", tamt: "23515112855" });
    expect(r).toEqual({ symbol: "AAPL", tradeDay: "2020-08-28", open: 1_221_238, high: 1_225_405, low: 1_207_330, close: 1_209_559, volume: 46_907_479, tradeValue: 23_515_112_855 });
  });

  it("날짜가 이상하거나 종가가 0 이하면 버린다", () => {
    expect(parseUsRow("X", { xymd: "", clos: "1" })).toBeNull();
    expect(parseUsRow("X", { xymd: "20200828", clos: "0" })).toBeNull();
  });
});

describe("lastCompleteUsDay — 장이 끝난 마지막 동부 날짜", () => {
  it("동부 17시 이후면 그날", () => {
    // 2026-11-05 17:30 EST = 2026-11-05 22:30 UTC
    expect(lastCompleteUsDay(new Date("2026-11-05T22:30:00Z"))).toBe("2026-11-05");
  });
  it("장중이거나 장 전이면 전날", () => {
    // 2026-11-06 11:00 EST(한국 2026-11-07 01:00) — 06일 행은 장중 값
    expect(lastCompleteUsDay(new Date("2026-11-06T16:00:00Z"))).toBe("2026-11-05");
  });
});

describe("symbolVariants", () => {
  it("클래스 주식은 여러 표기를 시도한다", () => {
    expect(symbolVariants("BRK.B")).toEqual(["BRK.B", "BRK/B", "BRKB"]);
    expect(symbolVariants("AAPL")).toEqual(["AAPL"]);
  });
});
