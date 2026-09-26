// 공개 게이트. 아직 안 판 종목을 내보내면 "지난 기록"이 아니라 매매 신호가 됩니다.
import { describe, expect, it } from "vitest";
import { isPublished } from "@/app/_lib/publicData";
import type { Calendar } from "@/modules/calendar";

// 09-23(수) 09-24(목) 은 개장, 09-25(금)은 휴장(추석), 09-28(월) 개장
const cal: Calendar = new Map([
  ["2026-09-23", true],
  ["2026-09-24", true],
  ["2026-09-25", false],
  ["2026-09-26", false],
  ["2026-09-27", false],
  ["2026-09-28", true],
]);

/** KST 시각을 만듭니다. */
const kst = (day: string, h: number, m: number) =>
  new Date(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+09:00`);

describe("isPublished", () => {
  it("청산일이 지났으면 공개합니다", () => {
    expect(isPublished("2026-09-23", cal, kst("2026-09-28", 12, 0))).toBe(true);
  });

  it("청산 당일 09:10 이전에는 공개하지 않습니다", () => {
    // 09-24 매수 → 09-28 청산. 09-28 09:09 에는 아직 파는 중입니다.
    expect(isPublished("2026-09-24", cal, kst("2026-09-28", 9, 9))).toBe(false);
  });

  it("청산 당일 09:10 정각부터 공개합니다", () => {
    expect(isPublished("2026-09-24", cal, kst("2026-09-28", 9, 10))).toBe(true);
  });

  it("매수 당일에는 공개하지 않습니다 — 아직 들고 있습니다", () => {
    expect(isPublished("2026-09-24", cal, kst("2026-09-24", 16, 0))).toBe(false);
  });

  it("연휴를 건너뛴 청산일을 기준으로 봅니다", () => {
    // 09-24 매수 → 09-25~27 휴장 → 09-28 청산.
    // 달력이 없으면 09-25 를 청산일로 잘못 보고 25일에 공개했을 것입니다.
    expect(isPublished("2026-09-24", cal, kst("2026-09-25", 12, 0))).toBe(false);
    expect(isPublished("2026-09-24", cal, kst("2026-09-27", 23, 0))).toBe(false);
  });

  it("달력을 모르면 공개하지 않습니다", () => {
    expect(isPublished("2026-09-24", new Map(), kst("2026-10-30", 12, 0))).toBe(false);
  });

  it("달력이 끊긴 뒤의 날도 공개하지 않습니다", () => {
    // 09-28 다음 거래일이 달력에 없습니다. "판 뒤"인지 알 수 없습니다.
    expect(isPublished("2026-09-28", cal, kst("2026-10-30", 12, 0))).toBe(false);
  });
});
