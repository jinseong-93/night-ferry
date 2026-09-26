import { describe, expect, it } from "vitest";
import {
  affectedKrxDay,
  decidePause,
  holdingWindow,
  isInHoldingWindow,
  sectorWarnings,
  type MarketEvent,
} from "@/modules/calendar/events";
import { etToInstant, kstToInstant } from "@/modules/calendar/timezone";
import { nextTradingDay, type Calendar } from "@/modules/calendar/tradingDay";

/** 이벤트를 넉넉히 채워둔 상황. 커버리지 자체를 보는 테스트는 따로 있습니다. */
const COVERED = "2099-12-31";

/** 2026-09-23(수) ~ 10-05(월). 10-01·10-02 는 가상 휴장일. */
const cal: Calendar = new Map([
  ["2026-09-23", true],
  ["2026-09-24", true], // 목
  ["2026-09-25", true], // 금
  ["2026-09-26", false],
  ["2026-09-27", false],
  ["2026-09-28", true], // 월
  ["2026-09-29", true],
  ["2026-09-30", true], // 수
  ["2026-10-01", false], // 휴장
  ["2026-10-02", false], // 휴장
  ["2026-10-03", false],
  ["2026-10-04", false],
  ["2026-10-05", true], // 월
]);

const ev = (name: string, importance: 1 | 2 | 3, at: Date, sectors?: string[]): MarketEvent => ({
  name,
  country: "US",
  category: "테스트",
  importance,
  at,
  relatedSectors: sectors,
});

describe("affectedKrxDay", () => {
  it("밤 21:30 CPI 는 다음 거래일 시초가에 영향을 준다", () => {
    const cpi = etToInstant("2026-09-24", 8, 30); // 한국 09-24 21:30
    expect(affectedKrxDay(cpi, cal)).toBe("2026-09-25");
  });

  it("새벽 03:00 FOMC 는 당일 시초가에 영향을 준다", () => {
    const fomc = etToInstant("2026-09-24", 14, 0); // 한국 09-25 03:00
    expect(affectedKrxDay(fomc, cal)).toBe("2026-09-25");
  });

  it("금요일 밤 이벤트는 월요일로 넘어간다", () => {
    const e = etToInstant("2026-09-25", 8, 30); // 한국 09-25 21:30 (금)
    expect(affectedKrxDay(e, cal)).toBe("2026-09-28");
  });

  it("연휴 직전 이벤트는 연휴 뒤 첫 거래일로 넘어간다", () => {
    const e = etToInstant("2026-09-30", 8, 30); // 한국 09-30 21:30 (수)
    expect(affectedKrxDay(e, cal)).toBe("2026-10-05");
  });

  it("달력을 모르면 null 이다", () => {
    const e = etToInstant("2026-12-24", 8, 30);
    expect(affectedKrxDay(e, cal)).toBeNull();
  });
});

describe("holdingWindow", () => {
  it("매수 15:40 부터 청산 09:10 까지다", () => {
    const w = holdingWindow("2026-09-24", "2026-09-25");
    expect(w.from.toISOString()).toBe("2026-09-24T06:40:00.000Z"); // 15:40 KST
    expect(w.to.toISOString()).toBe("2026-09-25T00:10:00.000Z"); // 09:10 KST
  });
});

describe("isInHoldingWindow", () => {
  const w = holdingWindow("2026-09-24", "2026-09-25");

  it("밤 21:30 은 구간 안이다", () => {
    expect(isInHoldingWindow(kstToInstant("2026-09-24", 21, 30), w)).toBe(true);
  });

  it("매수 직전 15:39 는 구간 밖이다", () => {
    expect(isInHoldingWindow(kstToInstant("2026-09-24", 15, 39), w)).toBe(false);
  });

  it("청산 완료 09:10 은 구간 밖이다", () => {
    expect(isInHoldingWindow(kstToInstant("2026-09-25", 9, 10), w)).toBe(false);
  });

  it("청산 직전 09:09 는 구간 안이다", () => {
    expect(isInHoldingWindow(kstToInstant("2026-09-25", 9, 9), w)).toBe(true);
  });
});

describe("decidePause — D4 판정", () => {
  const buyDay = "2026-09-24";
  const sellDay = nextTradingDay(buyDay, cal);

  it("이벤트가 없으면 매매한다", () => {
    expect(decidePause(buyDay, sellDay, [], COVERED)).toEqual({ pause: false });
  });

  it("밤사이 CPI 가 있으면 쉰다", () => {
    const cpi = ev("미국 CPI", 3, etToInstant("2026-09-24", 8, 30));
    const d = decidePause(buyDay, sellDay, [cpi], COVERED);
    expect(d.pause).toBe(true);
    expect(d.pause && d.reason).toContain("미국 CPI");
  });

  it("장중에 끝난 이벤트는 쉬는 이유가 되지 않는다", () => {
    // 금통위 09-24 10:00 발표. 우리는 그날 09:10 에 이미 팔았고,
    // 15:40 에 살 때는 발표가 끝난 뒤입니다. 밤사이 리스크가 없습니다.
    const bok: MarketEvent = {
      name: "한국 금통위",
      country: "KR",
      category: "금리",
      importance: 3,
      at: kstToInstant("2026-09-24", 10, 0),
    };
    expect(decidePause(buyDay, sellDay, [bok], COVERED)).toEqual({ pause: false });
  });

  it("중요도 중은 쉬는 이유가 되지 않는다", () => {
    const earnings = ev("NVDA 실적", 2, etToInstant("2026-09-24", 16, 0));
    expect(decidePause(buyDay, sellDay, [earnings], COVERED)).toEqual({ pause: false });
  });

  it("청산일을 모르면 무조건 쉰다", () => {
    const d = decidePause("2026-12-31", null, [], COVERED);
    expect(d.pause).toBe(true);
    expect(d.pause && d.reason).toContain("달력");
  });

  it("연휴 직전에는 보유 구간이 길어져 더 많은 이벤트에 걸린다", () => {
    // 09-30(수) 매수 → 10-05(월) 청산. 닷새 동안의 이벤트가 전부 들어옵니다.
    const sell = nextTradingDay("2026-09-30", cal);
    expect(sell).toBe("2026-10-05");
    const cpi = ev("미국 CPI", 3, etToInstant("2026-10-02", 8, 30));
    expect(decidePause("2026-09-30", sell, [cpi], COVERED).pause).toBe(true);
  });
  it("이벤트를 어디까지 채웠는지 모르면 쉰다", () => {
    const d = decidePause(buyDay, sellDay, [], null);
    expect(d.pause).toBe(true);
    expect(d.pause && d.reason).toContain("어디까지");
  });

  it("청산일이 채워둔 범위를 넘으면 쉰다 — 이게 없으면 시드가 끝난 뒤 D4 가 조용히 죽는다", () => {
    // 이벤트 표는 비어 있지만 "없다"가 아니라 "모른다"입니다.
    const d = decidePause(buyDay, sellDay, [], "2026-09-24");
    expect(d.pause).toBe(true);
    expect(d.pause && d.reason).toContain("2026-09-24");
  });

  it("청산일이 범위 안이면 정상 판정한다", () => {
    expect(decidePause(buyDay, sellDay, [], sellDay)).toEqual({ pause: false });
  });

});

describe("sectorWarnings", () => {
  it("중요도 중 이벤트만 돌려준다", () => {
    const sellDay = nextTradingDay("2026-09-24", cal);
    const events = [
      ev("미국 CPI", 3, etToInstant("2026-09-24", 8, 30)),
      ev("NVDA 실적", 2, etToInstant("2026-09-24", 16, 0), ["반도체"]),
      ev("사소한 지표", 1, etToInstant("2026-09-24", 10, 0)),
    ];
    const warns = sectorWarnings("2026-09-24", sellDay, events);
    expect(warns).toHaveLength(1);
    expect(warns[0]?.name).toBe("NVDA 실적");
  });
});
