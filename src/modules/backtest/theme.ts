// 두 번째 바구니 B — 업종 동반 상승 종가매매의 종목 선정. 연구 단계라 실전에 연결되어 있지 않습니다.
//
// 같은 업종 종목 여럿이 같이 오른 날, 그 업종 종목을 종가에 삽니다. 판정에 쓰는 정보가 전부
// 그날 종가라 15:40 실전 정보와 같습니다(A 의 공시 시각 문제가 없음).
// 규칙과 통과 기준은 결과를 보기 전에 정했습니다(context-notes 2026-10-05).
import type { Bar, Pick } from "@/modules/backtest/engine";
import type { Sectors } from "@/modules/backtest/store";
import type { StockMeta } from "@/modules/screener/backtestAdapter";

export type SectorLevel = "l" | "m" | "s";

export const THEME_RULES = {
  /** 동반 상승을 셀 때 넣는 종목의 거래대금 하한(원). 거래가 말라 있는 종목은 셈에서 뺍니다. */
  breadthMinTradeValue: 1_000_000_000,
  /** 이만큼 오르면 "오른 종목"으로 셉니다. */
  risingRate: 0.03,
  /** 업종이 동반 상승이려면 오른 종목이 이만큼 이상이어야 합니다. */
  minRisingCount: 3,
  /** 그리고 업종 안에서 이 비율 이상이어야 합니다. */
  minRisingShare: 0.2,
  /** 매수 후보 공통 — D1 과 같은 유동성 바닥 */
  minMarketCap: 1_000,
  minTradeValue: 10_000_000_000,
  maxChangeRate: 0.22,
  /** B1 주도주 하한 / B2 후발주 상한(미만). D1 의 상승률 하한과 같은 값입니다. */
  leaderMinRate: 0.02,
  /** 업종 단계 선택 — 업종 수 하한과 업종당 종목 수 중앙값 하한 */
  minGroups: 15,
  minMedianSize: 10,
} as const;

export type LevelStat = { level: SectorLevel; groups: number; medianSize: number; covered: number };

/**
 * 대·중·소 중 무엇을 쓸지 **구조만 보고** 정합니다. 수익률을 보고 고르면 변형 셋을 시험한 셈이 됩니다.
 * 업종이 minGroups 이상이고 업종당 종목 수 중앙값이 minMedianSize 이상인 단계 중 가장 잘게 나눈 것.
 * 하나도 없으면 가장 굵은 대분류를 씁니다.
 */
export function chooseSectorLevel(
  sectorOf: ReadonlyMap<string, Sectors>,
  codes: Iterable<string>,
): { level: SectorLevel; stats: LevelStat[] } {
  const list = [...codes];
  const stats: LevelStat[] = (["s", "m", "l"] as const).map((level) => {
    const size = new Map<string, number>();
    let covered = 0;
    for (const c of list) {
      const g = sectorOf.get(c)?.[level];
      if (!g) continue;
      covered++;
      size.set(g, (size.get(g) ?? 0) + 1);
    }
    const sizes = [...size.values()].sort((a, b) => a - b);
    return { level, groups: sizes.length, medianSize: sizes.length ? sizes[Math.floor(sizes.length / 2)]! : 0, covered };
  });
  const ok = stats.find((s) => s.groups >= THEME_RULES.minGroups && s.medianSize >= THEME_RULES.minMedianSize);
  return { level: ok?.level ?? "l", stats };
}

/** 그날 동반 상승한 업종. */
export function hotSectors(
  bars: readonly Bar[],
  prevByCode: ReadonlyMap<string, Bar>,
  sectorOf: ReadonlyMap<string, Sectors>,
  level: SectorLevel,
): Set<string> {
  const total = new Map<string, number>();
  const rising = new Map<string, number>();
  for (const b of bars) {
    if (b.tradeValue < THEME_RULES.breadthMinTradeValue) continue;
    const prev = prevByCode.get(b.code);
    const g = sectorOf.get(b.code)?.[level];
    if (!prev || prev.close <= 0 || !g) continue;
    total.set(g, (total.get(g) ?? 0) + 1);
    if (b.close / prev.close - 1 >= THEME_RULES.risingRate) rising.set(g, (rising.get(g) ?? 0) + 1);
  }
  const hot = new Set<string>();
  for (const [g, n] of rising) {
    if (n >= THEME_RULES.minRisingCount && n / (total.get(g) ?? 1) >= THEME_RULES.minRisingShare) hot.add(g);
  }
  return hot;
}

/**
 * 하루치 후보. 거래대금이 큰 순서로 돌려줍니다. 자리 수만큼 자르는 것은 호출부가 합니다.
 *   leader  (B1) — 동반 상승 업종에서 본인도 +2% ~ +22%
 *   laggard (B2) — 동반 상승 업종에서 아직 0% ~ +2% 미만 (순환매 가설)
 */
export function themePicks(
  bars: readonly Bar[],
  prevByCode: ReadonlyMap<string, Bar>,
  metaByCode: ReadonlyMap<string, StockMeta>,
  sectorOf: ReadonlyMap<string, Sectors>,
  level: SectorLevel,
  variant: "leader" | "laggard",
): Pick[] {
  const hot = hotSectors(bars, prevByCode, sectorOf, level);
  if (hot.size === 0) return [];
  const out: (Pick & { tradeValue: number })[] = [];
  for (const b of bars) {
    const g = sectorOf.get(b.code)?.[level];
    if (!g || !hot.has(g)) continue;
    const prev = prevByCode.get(b.code);
    if (!prev || prev.close <= 0) continue;
    const meta = metaByCode.get(b.code);
    if (!meta || meta.excludedByMaster) continue;
    if ((meta.marketCap ?? 0) < THEME_RULES.minMarketCap) continue;
    if (b.tradeValue < THEME_RULES.minTradeValue) continue;
    const chg = b.close / prev.close - 1;
    const ok = variant === "leader"
      ? chg >= THEME_RULES.leaderMinRate && chg <= THEME_RULES.maxChangeRate
      : chg >= 0 && chg < THEME_RULES.leaderMinRate;
    if (!ok) continue;
    out.push({ code: b.code, market: b.market, close: b.close, tradeValue: b.tradeValue });
  }
  return out
    .sort((a, b) => b.tradeValue - a.tradeValue)
    .map(({ code, market, close }) => ({ code, market, close }));
}
