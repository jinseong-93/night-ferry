// LLM 제안 → 추천 변환 테스트. 지어낸 코드·근거, 조작된 가격이 통과하지 않아야 합니다.
import { describe, expect, it } from "vitest";
import type { Brief } from "@/modules/swing/analyze";
import { planPicks, type Facts } from "@/modules/swing/plan";

const fact = (symbol: string, prevClose = 10_000, extra: Partial<Facts> = {}): [string, Facts] => [symbol, {
  symbol, name: `종목${symbol}`, prevClose, excludedByMaster: false, marketCap: 5_000, prevTradeValue: 2e10, ...extra,
}];
const pick = (symbol: string, o: Partial<{ buyHigh: number; target: number; stop: number }> = {}) => ({
  symbol, name: "", reason: "이유", buyHigh: 10_100, target: 11_000, stop: 9_600, ...o,
});
const brief = (themes: Brief["themes"]): Brief => ({ market: "", themes, noPickReason: "", holdings: [] });
const news = [{ title: "기사1", link: "l1" }, { title: "기사2", link: "l2" }];
const base = { news, open: [], boughtToday: 0, banned: new Set<string>(), cash: 500_000 };

describe("planPicks", () => {
  it("정상 제안은 가격을 자르고 주수를 정한다", () => {
    const r = planPicks({ ...base, brief: brief([{ name: "원전", why: "", evidence: [1], picks: [pick("000001")] }]), facts: new Map([fact("000001")]) });
    expect(r.dropped).toEqual([]);
    expect(r.picks[0]).toMatchObject({ symbol: "000001", theme: "원전", buyHigh: 10_100, qty: 16, evidence: [{ title: "기사1", link: "l1" }] });
    // 손절 9,600 / 10,100 = −4.95% → 범위 안. 호가 단위로 내림
    expect(r.picks[0]!.stop).toBe(9_600);
  });

  it("살 수 없는 고가주가 하루 신규 한도를 차지하지 않는다 (2026-10-12)", () => {
    const r = planPicks({
      ...base,
      brief: brief([{ name: "반도체", why: "", evidence: [1], picks: [
        pick("005930", { buyHigh: 251_000 }), pick("000660", { buyHigh: 1_610_000 }), pick("000001"), pick("000002"),
      ] }]),
      facts: new Map([fact("005930", 250_000), fact("000660", 1_600_000), fact("000001"), fact("000002")]),
    });
    expect(r.picks.map((p) => p.symbol)).toEqual(["000001", "000002"]);
    expect(r.dropped.filter((d) => d.why.includes("살 현금")).map((d) => d.symbol)).toEqual(["005930", "000660"]);
    expect(r.dropped.some((d) => d.why.includes("한도"))).toBe(false);
  });

  it("마스터에 없는 코드는 버린다 (LLM 이 지어낸 코드)", () => {
    const r = planPicks({ ...base, brief: brief([{ name: "x", why: "", evidence: [1], picks: [pick("999999")] }]), facts: new Map() });
    expect(r.picks).toEqual([]);
    expect(r.dropped[0]!.why).toContain("마스터에 없는");
  });

  it("입력에 없는 기사 번호만 있으면 근거 없음으로 버린다", () => {
    const r = planPicks({ ...base, brief: brief([{ name: "x", why: "", evidence: [7, 0, -1], picks: [pick("000001")] }]), facts: new Map([fact("000001")]) });
    expect(r.picks).toEqual([]);
    expect(r.dropped[0]!.why).toContain("근거가 없음");
  });

  it("조작된 가격 — 상한가 매수·−30% 손절·+100% 목표 — 는 범위로 잘린다", () => {
    const r = planPicks({
      ...base,
      brief: brief([{ name: "x", why: "", evidence: [1], picks: [pick("000001", { buyHigh: 13_000, stop: 7_000, target: 20_000 })] }]),
      facts: new Map([fact("000001")]),
    });
    const p = r.picks[0]!;
    expect(p.buyHigh).toBe(10_500);         // 전일 종가 +5%
    expect(p.stop).toBe(9_870);             // −6% (호가 내림)
    expect(p.target).toBe(12_600);          // +20%
  });

  it("현금을 앞 종목부터 쓰고, 모자라면 뒤 종목을 버린다", () => {
    const r = planPicks({
      ...base, cash: 200_000,
      brief: brief([{ name: "x", why: "", evidence: [1], picks: [pick("000001"), pick("000002")] }, ]),
      facts: new Map([fact("000001"), fact("000002", 100_000)]),
    });
    // 1번: 16주 × 10,100 = 161,600 → 남은 38,400 으로 10만원대 종목 1주 불가
    expect(r.picks.map((p) => p.symbol)).toEqual(["000001"]);
    expect(r.dropped[0]!.why).toContain("현금");
  });

  it("매수 대상 조건(시총·거래대금·마스터 제외)을 지킨다", () => {
    const r = planPicks({
      ...base,
      brief: brief([{ name: "x", why: "", evidence: [1], picks: [pick("000001"), pick("000002")] }]),
      facts: new Map([fact("000001", 10_000, { excludedByMaster: true }), fact("000002", 10_000, { marketCap: 300 })]),
    });
    expect(r.picks).toEqual([]);
    expect(r.dropped.map((d) => d.symbol)).toEqual(["000001", "000002"]);
  });

  it("같은 종목이 두 테마에 나와도 한 번만 산다", () => {
    const r = planPicks({
      ...base,
      brief: brief([
        { name: "a", why: "", evidence: [1], picks: [pick("000001")] },
        { name: "b", why: "", evidence: [2], picks: [pick("000001")] },
      ]),
      facts: new Map([fact("000001")]),
    });
    expect(r.picks).toHaveLength(1);
    expect(r.dropped[0]!.why).toContain("이미 보유");
  });
});
