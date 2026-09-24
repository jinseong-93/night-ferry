import { describe, expect, it } from "vitest";
import {
  isKrQuadWitching,
  krOptionExpiry,
  nthWeekdayOfMonth,
  usOptionExpiry,
} from "@/modules/calendar/expiry";

describe("nthWeekdayOfMonth", () => {
  it("2026년 9월 1일은 화요일이다", () => {
    expect(nthWeekdayOfMonth(2026, 9, "Tue", 1)).toBe("2026-09-01");
  });

  it("월 첫날이 이미 그 요일이면 그날이 첫 번째다", () => {
    expect(nthWeekdayOfMonth(2026, 9, "Tue", 2)).toBe("2026-09-08");
  });

  it("없는 주차는 던진다", () => {
    // 2026년 9월에 다섯 번째 목요일은 없습니다 (3,10,17,24 넷뿐).
    expect(() => nthWeekdayOfMonth(2026, 9, "Thu", 5)).toThrow("없습니다");
  });
});

describe("국내 옵션 만기 — 둘째 목요일", () => {
  it("2026년 9월은 10일이다", () => {
    expect(krOptionExpiry(2026, 9)).toBe("2026-09-10");
  });

  it("2026년 12월은 10일이다", () => {
    expect(krOptionExpiry(2026, 12)).toBe("2026-12-10");
  });

  it("3·6·9·12월은 동시만기다", () => {
    expect(isKrQuadWitching(2026, 9)).toBe(true);
    expect(isKrQuadWitching(2026, 12)).toBe(true);
    expect(isKrQuadWitching(2026, 10)).toBe(false);
  });
});

describe("미국 옵션 만기 — 셋째 금요일", () => {
  it("2026년 9월은 18일이다", () => {
    expect(usOptionExpiry(2026, 9)).toBe("2026-09-18");
  });

  it("2026년 10월은 16일이다", () => {
    expect(usOptionExpiry(2026, 10)).toBe("2026-10-16");
  });
});
