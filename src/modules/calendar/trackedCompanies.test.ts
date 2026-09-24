import { describe, expect, it } from "vitest";
import { TRACKED_COMPANIES } from "@/modules/calendar/trackedCompanies";

describe("추적 기업 목록", () => {
  it("D6 에서 정한 25개다", () => {
    expect(TRACKED_COMPANIES).toHaveLength(25);
  });

  it("티커가 중복되지 않는다", () => {
    const tickers = TRACKED_COMPANIES.map((c) => c.ticker);
    expect(new Set(tickers).size).toBe(tickers.length);
  });

  it("모든 기업에 연관 섹터가 있다", () => {
    // 섹터가 없으면 중요도 중 경고를 어느 종목에 보낼지 알 수 없습니다.
    expect(TRACKED_COMPANIES.every((c) => c.relatedSectors.length > 0)).toBe(true);
  });

  it("반도체 관련이 가장 두껍다", () => {
    const semi = TRACKED_COMPANIES.filter((c) =>
      c.relatedSectors.some((s) => s.includes("반도체") || s.includes("파운드리")),
    );
    expect(semi.length).toBeGreaterThanOrEqual(10);
  });
});
