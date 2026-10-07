// 테마 스윙 판단 규칙 테스트. LLM 제안이 무엇이든 범위 밖으로 나가지 않아야 합니다.
import { describe, expect, it } from "vitest";
import type { Calendar } from "@/modules/calendar/tradingDay";
import {
  buyLimit, ceilTick, eligibility, fitSlots, floorTick, holdUntil, inReentryBan,
  levelPrices, levelRates, qtyFor, shouldPause, SLOT_KRW, tickSize,
} from "@/modules/swing/rules";

describe("호가 단위", () => {
  it("구간별 단위", () => {
    expect([1_999, 2_000, 4_995, 5_000, 19_990, 20_000, 49_950, 50_000, 199_900, 200_000, 499_500, 500_000].map(tickSize))
      .toEqual([1, 5, 5, 10, 10, 50, 50, 100, 100, 500, 500, 1_000]);
  });
  it("손절가는 내리고 목표가는 올려서 맞춘다", () => {
    expect(floorTick(10_237)).toBe(10_230);
    expect(ceilTick(10_231)).toBe(10_240);
    expect(floorTick(48_120)).toBe(48_100);
  });
});

describe("손절·목표 자르기", () => {
  it("제안이 없으면 −4% · +8%", () => {
    expect(levelRates(10_000, {})).toEqual({ stopRate: -0.04, targetRate: 0.08 });
  });
  it("손절 제안은 −3% ~ −6% 로 자른다", () => {
    expect(levelRates(10_000, { stop: 9_900 }).stopRate).toBeCloseTo(-0.03);  // −1% → −3%
    expect(levelRates(10_000, { stop: 7_000 }).stopRate).toBeCloseTo(-0.06);  // −30% → −6%
    expect(levelRates(10_000, { stop: 9_500 }).stopRate).toBeCloseTo(-0.05);  // 범위 안은 그대로
  });
  it("목표 제안은 +3% ~ +20% 로 자른다", () => {
    expect(levelRates(10_000, { target: 10_100 }).targetRate).toBeCloseTo(0.03);
    expect(levelRates(10_000, { target: 30_000 }).targetRate).toBeCloseTo(0.2);
  });
  it("이상한 값은 기본값 — 손절이 매수가 위, 목표가 매수가 아래, 숫자 아님, 음수", () => {
    expect(levelRates(10_000, { stop: 11_000, target: 9_000 })).toEqual({ stopRate: -0.04, targetRate: 0.08 });
    expect(levelRates(10_000, { stop: "9500", target: -1 })).toEqual({ stopRate: -0.04, targetRate: 0.08 });
    expect(levelRates(10_000, { stop: Number.NaN, target: Infinity })).toEqual({ stopRate: -0.04, targetRate: 0.08 });
  });
  it("실제 체결가에 비율을 다시 적용한다", () => {
    expect(levelPrices(10_150, { stopRate: -0.04, targetRate: 0.08 })).toEqual({ stop: 9_740, target: 10_970 });
  });
});

describe("매수 지정가", () => {
  it("전일 종가 +5% 를 넘지 않는다", () => {
    expect(buyLimit(10_000, 15_000)).toBe(10_500);
  });
  it("제안이 없으면 +2%", () => {
    expect(buyLimit(10_000, undefined)).toBe(10_200);
  });
});

describe("주수", () => {
  it("자리 금액(약 16.6만원)과 현금 중 작은 쪽", () => {
    expect(SLOT_KRW).toBe(166_666);
    expect(qtyFor(10_000, 500_000)).toBe(16);
    expect(qtyFor(10_000, 50_000)).toBe(5);
    expect(qtyFor(200_000, 500_000)).toBe(0);
  });
});

describe("매수 대상", () => {
  const ok = { symbol: "A", excludedByMaster: false, marketCap: 3_000, prevTradeValue: 1e10 };
  it("조건을 다 넘으면 통과", () => expect(eligibility(ok).ok).toBe(true));
  it("마스터 제외·소형주·거래 없는 종목·모르는 값은 뺀다", () => {
    expect(eligibility({ ...ok, excludedByMaster: true }).ok).toBe(false);
    expect(eligibility({ ...ok, marketCap: 900 }).ok).toBe(false);
    expect(eligibility({ ...ok, prevTradeValue: 4e9 }).ok).toBe(false);
    expect(eligibility({ ...ok, marketCap: null }).ok).toBe(false);
  });
});

describe("자리 맞추기", () => {
  const p = (symbol: string, theme: string) => ({ symbol, theme });
  it("하루 신규 2종목까지", () => {
    const r = fitSlots({ proposals: [p("A", "x"), p("B", "y"), p("C", "z")], open: [], boughtToday: 0, banned: new Set() });
    expect(r.take.map((t) => t.symbol)).toEqual(["A", "B"]);
    expect(r.drop[0]!.why).toContain("하루 신규");
  });
  it("자리 3개가 차면 사지 않는다", () => {
    const r = fitSlots({ proposals: [p("D", "w")], open: [p("A", "x"), p("B", "y"), p("C", "z")], boughtToday: 0, banned: new Set() });
    expect(r.take).toEqual([]);
    expect(r.drop[0]!.why).toContain("자리 3개");
  });
  it("같은 테마는 2자리까지 — 보유분 포함", () => {
    const r = fitSlots({ proposals: [p("B", "x"), p("C", "y")], open: [p("A", "x"), p("Z", "x")], boughtToday: 0, banned: new Set() });
    // 보유 2 → 자리 1개 남음. B 는 x 테마가 이미 2자리라 빠지고, 다른 테마 C 가 들어갑니다.
    expect(r.take.map((t) => t.symbol)).toEqual(["C"]);
    expect(r.drop).toEqual([{ symbol: "B", why: expect.stringContaining("같은 테마") }]);
  });
  it("보유 중·재진입 금지 종목은 뺀다", () => {
    const r = fitSlots({ proposals: [p("A", "x"), p("B", "y"), p("C", "z")], open: [p("A", "x")], boughtToday: 0, banned: new Set(["B"]) });
    expect(r.take.map((t) => t.symbol)).toEqual(["C"]);
  });
  it("오늘 이미 산 수를 센다", () => {
    const r = fitSlots({ proposals: [p("A", "x"), p("B", "y")], open: [], boughtToday: 1, banned: new Set() });
    expect(r.take.map((t) => t.symbol)).toEqual(["A"]);
  });
});

describe("누적 손실 정지", () => {
  it("평가액 45만원 아래면 정지", () => {
    expect(shouldPause(449_999)).toBe(true);
    expect(shouldPause(450_000)).toBe(false);
  });
});

// 2026-10-08(목) ~ 10-16(금). 10-09 한글날, 주말.
const cal: Calendar = new Map([
  ["2026-10-08", true], ["2026-10-09", false], ["2026-10-10", false], ["2026-10-11", false],
  ["2026-10-12", true], ["2026-10-13", true], ["2026-10-14", true], ["2026-10-15", true], ["2026-10-16", true],
  ["2026-10-17", false], ["2026-10-18", false], ["2026-10-19", true],
]);

describe("시간 청산일", () => {
  it("매수일 포함 5거래일째 — 휴장일·주말은 세지 않는다", () => {
    // 10-08 · 10-12 · 10-13 · 10-14 · 10-15
    expect(holdUntil("2026-10-08", cal)).toBe("2026-10-15");
  });
  it("달력을 모르면 null", () => {
    expect(holdUntil("2026-10-16", cal)).toBeNull();
  });
});

describe("손절 후 재진입 금지", () => {
  it("손절일과 다음 5거래일은 금지, 6거래일째 풀린다", () => {
    expect(inReentryBan("2026-10-08", "2026-10-08", cal)).toBe(true);
    // 다음 5거래일 = 10-12 · 13 · 14 · 15 · 16
    expect(inReentryBan("2026-10-08", "2026-10-16", cal)).toBe(true);
    expect(inReentryBan("2026-10-08", "2026-10-19", cal)).toBe(false);
  });
  it("달력을 모르면 금지", () => {
    // 10-14 다음 = 15 · 16 · 19 · (20 모름)
    expect(inReentryBan("2026-10-14", "2026-10-30", cal)).toBe(true);
  });
});
