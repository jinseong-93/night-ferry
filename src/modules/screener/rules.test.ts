import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "@/modules/screener/params";
import { assignTradeValueRank, computeMetrics, RULE_NAMES, screenDay, screenOne } from "@/modules/screener/rules";
import type { ScreenInput } from "@/modules/screener/types";

/**
 * D1 확정 조건을 전부 통과하는 기본 종목.
 * 전일 47,000 → 오늘 시가 49,500(갭 +5.3%), 장중 잠잠, 종가 50,000.
 */
function ok(over: Partial<ScreenInput> = {}): ScreenInput {
  return {
    code: "005930",
    market: "KOSPI",
    open: 49_500,
    high: 51_000,      // 종가가 저가~고가 중 약 43% 지점 (상단 아님)
    low: 49_000,
    close: 50_000,     // 시가 대비 +1.0% (양봉 약함)
    prevClose: 47_000, // +6.4%
    tradeValue: 50_000_000_000,
    volume: 2_000_000,
    prevVolume: 1_000_000,
    marketCap: 50_000,
    excludedByMaster: false,
    pastOutcomes: [0.01, 0.008, 0.012],  // 평균 +1.0%
    disclosureTitles: [],
    hasVi: false,
    ...over,
  };
}

describe("computeMetrics", () => {
  it("지표를 계산한다", () => {
    const m = computeMetrics(ok());
    expect(m.changeRate).toBeCloseTo(0.0638, 3);
    expect(m.volumeRatio).toBe(2);
    expect(m.bodyRate).toBeCloseTo(0.0101, 3);
    // 저가 49,000 ~ 고가 51,000 중 종가 50,000 → 50%
    expect(m.closePosition).toBeCloseTo(0.5, 2);
    expect(m.volatility).toBeCloseTo(0.0426, 3);
    expect(m.pastCount).toBe(3);
    expect(m.pastAvg).toBeCloseTo(0.01, 3);
  });

  it("전일 종가가 0이면 0으로 둔다", () => {
    expect(computeMetrics(ok({ prevClose: 0 })).changeRate).toBe(0);
  });
});

describe("통과", () => {
  it("모든 조건을 만족하면 통과한다", () => {
    const r = screenOne(ok(), DEFAULT_PARAMS);
    expect(r.reasons).toEqual([]);
    expect(r.passed).toBe(true);
  });
});

describe("하드 제외", () => {
  it("마스터 제외 대상은 떨어진다", () => {
    const r = screenOne(ok({ excludedByMaster: true }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("제외 대상");
  });

  it("악재 공시가 있으면 떨어진다", () => {
    const r = screenOne(ok({ disclosureTitles: ["주요사항보고서(유상증자결정)"] }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("악재");
  });

  it("VI 가 발동했으면 떨어진다", () => {
    const r = screenOne(ok({ hasVi: true }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("VI");
  });
});

describe("수급 조건", () => {
  it("상승률이 낮으면 떨어진다", () => {
    expect(screenOne(ok({ close: 47_400, open: 47_200 }), DEFAULT_PARAMS).reasons[0]).toContain("상승률");
  });

  it("상승률이 22% 를 넘으면 과열로 본다", () => {
    // 상한가(+30%)도 여기서 걸러집니다. 매도 물량이 없어 살 수가 없습니다.
    const r = screenOne(ok({ close: 61_100, open: 60_000, high: 61_100, low: 59_000 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("과열");
  });

  it("거래량이 안 늘면 떨어진다", () => {
    expect(screenOne(ok({ volume: 1_100_000 }), DEFAULT_PARAMS).reasons[0]).toContain("거래량");
  });

  it("거래대금이 적으면 떨어진다", () => {
    expect(screenOne(ok({ tradeValue: 5_000_000_000 }), DEFAULT_PARAMS).reasons[0]).toContain("거래대금");
  });

  it("시총이 작으면 떨어진다", () => {
    expect(screenOne(ok({ marketCap: 500 }), DEFAULT_PARAMS).reasons[0]).toContain("시총");
  });
});

describe("새로 확정된 조건", () => {
  it("장중에 많이 오른 종목(강한 양봉)은 떨어진다", () => {
    // 시가 45,000 → 종가 50,000 = +11%. 장중 급등.
    const r = screenOne(ok({ open: 45_000, high: 50_300, low: 44_800 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("장중 급등");
  });

  it("고가권에서 마감하면 떨어진다", () => {
    // ⚠️ 브리프는 고가 근처 마감을 좋게 봤지만 데이터는 정반대였습니다.
    const r = screenOne(ok({ high: 50_050, low: 49_000 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("고가권");
  });

  it("변동폭이 크면 떨어진다", () => {
    const r = screenOne(ok({ high: 53_000, low: 47_500 }), DEFAULT_PARAMS);
    expect(r.reasons.join()).toContain("변동폭");
  });

  it("과거 성과가 나빴으면 떨어진다", () => {
    const r = screenOne(ok({ pastOutcomes: [-0.01, -0.02, 0.001] }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("과거 평균");
  });

  it("과거 표본이 부족하면 떨어진다", () => {
    // 처음 보는 패턴의 종목도 성과가 나빴습니다.
    const r = screenOne(ok({ pastOutcomes: [0.02] }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("과거 표본");
  });
});

describe("데이터가 없으면 건너뛴다", () => {
  it("과거 이력을 주지 않으면 건너뛴다", () => {
    const r = screenOne(ok({ pastOutcomes: undefined }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("과거 이력");
  });

  it("공시를 주지 않으면 건너뛴다", () => {
    const r = screenOne(ok({ disclosureTitles: undefined }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("악재 공시");
  });

  it("VI 를 모르면 건너뛴다", () => {
    const r = screenOne(ok({ hasVi: null }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("VI 발동");
  });

  it("공시가 빈 배열이면 '없음'이라 통과한다", () => {
    // undefined(모름) 와 [](공시 없음) 는 다릅니다.
    const r = screenOne(ok({ disclosureTitles: [] }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).not.toContain("악재 공시");
  });
});

describe("규칙 끄기", () => {
  it("끈 규칙은 적용되지 않는다", () => {
    const bad = ok({ volume: 1_000_000 });
    expect(screenOne(bad, DEFAULT_PARAMS).passed).toBe(false);
    expect(screenOne(bad, DEFAULT_PARAMS, { disabled: ["거래량 급증"] }).passed).toBe(true);
  });

  it("폐기된 조건이 규칙 목록에 없다", () => {
    // 데이터가 반박했거나 기여가 없어 뺀 것들입니다.
    expect(RULE_NAMES).not.toContain("고가 근처 마감");
    expect(RULE_NAMES).not.toContain("수급 주체");
    expect(RULE_NAMES).not.toContain("주가 상한");
    expect(RULE_NAMES).not.toContain("거래대금 순위");
  });

  it("확정된 조건이 전부 있다", () => {
    for (const n of ["과거 이력", "양봉 약함", "종가 상단 아님", "변동폭", "악재 공시"]) {
      expect(RULE_NAMES).toContain(n);
    }
  });
});

describe("collectAll", () => {
  it("모든 사유를 모은다", () => {
    const bad = ok({ marketCap: 100, tradeValue: 1e9, volume: 1e6 });
    expect(screenOne(bad, DEFAULT_PARAMS, { collectAll: true }).reasons.length).toBeGreaterThan(2);
  });

  it("탈락 규칙 이름을 사유와 같은 순서로 남긴다", () => {
    const r = screenOne(ok({ marketCap: 100, tradeValue: 1e9 }), DEFAULT_PARAMS, { collectAll: true });
    expect(r.failed.length).toBe(r.reasons.length);
    expect(r.failed.slice(0, 2)).toEqual(["시가총액", "거래대금"]);
    expect(screenOne(ok(), DEFAULT_PARAMS, { collectAll: true }).failed).toEqual([]);
  });
});

describe("assignTradeValueRank", () => {
  it("거래대금 내림차순으로 1위부터 매긴다", () => {
    const r = assignTradeValueRank([
      { code: "A", tradeValue: 100 }, { code: "B", tradeValue: 300 }, { code: "C", tradeValue: 200 },
    ]);
    expect(r.map((x) => [x.code, x.tradeValueRank])).toEqual([["B",1],["C",2],["A",3]]);
  });
});

describe("screenDay", () => {
  it("하루치를 한 번에 판정한다", () => {
    const rows = [ok({ code: "A" }), ok({ code: "B", marketCap: 100 })];
    expect(screenDay(rows, DEFAULT_PARAMS).filter((r) => r.passed).map((r) => r.code)).toEqual(["A"]);
  });
});
