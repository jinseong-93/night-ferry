// 검색 결과를 이벤트로 바꾸는 부분. 틀린 날짜를 통과시키지 않는 것이 핵심입니다.
//
// LLM 호출은 테스트하지 않습니다. 돈이 들고 결과가 결정적이지 않습니다.
import { describe, expect, it } from "vitest";
import { toEarningsEvents, type EarningsResult } from "@/modules/calendar/earnings";
import { TRACKED_COMPANIES } from "@/modules/calendar/trackedCompanies";

const TODAY = "2026-09-26";
const r = (p: Partial<EarningsResult>): EarningsResult => ({
  ticker: "NVDA", date: "2026-11-18", timing: "after_close", confirmed: true, source: "", ...p,
});

describe("toEarningsEvents", () => {
  it("확정 날짜를 중요도 2 이벤트로 바꿉니다", () => {
    const e = toEarningsEvents([r({})], TRACKED_COMPANIES, TODAY)[0]!;
    expect(e.name).toBe("엔비디아 실적");
    expect(e.importance).toBe(2); // 전면 쉼(3)이 아닙니다
    expect(e.category).toBe("실적");
    expect(e.relatedSectors).toContain("HBM");
  });

  it("미확정이면 이름에 표시합니다", () => {
    const e = toEarningsEvents([r({ confirmed: false })], TRACKED_COMPANIES, TODAY)[0]!;
    expect(e.name).toContain("예정일 미확정");
  });

  it("날짜를 못 찾은 것은 버립니다 — 지어내지 않습니다", () => {
    expect(toEarningsEvents([r({ date: "" })], TRACKED_COMPANIES, TODAY)).toHaveLength(0);
  });

  it("형식이 틀린 날짜를 버립니다", () => {
    expect(toEarningsEvents([r({ date: "2026년 11월 18일" })], TRACKED_COMPANIES, TODAY)).toHaveLength(0);
    expect(toEarningsEvents([r({ date: "11/18/2026" })], TRACKED_COMPANIES, TODAY)).toHaveLength(0);
  });

  it("과거 날짜를 버립니다", () => {
    expect(toEarningsEvents([r({ date: "2026-08-27" })], TRACKED_COMPANIES, TODAY)).toHaveLength(0);
  });

  it("요청하지 않은 티커를 버립니다", () => {
    expect(toEarningsEvents([r({ ticker: "FAKE" })], TRACKED_COMPANIES, TODAY)).toHaveLength(0);
  });

  it("장 마감 후 발표는 한국 시각 새벽이라 보유 구간에 들어갑니다", () => {
    const e = toEarningsEvents([r({ timing: "after_close" })], TRACKED_COMPANIES, TODAY)[0]!;
    // 11월이면 동부 표준시(UTC-5). 16:30 ET = 21:30 UTC = 다음 날 06:30 KST
    expect(e.at.toISOString()).toBe("2026-11-18T21:30:00.000Z");
  });

  it("모르면 마감 후로 봅니다 — 경고를 한 번 더 띄우는 쪽이 낫습니다", () => {
    const u = toEarningsEvents([r({ timing: "unknown" })], TRACKED_COMPANIES, TODAY)[0]!;
    const a = toEarningsEvents([r({ timing: "after_close" })], TRACKED_COMPANIES, TODAY)[0]!;
    expect(u.at.toISOString()).toBe(a.at.toISOString());
  });

  it("개장 전 발표는 시각이 다릅니다", () => {
    const e = toEarningsEvents([r({ timing: "before_open" })], TRACKED_COMPANIES, TODAY)[0]!;
    expect(e.at.toISOString()).toBe("2026-11-18T12:30:00.000Z");
  });
});
