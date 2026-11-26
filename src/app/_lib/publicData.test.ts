// 공개 게이트. 아직 안 판 종목을 내보내면 "지난 기록"이 아니라 매매 신호가 됩니다.
import { describe, expect, it } from "vitest";
import { d1Summary, dropReason, firstRule, isPublished, isSwingPublished, pauseNote } from "@/app/_lib/publicData";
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

describe("isSwingPublished — 테마 스윙은 5거래일째 장이 닫힌 뒤", () => {
  // 10-01(목) 추천 → 10-02(금) · 10-05(월) · 10-06(화) · 10-07(수) = 5거래일째 10-07
  const wk: Calendar = new Map([
    ["2026-10-01", true], ["2026-10-02", true], ["2026-10-03", false], ["2026-10-04", false],
    ["2026-10-05", true], ["2026-10-06", true], ["2026-10-07", true], ["2026-10-08", true],
  ]);

  it("보유 기간 중에는 공개하지 않습니다", () => {
    expect(isSwingPublished("2026-10-01", wk, kst("2026-10-06", 16, 0))).toBe(false);
  });

  it("5거래일째 15:40 전에는 공개하지 않습니다", () => {
    expect(isSwingPublished("2026-10-01", wk, kst("2026-10-07", 15, 39))).toBe(false);
  });

  it("5거래일째 15:40 부터 공개합니다", () => {
    expect(isSwingPublished("2026-10-01", wk, kst("2026-10-07", 15, 40))).toBe(true);
    expect(isSwingPublished("2026-10-01", wk, kst("2026-10-08", 9, 0))).toBe(true);
  });

  it("달력을 모르면 공개하지 않습니다", () => {
    expect(isSwingPublished("2026-10-01", new Map(), kst("2026-12-01", 12, 0))).toBe(false);
  });
});

describe("pauseNote — 쉬는 이유를 공개 문구로", () => {
  it("중요 일정은 이름을 보여 줍니다", () => {
    expect(pauseNote("중요도 상 이벤트: FOMC 금리결정")).toBe("밤사이 중요 일정이 있어 쉼 — FOMC 금리결정");
  });

  it("에러 본문(주소·키)은 내보내지 않습니다", () => {
    const t = pauseNote("공시 수집 실패: https://opendart.fss.or.kr/api?crtfc_key=SECRET");
    expect(t).not.toContain("SECRET");
    expect(t).not.toContain("http");
  });

  it("모르는 문구는 그냥 쉼", () => {
    expect(pauseNote("알 수 없는 이유 abc")).toBe("쉼");
  });
});

describe("dropReason — 뺀 제안 사유에서 잔고 이야기를 뺍니다", () => {
  it("현금·자리 금액 사유는 규칙으로 바꿉니다", () => {
    expect(dropReason("1주 412,000원을 살 현금·자리 금액이 없음")).toBe("1주 가격이 한 종목 예산보다 비쌈");
  });
  it("다른 사유는 그대로", () => {
    expect(dropReason("마스터에 없는 종목코드")).toBe("마스터에 없는 종목코드");
  });
});

describe("firstRule — 처음 걸린 조건 이름", () => {
  it("규칙 이름이 있으면 그걸 씁니다", () => {
    expect(firstRule("당일 변동폭 15.6% ≥ 10.0%", ["변동폭"])).toBe("변동폭");
  });
  it("없으면 사유 문장에서 숫자 앞까지 (음수 부호 포함)", () => {
    expect(firstRule("과거 평균 -0.7% ≤ 0.5%", null)).toBe("과거 평균");
    expect(firstRule("거래대금 82억 < 100억 / 상승률 1% < 2%", undefined)).toBe("거래대금");
  });
});

describe("d1Summary — 목록 누적(종가 → 다음 날 시초가)", () => {
  const pick = (close: number | null, open: number | null) => ({ key: "k", symbol: "000000", name: "x", close, open, rationale: null, metrics: null });
  const day = (picks: ReturnType<typeof pick>[]) => ({ krxDay: "2026-10-01", sellDay: null, status: "picks" as const, note: null, screened: 0, passed: 0, picks });

  it("시초가가 나온 종목만 평균하고 오른 비율을 셉니다", () => {
    const s = d1Summary([day([pick(1000, 1100), pick(1000, 950)]), day([pick(2000, null)])]);
    expect(s.picks).toBe(3);
    expect(s.withOpen).toBe(2);
    expect(s.avgMove).toBeCloseTo(0.025);
    expect(s.upRatio).toBe(0.5);
  });
  it("추천이 없으면 평균은 null", () => {
    expect(d1Summary([])).toEqual({ picks: 0, withOpen: 0, avgMove: null, upRatio: null });
  });
});
