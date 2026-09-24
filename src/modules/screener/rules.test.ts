import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "@/modules/screener/params";
import {
  assignTradeValueRank,
  computeMetrics,
  RULE_NAMES,
  screenDay,
  screenOne,
} from "@/modules/screener/rules";
import type { ScreenInput } from "@/modules/screener/types";

/** D1 을 전부 통과하는 기본 종목. 테스트마다 한 조건씩 무너뜨립니다. */
function ok(over: Partial<ScreenInput> = {}): ScreenInput {
  return {
    code: "005930",
    market: "KOSPI",
    close: 50_000,
    high: 50_500, // 고가 대비 -1%
    prevClose: 47_000, // +6.4%
    tradeValue: 50_000_000_000, // 500억
    tradeValueRank: 30,
    volume: 2_000_000,
    prevVolume: 1_000_000, // 200%
    marketCap: 50_000, // 5조
    excludedByMaster: false,
    foreignNet: 10_000_000_000,
    institutionNet: -1_000_000_000,
    hasVi: false,
    ...over,
  };
}

describe("computeMetrics", () => {
  it("상승률·거래량비·고가대비를 계산한다", () => {
    const m = computeMetrics(ok());
    expect(m.changeRate).toBeCloseTo(0.0638, 3);
    expect(m.volumeRatio).toBe(2);
    expect(m.closeToHigh).toBeCloseTo(0.0099, 3);
  });

  it("전일 종가가 0이면 0으로 둔다", () => {
    expect(computeMetrics(ok({ prevClose: 0 })).changeRate).toBe(0);
  });
});

describe("screenOne — 통과", () => {
  it("모든 조건을 만족하면 통과한다", () => {
    const r = screenOne(ok(), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.reasons).toEqual([]);
    expect(r.skipped).toEqual([]);
  });
});

describe("screenOne — 하드 제외", () => {
  it("마스터 제외 대상은 떨어진다", () => {
    const r = screenOne(ok({ excludedByMaster: true }), DEFAULT_PARAMS);
    expect(r.passed).toBe(false);
    expect(r.reasons[0]).toContain("제외 대상");
  });

  it("상한가는 떨어진다", () => {
    // +30% 상한가
    const r = screenOne(ok({ close: 61_100, high: 61_100, prevClose: 47_000 }), DEFAULT_PARAMS);
    expect(r.passed).toBe(false);
  });

  it("VI 발동은 떨어진다", () => {
    const r = screenOne(ok({ hasVi: true }), DEFAULT_PARAMS);
    expect(r.passed).toBe(false);
    expect(r.reasons[0]).toContain("VI");
  });
});

describe("screenOne — 수급 조건", () => {
  it("상승률이 낮으면 떨어진다", () => {
    const r = screenOne(ok({ close: 47_400 }), DEFAULT_PARAMS); // +0.85%
    expect(r.reasons[0]).toContain("상승률");
  });

  it("상승률이 과하면 떨어진다", () => {
    const r = screenOne(ok({ close: 56_000, high: 56_000 }), DEFAULT_PARAMS); // +19%
    expect(r.reasons[0]).toContain("과열");
  });

  it("거래량이 안 늘면 떨어진다", () => {
    const r = screenOne(ok({ volume: 1_100_000 }), DEFAULT_PARAMS); // 110%
    expect(r.reasons[0]).toContain("거래량");
  });

  it("고가에서 많이 밀리면 떨어진다", () => {
    const r = screenOne(ok({ high: 55_000 }), DEFAULT_PARAMS); // 종가가 고가 대비 -9%
    expect(r.reasons[0]).toContain("고가");
  });

  it("거래대금 순위가 밖이면 떨어진다", () => {
    const r = screenOne(ok({ tradeValueRank: 500 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("순위");
  });

  it("거래대금이 적으면 떨어진다", () => {
    const r = screenOne(ok({ tradeValue: 5_000_000_000 }), DEFAULT_PARAMS); // 50억
    expect(r.reasons[0]).toContain("거래대금");
  });

  it("시총이 작으면 떨어진다", () => {
    const r = screenOne(ok({ marketCap: 500 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("시총");
  });

  it("주가가 10만원을 넘으면 떨어진다", () => {
    // 100만원으로 3종목을 사려면 종목당 33만원이라 최소 3주가 안 됩니다.
    const r = screenOne(ok({ close: 150_000, high: 151_000, prevClose: 140_000 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("주가");
  });

  it("외국인·기관이 모두 순매도면 떨어진다", () => {
    const r = screenOne(ok({ foreignNet: -1e9, institutionNet: -2e9 }), DEFAULT_PARAMS);
    expect(r.reasons[0]).toContain("순매도");
  });

  it("둘 중 하나만 순매수여도 통과한다", () => {
    const r = screenOne(ok({ foreignNet: -1e9, institutionNet: 5e9 }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
  });
});

describe("데이터가 없으면 건너뛴다", () => {
  it("수급 데이터가 없으면 탈락시키지 않고 skipped 에 넣는다", () => {
    // 백테스트에는 외국인·기관 데이터가 없을 수 있습니다.
    // 모르는 것을 근거로 떨어뜨리면 백테스트와 실전이 어긋납니다.
    const r = screenOne(ok({ foreignNet: null, institutionNet: null }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("수급 주체");
  });

  it("VI 데이터가 없으면 건너뛴다", () => {
    const r = screenOne(ok({ hasVi: null }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("VI 발동");
  });

  it("시총을 모르면 건너뛴다", () => {
    const r = screenOne(ok({ marketCap: null }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("시가총액");
  });

  it("전일 거래량이 없으면(신규상장) 건너뛴다", () => {
    const r = screenOne(ok({ prevVolume: 0 }), DEFAULT_PARAMS);
    expect(r.passed).toBe(true);
    expect(r.skipped).toContain("거래량 급증");
  });
});

describe("규칙 끄기 — 백테스트에서 기여도 측정용", () => {
  it("끈 규칙은 적용되지 않는다", () => {
    const bad = ok({ volume: 1_000_000 }); // 거래량 100%
    expect(screenOne(bad, DEFAULT_PARAMS).passed).toBe(false);
    expect(screenOne(bad, DEFAULT_PARAMS, { disabled: ["거래량 급증"] }).passed).toBe(true);
  });

  it("규칙 이름이 전부 노출된다", () => {
    expect(RULE_NAMES).toContain("상승률");
    expect(RULE_NAMES).toContain("수급 주체");
    expect(RULE_NAMES.length).toBeGreaterThan(8);
  });
});

describe("collectAll — 탈락 사유 전부 모으기", () => {
  it("기본은 첫 사유에서 멈춘다", () => {
    const bad = ok({ marketCap: 100, close: 200_000, tradeValueRank: 999 });
    expect(screenOne(bad, DEFAULT_PARAMS).reasons).toHaveLength(1);
  });

  it("collectAll 이면 모든 사유를 모은다", () => {
    const bad = ok({ marketCap: 100, close: 200_000, tradeValueRank: 999 });
    const r = screenOne(bad, DEFAULT_PARAMS, { collectAll: true });
    expect(r.reasons.length).toBeGreaterThan(2);
  });
});

describe("assignTradeValueRank", () => {
  it("거래대금 내림차순으로 1위부터 매긴다", () => {
    const ranked = assignTradeValueRank([
      { code: "A", tradeValue: 100 },
      { code: "B", tradeValue: 300 },
      { code: "C", tradeValue: 200 },
    ]);
    expect(ranked.map((r) => [r.code, r.tradeValueRank])).toEqual([
      ["B", 1], ["C", 2], ["A", 3],
    ]);
  });
});

describe("screenDay", () => {
  it("하루치를 한 번에 판정한다", () => {
    const rows = [ok({ code: "A" }), ok({ code: "B", marketCap: 100 })];
    const results = screenDay(rows, DEFAULT_PARAMS);
    expect(results.filter((r) => r.passed).map((r) => r.code)).toEqual(["A"]);
  });
});
