import { describe, expect, it } from "vitest";
import { SEED_2026, seedEvents } from "@/modules/calendar/seed2026";
import { instantToKst } from "@/modules/calendar/timezone";

describe("2026년 시드 일정", () => {
  const events = seedEvents();

  it("중요도 상 이벤트가 10건이다", () => {
    expect(events).toHaveLength(10);
    expect(events.every((e) => e.importance === 3)).toBe(true);
  });

  it("모든 이벤트에 출처 링크가 있다", () => {
    expect(events.every((e) => e.sourceUrl?.startsWith("https://"))).toBe(true);
  });

  it("서머타임 종료 전후로 한국 시각이 달라진다", () => {
    // 10-14 CPI 는 서머타임 중 → 한국 21:30
    const oct = events.find((e) => e.name === "미국 CPI (9월분)");
    expect(instantToKst(oct!.at)).toEqual({ date: "2026-10-14", hour: 21, minute: 30 });

    // 11-10 CPI 는 서머타임 종료 후 → 한국 22:30
    const nov = events.find((e) => e.name === "미국 CPI (10월분)");
    expect(instantToKst(nov!.at)).toEqual({ date: "2026-11-10", hour: 22, minute: 30 });
  });

  it("FOMC 는 한국 기준 다음 날 새벽이다", () => {
    const oct = events.find((e) => e.name === "FOMC 금리결정" && e.at < new Date("2026-11-01"));
    expect(instantToKst(oct!.at)).toEqual({ date: "2026-10-29", hour: 3, minute: 0 });

    // 12월 FOMC 는 서머타임 종료 후라 한 시간 늦다
    const dec = events.find((e) => e.name === "FOMC 금리결정" && e.at > new Date("2026-12-01"));
    expect(instantToKst(dec!.at)).toEqual({ date: "2026-12-10", hour: 4, minute: 0 });
  });

  it("한국 이벤트는 한국시간으로 해석된다", () => {
    const bok = events.find((e) => e.country === "KR");
    expect(instantToKst(bok!.at)).toEqual({ date: "2026-10-22", hour: 10, minute: 0 });
  });

  it("시드 날짜가 전부 2026년 10월 이후다", () => {
    expect(SEED_2026.every((s) => s.day >= "2026-10-01")).toBe(true);
  });
});
