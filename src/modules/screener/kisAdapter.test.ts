import { describe, expect, it } from "vitest";
import { EXCLUDE_ALL, toScreenInput, type RankedStock } from "@/modules/screener/kisAdapter";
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

describe("EXCLUDE_ALL", () => {
  it("10자리이며 전부 제외를 뜻한다", () => {
    // 투자위험/경고/주의, 관리, 정리매매, 불성실공시, 우선주, 거래정지, ETF, ETN
    expect(EXCLUDE_ALL).toHaveLength(10);
    expect(EXCLUDE_ALL).toMatch(/^1{10}$/);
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

  it("고가를 모르면 종가와 같게 둔다", () => {
    // 규칙이 항상 통과하게 됩니다. 모르는 값으로 떨어뜨리는 것보다 낫습니다.
    const i = toScreenInput(ranked(), "KOSPI");
    expect(i.high).toBe(i.close);
    expect(screenOne(i, { ...DEFAULT_PARAMS, requireNetBuying: false }).passed).toBe(true);
  });

  it("고가를 채우면 고가 근처 마감 규칙이 실제로 판정한다", () => {
    const i = toScreenInput(ranked(), "KOSPI", { high: 56_000, marketCap: 50_000 });
    const r = screenOne(i, { ...DEFAULT_PARAMS, requireNetBuying: false });
    expect(r.passed).toBe(false);
    expect(r.reasons[0]).toContain("고가");
  });

  it("수급과 VI 는 null 이라 규칙이 건너뛴다", () => {
    const i = toScreenInput(ranked(), "KOSPI", { high: 50_500, marketCap: 50_000 });
    const r = screenOne(i, DEFAULT_PARAMS);
    expect(r.skipped).toContain("수급 주체");
    expect(r.skipped).toContain("VI 발동");
    expect(r.passed).toBe(true);
  });

  it("마스터 제외 플래그를 전달한다", () => {
    const i = toScreenInput(ranked(), "KOSPI", {}, true);
    expect(screenOne(i, DEFAULT_PARAMS).passed).toBe(false);
  });

  it("하락 종목도 상승률 역산이 깨지지 않는다", () => {
    const i = toScreenInput(ranked({ changeRate: -0.05, close: 47_500 }), "KOSPI");
    expect(i.prevClose).toBeCloseTo(50_000, -2);
  });
});

describe("실시간과 백테스트가 같은 규칙을 쓴다", () => {
  it("같은 지표면 같은 판정이 나온다", () => {
    const live = toScreenInput(ranked(), "KOSPI", { high: 50_500, marketCap: 50_000, prevClose: 47_000 });
    const backtest = {
      ...live,
      // 백테스트 어댑터가 만드는 모양과 동일
      name: undefined,
    };
    const a = screenOne(live, DEFAULT_PARAMS);
    const b = screenOne(backtest, DEFAULT_PARAMS);
    expect(a.passed).toBe(b.passed);
    expect(a.metrics).toEqual(b.metrics);
  });
});
