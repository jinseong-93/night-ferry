import { describe, expect, it } from "vitest";
import { currentWindow, isWeekend, kstDate, kstMinutes } from "@/lib/market";

/** KST 시각을 Date 로 만듭니다. KST = UTC+9 이므로 9시간을 뺍니다. */
function kst(dateStr: string, hour: number, minute: number): Date {
  return new Date(`${dateStr}T${String(hour - 9).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
}

describe("kstDate", () => {
  it("UTC 기준 전날이어도 KST 날짜를 돌려준다", () => {
    // 2026-09-23 18:00 UTC = 2026-09-24 03:00 KST
    expect(kstDate(new Date("2026-09-23T18:00:00Z"))).toBe("2026-09-24");
  });
});

describe("kstMinutes", () => {
  it("자정부터 흐른 분을 센다", () => {
    expect(kstMinutes(kst("2026-09-24", 15, 40))).toBe(15 * 60 + 40);
  });
});

describe("isWeekend", () => {
  it("토요일과 일요일을 잡는다", () => {
    expect(isWeekend(kst("2026-09-26", 15, 45))).toBe(true); // 토
    expect(isWeekend(kst("2026-09-27", 15, 45))).toBe(true); // 일
    expect(isWeekend(kst("2026-09-25", 15, 45))).toBe(false); // 금
  });
});

describe("currentWindow", () => {
  const 목요일 = "2026-09-24";

  it("구간 시작 시각은 포함한다", () => {
    expect(currentWindow(kst(목요일, 9, 5))).toBe("exit");
    expect(currentWindow(kst(목요일, 15, 0))).toBe("screening");
    expect(currentWindow(kst(목요일, 15, 30))).toBe("filtering");
    expect(currentWindow(kst(목요일, 15, 40))).toBe("buy");
  });

  it("구간 끝 시각은 포함하지 않는다", () => {
    expect(currentWindow(kst(목요일, 9, 10))).toBe("none");
    expect(currentWindow(kst(목요일, 16, 0))).toBe("none");
  });

  it("구간 사이는 none 이다", () => {
    expect(currentWindow(kst(목요일, 9, 4))).toBe("none");
    expect(currentWindow(kst(목요일, 12, 0))).toBe("none");
    expect(currentWindow(kst(목요일, 14, 59))).toBe("none");
  });

  it("주말이면 시각과 무관하게 none 이다", () => {
    expect(currentWindow(kst("2026-09-26", 15, 45))).toBe("none");
  });

  it("구간이 서로 겹치지 않는다", () => {
    // 15:30 은 screening 의 끝이자 filtering 의 시작. filtering 하나만 나와야 합니다.
    expect(currentWindow(kst(목요일, 15, 29))).toBe("screening");
    expect(currentWindow(kst(목요일, 15, 30))).toBe("filtering");
    expect(currentWindow(kst(목요일, 15, 39))).toBe("filtering");
    expect(currentWindow(kst(목요일, 15, 40))).toBe("buy");
  });
});
