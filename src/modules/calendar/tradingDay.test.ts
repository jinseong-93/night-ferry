import { describe, expect, it } from "vitest";
import {
  dayStatus,
  isTradingDay,
  nextTradingDay,
  prevTradingDay,
  type Calendar,
} from "@/modules/calendar/tradingDay";

/** 2026-09-24(목) ~ 10-05(월). 주말과 가상 휴장일(10-01, 10-02)을 넣었습니다. */
const cal: Calendar = new Map([
  ["2026-09-24", true], // 목
  ["2026-09-25", true], // 금
  ["2026-09-26", false], // 토
  ["2026-09-27", false], // 일
  ["2026-09-28", true], // 월
  ["2026-09-29", true],
  ["2026-09-30", true],
  ["2026-10-01", false], // 휴장
  ["2026-10-02", false], // 휴장
  ["2026-10-03", false], // 토
  ["2026-10-04", false], // 일
  ["2026-10-05", true], // 월
]);

describe("dayStatus", () => {
  it("열림 / 닫힘 / 모름을 구분한다", () => {
    expect(dayStatus("2026-09-24", cal)).toBe("open");
    expect(dayStatus("2026-09-26", cal)).toBe("closed");
    expect(dayStatus("2026-11-11", cal)).toBe("unknown");
  });
});

describe("isTradingDay", () => {
  it("달력에 없는 날은 거래일이 아니다", () => {
    // 모르는 날을 열린 것으로 추측하면 휴장일에 주문을 냅니다.
    expect(isTradingDay("2026-11-11", cal)).toBe(false);
  });

  it("휴장일은 거래일이 아니다", () => {
    expect(isTradingDay("2026-10-01", cal)).toBe(false);
  });

  it("개장일은 거래일이다", () => {
    expect(isTradingDay("2026-09-28", cal)).toBe(true);
  });
});

describe("nextTradingDay", () => {
  it("평일 다음은 바로 다음 날이다", () => {
    expect(nextTradingDay("2026-09-24", cal)).toBe("2026-09-25");
  });

  it("금요일 다음은 월요일이다", () => {
    expect(nextTradingDay("2026-09-25", cal)).toBe("2026-09-28");
  });

  it("연휴를 건너뛴다", () => {
    // 09-30(수)에 사면 10-01~10-04 휴장·주말을 넘겨 10-05(월)에 판다.
    expect(nextTradingDay("2026-09-30", cal)).toBe("2026-10-05");
  });

  it("달력이 끊기면 null 이다", () => {
    // 10-05 다음 데이터가 없으므로 "모른다". 추측해서 10-06 을 돌려주면 안 됩니다.
    expect(nextTradingDay("2026-10-05", cal)).toBeNull();
  });

  it("시작일이 휴장일이어도 다음 개장일을 찾는다", () => {
    expect(nextTradingDay("2026-09-26", cal)).toBe("2026-09-28");
  });
});

describe("prevTradingDay", () => {
  it("월요일 직전은 금요일이다", () => {
    expect(prevTradingDay("2026-09-28", cal)).toBe("2026-09-25");
  });

  it("연휴를 거슬러 건너뛴다", () => {
    expect(prevTradingDay("2026-10-05", cal)).toBe("2026-09-30");
  });

  it("달력이 끊기면 null 이다", () => {
    expect(prevTradingDay("2026-09-24", cal)).toBeNull();
  });
});

describe("종가매매 시나리오", () => {
  it("추석 같은 연휴 직전에 사면 보유 기간이 길어진다는 것을 알 수 있다", () => {
    const buyDay = "2026-09-30";
    const sellDay = nextTradingDay(buyDay, cal);
    expect(sellDay).toBe("2026-10-05");

    // 하룻밤이 아니라 5일을 들고 있게 됩니다. 호출부가 이걸 보고 판단해야 합니다.
    const held = (new Date(`${sellDay}T00:00:00Z`).getTime() -
      new Date(`${buyDay}T00:00:00Z`).getTime()) / 86_400_000;
    expect(held).toBe(5);
  });

  it("달력을 모르면 매수를 건너뛸 수 있도록 null 이 전파된다", () => {
    expect(nextTradingDay("2026-12-31", cal)).toBeNull();
  });
});
