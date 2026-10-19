// 테마 스윙 문안 테스트.
import { describe, expect, it } from "vitest";
import { briefMessage, pickDecidedText } from "@/modules/swing/messages";
import type { PlannedPick } from "@/modules/swing/plan";

const p = (symbol: string, theme: string): PlannedPick => ({
  symbol, name: `종목${symbol}`, theme, reason: "수주 기대", evidence: [{ title: "원전 수출 계약", link: "l" }],
  suggested: { buyHigh: 0, target: 0, stop: 0 }, buyHigh: 10_100, stop: 9_690, target: 10_910, stopRate: -0.04, targetRate: 0.08, qty: 16,
});

describe("briefMessage", () => {
  it("종목마다 매수·건너뛰기 버튼을 추천 id 로 단다", () => {
    const { text, buttons } = briefMessage({
      brief: { market: "미국 반도체 강세", themes: [{ name: "원전", why: "수출 계약", evidence: [1], picks: [] }], noPickReason: "", holdings: [] },
      picks: [p("000001", "원전"), p("000002", "원전")], pickIds: [11, 12], dropped: [], cash: 500_000, openCount: 0, hhmm: "08:05",
    });
    expect(buttons).toEqual([
      [{ text: "1번 매수", data: "sw:buy:11" }, { text: "1번 건너뛰기", data: "sw:skip:11" }],
      [{ text: "2번 매수", data: "sw:buy:12" }, { text: "2번 건너뛰기", data: "sw:skip:12" }],
    ]);
    expect(text).toContain("✅ 추천 2종목");
    expect(text).toContain("1. 종목000001 (000001) · 원전");
    expect(text).toContain("   이유: 수주 기대");
    // 같은 테마 설명은 한 번만
    expect(text.match(/테마: 수출 계약/g)).toHaveLength(1);
    // 결론이 시장 요약보다 위
    expect(text.indexOf("■ 오늘 결론")).toBeLessThan(text.indexOf("■ 시장"));
    expect(text).toContain("매수 ≤ 10,100원 × 16주 = 약 161,600원");
    expect(text).toContain("손절 9,690원 (−4.0%) · 목표 10,910원 (+8.0%)");
    expect(text).toContain("📰 원전 수출 계약");
  });

  it("매수하지 않는 날은 추천을 보여 주되 버튼을 달지 않는다", () => {
    const { text, buttons } = briefMessage({
      brief: { market: "", themes: [{ name: "원전", why: "수출 계약", evidence: [1], picks: [] }], noPickReason: "", holdings: [] },
      picks: [p("000001", "원전")], pickIds: [11], dropped: [], cash: 0, openCount: 0, hhmm: "08:02",
      noBuy: "주문가능현금 0원이 최소 100,000원보다 적습니다",
    });
    expect(buttons).toEqual([]);
    expect(text).toContain("🔕 매수 안 함");
    expect(text).toContain("이유: 주문가능현금 0원이 최소 100,000원보다 적습니다");
    expect(text).toContain("추천 1종목은 참고로만");
    expect(text).toContain("1. 종목000001 (000001)");
    expect(text).toContain("(자리 금액 기준 참고)");
  });

  it("추천이 없으면 버튼이 없고 이유를 적는다", () => {
    const base = { picks: [], pickIds: [], dropped: [], cash: 0, openCount: 3, hhmm: "08:05" };
    const ok = briefMessage({ ...base, brief: { market: "", themes: [], noPickReason: "반도체 낙폭이 커 방향이 불확실합니다", holdings: [] } });
    expect(ok.buttons).toEqual([]);
    expect(ok.text).toContain("📭 매수 안 함");
    expect(ok.text).toContain("이유: 추천 없음 — 반도체 낙폭이 커 방향이 불확실합니다");
    const blank = briefMessage({ ...base, brief: { market: "", themes: [], noPickReason: " ", holdings: [] } });
    expect(blank.text).toContain("근거가 충분한 테마가 없습니다");
    const fail = briefMessage({ ...base, brief: null });
    expect(fail.text).toContain("분석에 실패");
  });

  it("돈도 없고 추천도 없으면 두 이유를 다 적는다", () => {
    const { text } = briefMessage({
      brief: { market: "", themes: [], noPickReason: "근거 기사가 없습니다", holdings: [] },
      picks: [], pickIds: [], dropped: [], cash: 0, openCount: 0, hhmm: "08:02", noBuy: "주문가능현금 0원",
    });
    expect(text).toContain("이유: 주문가능현금 0원");
    expect(text).toContain("추천도 없음: 근거 기사가 없습니다");
  });

  it("뺀 제안 수와 보유 의견을 보여 준다", () => {
    const { text } = briefMessage({
      brief: {
        market: "", noPickReason: "",
        themes: [{ name: "반도체", why: "반등", evidence: [1], picks: [{ symbol: "000005", name: "비싼주", reason: "", buyHigh: 1, target: 2, stop: 0 }] }],
        holdings: [{ symbol: "000009", opinion: "정리", why: "테마 소멸" }],
      },
      picks: [], pickIds: [], dropped: [{ symbol: "000005", why: "1주 900,000원을 살 현금·자리 금액이 없음" }, { symbol: "x", why: "y" }], cash: 0, openCount: 1, hhmm: "08:05",
    });
    expect(text).toContain("- 000009 정리: 테마 소멸");
    expect(text).toContain("■ 뺀 제안 2건");
    expect(text).toContain("- 비싼주 (000005): 1주 900,000원을 살 현금·자리 금액이 없음");
    expect(text).toContain("- x: y");
    expect(text).toContain("이유: 추천 없음 — 제안 2건이 모두 매수 조건에서 빠졌습니다");
  });
});

describe("pickDecidedText", () => {
  it("승인·건너뛰기 문구", () => {
    expect(pickDecidedText({ name: "가", symbol: "000001", qty: 3, buyHigh: 10_000 }, "approved")).toContain("매수 승인");
    expect(pickDecidedText({ name: "가", symbol: "000001", qty: 3, buyHigh: 10_000 }, "skipped")).toContain("건너뜀");
  });
});

describe("summaryMessage", () => {
  it("현금·평가·합계와 오늘 청산·보유를 보여 준다", async () => {
    const { summaryMessage } = await import("@/modules/swing/messages");
    const t = summaryMessage({
      cash: 300_000,
      open: [{ name: "가", symbol: "000001", qty: 10, buyPrice: 10_000, price: 10_500, holdUntil: "2026-10-15" }],
      closedToday: [{ name: "나", symbol: "000002", reason: "stop", buyPrice: 10_000, sellPrice: 9_600 }],
    });
    expect(t).toContain("현금 300,000원 · 보유 평가 105,000원 · 합계 405,000원");
    expect(t).toContain("- 나 (000002) 손절 −4.0%");
    expect(t).toContain("- 가 (000001) 10주 @ 10,000원 +5.0% · 2026-10-15 정리");
  });
});
