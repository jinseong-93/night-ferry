import { describe, expect, it } from "vitest";
import { addDays, fromCompact, toCompact } from "@/modules/calendar/date";

describe("addDays", () => {
  it("월을 넘긴다", () => {
    expect(addDays("2026-09-30", 1)).toBe("2026-10-01");
  });

  it("연을 넘긴다", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("음수로 거슬러 간다", () => {
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("윤년 2월을 정확히 센다", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("서머타임이 있는 날짜에도 하루가 정확히 더해진다", () => {
    // UTC 기준 계산이라 로컬 타임존 전환에 영향받지 않아야 합니다.
    expect(addDays("2026-11-01", 1)).toBe("2026-11-02");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
  });

  it("형식이 틀리면 던진다", () => {
    expect(() => addDays("20260924", 1)).toThrow("YYYY-MM-DD");
  });
});

describe("toCompact / fromCompact", () => {
  it("왕복 변환이 보존된다", () => {
    expect(toCompact("2026-09-24")).toBe("20260924");
    expect(fromCompact("20260924")).toBe("2026-09-24");
  });

  it("형식이 틀리면 던진다", () => {
    expect(() => toCompact("2026/09/24")).toThrow();
    expect(() => fromCompact("2026-09-24")).toThrow("YYYYMMDD");
  });
});
