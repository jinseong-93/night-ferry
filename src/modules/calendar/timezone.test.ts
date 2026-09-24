import { describe, expect, it } from "vitest";
import { etToInstant, instantToKst, isUsDst, kstToInstant } from "@/modules/calendar/timezone";

describe("미국 서머타임 반영", () => {
  it("서머타임 중(EDT)에는 동부 08:30 이 한국 21:30 이다", () => {
    // 브리프 5.4 표: CPI 08:30 ET → 당일 21:30 KST
    const cpi = etToInstant("2026-09-10", 8, 30);
    expect(instantToKst(cpi)).toEqual({ date: "2026-09-10", hour: 21, minute: 30 });
  });

  it("서머타임 종료 후(EST)에는 같은 08:30 이 한국 22:30 이다", () => {
    // 2026-11-01 서머타임 종료 → 한국 시간이 1시간 늦어짐
    const cpi = etToInstant("2026-11-10", 8, 30);
    expect(instantToKst(cpi)).toEqual({ date: "2026-11-10", hour: 22, minute: 30 });
  });

  it("FOMC 14:00 ET 는 한국 다음 날 새벽이다", () => {
    // 서머타임 중: 다음 날 03:00
    expect(instantToKst(etToInstant("2026-09-16", 14, 0))).toEqual({
      date: "2026-09-17",
      hour: 3,
      minute: 0,
    });
    // 서머타임 종료 후: 다음 날 04:00
    expect(instantToKst(etToInstant("2026-12-09", 14, 0))).toEqual({
      date: "2026-12-10",
      hour: 4,
      minute: 0,
    });
  });

  it("미국 장 마감 후 실적 16:00 ET 는 한국 다음 날 새벽이다", () => {
    expect(instantToKst(etToInstant("2026-10-29", 16, 0))).toEqual({
      date: "2026-10-30",
      hour: 5,
      minute: 0,
    });
  });

  it("서머타임 전환 경계를 정확히 잡는다", () => {
    // 2026-11-01 02:00 ET 에 종료. 전날은 EDT, 다음 날은 EST.
    expect(isUsDst(etToInstant("2026-10-31", 12, 0))).toBe(true);
    expect(isUsDst(etToInstant("2026-11-02", 12, 0))).toBe(false);
    // 시작: 2026-03-08
    expect(isUsDst(etToInstant("2026-03-07", 12, 0))).toBe(false);
    expect(isUsDst(etToInstant("2026-03-09", 12, 0))).toBe(true);
  });
});

describe("kstToInstant", () => {
  it("한국은 서머타임이 없어 항상 UTC+9 이다", () => {
    expect(kstToInstant("2026-09-24", 15, 40).toISOString()).toBe("2026-09-24T06:40:00.000Z");
    expect(kstToInstant("2026-12-24", 15, 40).toISOString()).toBe("2026-12-24T06:40:00.000Z");
  });

  it("왕복 변환이 보존된다", () => {
    expect(instantToKst(kstToInstant("2026-09-24", 9, 5))).toEqual({
      date: "2026-09-24",
      hour: 9,
      minute: 5,
    });
  });
});
