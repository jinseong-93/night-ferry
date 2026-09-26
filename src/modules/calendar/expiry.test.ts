import { describe, expect, it } from "vitest";
import { decidePause } from "@/modules/calendar/events";
import {
  isKrQuadWitching,
  krOptionExpiry,
  nthWeekdayOfMonth,
  quadWitchingEvents,
  usOptionExpiry,
} from "@/modules/calendar/expiry";
import { instantToKst } from "@/modules/calendar/timezone";
import { nextTradingDay } from "@/modules/calendar/tradingDay";

/** 이벤트를 넉넉히 채워둔 상황. 커버리지 자체를 보는 테스트는 따로 있습니다. */
const COVERED = "2099-12-31";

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

describe("quadWitchingEvents — D4 동시만기 규칙", () => {
  const events = quadWitchingEvents(2026);

  it("연 4회다", () => {
    expect(events).toHaveLength(4);
    expect(events.every((e) => e.importance === 3)).toBe(true);
  });

  it("각 분기 둘째 목요일 09:00 KST 다", () => {
    expect(events.map((e) => instantToKst(e.at))).toEqual([
      { date: "2026-03-12", hour: 9, minute: 0 },
      { date: "2026-06-11", hour: 9, minute: 0 },
      { date: "2026-09-10", hour: 9, minute: 0 },
      { date: "2026-12-10", hour: 9, minute: 0 },
    ]);
  });

  it("만기일 전날 매수가 걸러진다", () => {
    // 09-10(목)이 동시만기. 09-09(수)에 사면 09-10 09:05 에 팔게 되는데,
    // 만기일 09:00 이벤트가 보유 구간 [09-09 15:40, 09-10 09:10) 안에 있다.
    const cal = new Map([
      ["2026-09-09", true],
      ["2026-09-10", true],
    ]);
    const sellDay = nextTradingDay("2026-09-09", cal);
    const d = decidePause("2026-09-09", sellDay, events, COVERED);
    expect(d.pause).toBe(true);
    expect(d.pause && d.reason).toContain("동시만기");
  });

  it("만기일 당일 매수는 걸러지지 않는다", () => {
    // 만기일 15:40 에 사면 만기는 이미 지났다. 밤사이 리스크가 없다.
    const cal = new Map([
      ["2026-09-10", true],
      ["2026-09-11", true],
    ]);
    const sellDay = nextTradingDay("2026-09-10", cal);
    expect(decidePause("2026-09-10", sellDay, events, COVERED)).toEqual({ pause: false });
  });
});
