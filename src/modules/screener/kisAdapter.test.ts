import { describe, expect, it } from "vitest";
import { EXCLUDE_TARGETS, toScreenInput, type RankedStock } from "@/modules/screener/kisAdapter";
import { DEFAULT_PARAMS } from "@/modules/screener/params";
import { screenOne } from "@/modules/screener/rules";

const ranked = (over: Partial<RankedStock> = {}): RankedStock => ({
  code: "005930",
  name: "삼성전자",
  rank: 5,
  close: 50_000,
  changeRate: 0.0638,
  volume: 2_000_000,
  prevVolume: 1_000_000,
  tradeValue: 50_000_000_000,
  listedShares: 5_846_278_000,
  ...over,
});

describe("EXCLUDE_TARGETS", () => {
  // 차례대로 투자위험·경고·주의 / 관리종목 / 정리매매 / 불성실공시 / 우선주 /
  //         거래정지 / ETF / ETN / 신용주문불가 / 스팩
  const CREDIT_INELIGIBLE = 8; // 0-based. 9번째 자리

  it("10자리이다", () => {
    expect(EXCLUDE_TARGETS).toHaveLength(10);
  });

  it("신용주문불가는 제외하지 않는다", () => {
    // 신용거래 가능 여부는 종목의 질과 무관하고 D1 하드 제외 목록에도 없습니다.
    // 켜 두면 거래대금 100억 이상이 252개에서 175개로 줄어, 실시간만
    // 백테스트보다 빡빡해집니다. 실측으로 잡은 버그입니다.
    expect(EXCLUDE_TARGETS[CREDIT_INELIGIBLE]).toBe("0");
  });

  it("나머지 아홉 자리는 전부 제외한다", () => {
    const rest = EXCLUDE_TARGETS.split("").filter((_, i) => i !== CREDIT_INELIGIBLE);
    expect(rest.join("")).toMatch(/^1{9}$/);
  });
});

describe("toScreenInput", () => {
  it("상승률로 전일 종가를 역산한다", () => {
    const i = toScreenInput(ranked(), "KOSPI");
    // 50000 / 1.0638 ≈ 47000
    expect(i.prevClose).toBeCloseTo(47_000, -2);
  });

  it("별도 조회한 전일 종가가 있으면 그쪽을 쓴다", () => {
    const i = toScreenInput(ranked(), "KOSPI", { prevClose: 47_100 });
    expect(i.prevClose).toBe(47_100);
  });

  it("OHLC 를 모르면 종가와 같게 둬 관련 규칙이 통과한다", () => {
    // 2단계 조회로 채우기 전 상태입니다. 모르는 값으로 떨어뜨리지 않습니다.
    const i = toScreenInput(ranked(), "KOSPI");
    expect(i.open).toBe(i.close);
    expect(i.high).toBe(i.close);
    expect(i.low).toBe(i.close);
  });

  it("OHLC 를 채우면 양봉·종가위치 규칙이 실제로 판정한다", () => {
    // 시가 45,000 → 종가 50,000 = 장중 +11% 급등
    const i = toScreenInput(ranked(), "KOSPI",
      { open: 45_000, high: 50_300, low: 44_800, marketCap: 50_000, pastOutcomes: [0.01,0.01,0.01] });
    const r = screenOne(i, DEFAULT_PARAMS);
    expect(r.passed).toBe(false);
    expect(r.reasons[0]).toContain("장중 급등");
  });

  it("과거이력·공시·VI 를 안 주면 규칙이 건너뛴다", () => {
    const i = toScreenInput(ranked(), "KOSPI", { open: 49_500, high: 51_500, low: 49_000, marketCap: 50_000 });
    const r = screenOne(i, DEFAULT_PARAMS);
    expect(r.skipped).toContain("과거 이력");
    expect(r.skipped).toContain("악재 공시");
    expect(r.skipped).toContain("VI 발동");
    expect(r.passed).toBe(true);
  });

  it("마스터 제외 플래그를 전달한다", () => {
    expect(screenOne(toScreenInput(ranked(), "KOSPI", {}, true), DEFAULT_PARAMS).passed).toBe(false);
  });

  it("공시·과거이력을 채우면 규칙이 작동한다", () => {
    const i = toScreenInput(ranked(), "KOSPI",
      { open: 49_500, high: 51_500, low: 49_000, marketCap: 50_000,
        disclosureTitles: ["주요사항보고서(유상증자결정)"], pastOutcomes: [0.01,0.01,0.01] });
    expect(screenOne(i, DEFAULT_PARAMS).reasons[0]).toContain("악재");
  });

  it("하락 종목도 상승률 역산이 깨지지 않는다", () => {
    const i = toScreenInput(ranked({ changeRate: -0.05, close: 47_500 }), "KOSPI");
    expect(i.prevClose).toBeCloseTo(50_000, -2);
  });
});

describe("실시간과 백테스트가 같은 규칙을 쓴다", () => {
  it("같은 지표면 같은 판정이 나온다", () => {
    const live = toScreenInput(ranked(), "KOSPI",
      { open: 49_500, high: 51_500, low: 49_000, marketCap: 50_000, prevClose: 47_000 });
    const backtest = { ...live, name: undefined };
    const a = screenOne(live, DEFAULT_PARAMS);
    const b = screenOne(backtest, DEFAULT_PARAMS);
    expect(a.passed).toBe(b.passed);
    expect(a.metrics).toEqual(b.metrics);
  });
});
