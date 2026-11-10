// 이평선 눌림목 "지금 상태" 스캔(연구·관찰용). 최근 20일선 아래로 빠졌다가 20·60일선 위로 돌아와, 선 근처에서 잠잠하게 버티는 종목을 고릅니다.
//
// 매매 신호가 아닙니다. 2026-11 백테스트에서 이 모양은 무작위 진입보다 낫지 않았습니다(docs/RESEARCH_NOTES.md 마지막 절).
// 차트 모양으로 종목을 추려 보는 목록입니다. 판정은 마지막 일봉 종가 기준입니다.
import type { Bar } from "@/modules/backtest/engine";

export type ScanParams = {
  short: number;
  long: number;
  /** 장기선이 이 기간 전보다 높아야 상승 추세 */
  trendLookback: number;
  /** 최근 이 기간 안(오늘 제외)에 단기선 아래로 마감한 날이 있어야 "내려갔다 온" 종목 */
  dipLookback: number;
  /** 오늘 등락 절대값 상한 */
  maxDayMove: number;
  /** 최근 5거래일 등락 절대값 상한 */
  maxFiveDayMove: number;
  /** 종가가 단기선보다 이만큼 이상 위면 이미 떠난 것으로 봅니다 */
  maxAboveShort: number;
  /** 단기 기간 평균 거래대금 하한 */
  minAvgTradeValue: number;
};

export const SCAN_DEFAULTS: ScanParams = {
  short: 20, long: 60, trendLookback: 20, dipLookback: 10,
  maxDayMove: 0.03, maxFiveDayMove: 0.08, maxAboveShort: 0.05, minAvgTradeValue: 20_000_000,
};

export type ScanHit = {
  code: string;
  day: string;
  close: number;
  dayMove: number;
  fiveDayMove: number;
  /** 종가 ÷ 단기선 − 1 */
  aboveShort: number;
  aboveLong: number;
  /** 최근 이탈 구간의 가장 낮은 종가가 그날 단기선보다 얼마나 아래였나(음수) */
  deepestDip: number;
  /** 두 선 위로 돌아온 지 며칠째인가(돌아온 날이 1) */
  daysSinceRecover: number;
  avgTradeValue: number;
};

const avgAt = (xs: readonly number[], end: number, n: number) => {
  if (end - n + 1 < 0) return NaN;
  let s = 0;
  for (let i = end - n + 1; i <= end; i++) s += xs[i]!;
  return s / n;
};

/** 마지막 일봉 기준으로 조건을 모두 만족하면 정보를, 아니면 null 을 돌려줍니다. bars 는 날짜 오름차순입니다. */
export function scanMaHold(bars: readonly Bar[], p: ScanParams = SCAN_DEFAULTS): ScanHit | null {
  const n = bars.length;
  const t = n - 1;
  if (t < p.long - 1 + Math.max(p.trendLookback, p.dipLookback, 5)) return null;
  const c = bars.map((b) => b.close);
  const s = (i: number) => avgAt(c, i, p.short);
  const l = (i: number) => avgAt(c, i, p.long);
  const above = (i: number) => c[i]! > s(i) && c[i]! > l(i);

  if (!(l(t) > l(t - p.trendLookback))) return null;
  if (!above(t)) return null;

  let deepestDip = 0;
  let lastDip = -1;
  for (let j = t - p.dipLookback; j < t; j++) {
    const gap = c[j]! / s(j) - 1;
    if (gap < 0) {
      lastDip = j;
      deepestDip = Math.min(deepestDip, gap);
    }
  }
  if (lastDip < 0) return null;

  const dayMove = c[t]! / c[t - 1]! - 1;
  const fiveDayMove = c[t]! / c[t - 5]! - 1;
  const aboveShort = c[t]! / s(t) - 1;
  if (Math.abs(dayMove) > p.maxDayMove) return null;
  if (Math.abs(fiveDayMove) > p.maxFiveDayMove) return null;
  if (aboveShort > p.maxAboveShort) return null;

  const avgTradeValue = avgAt(bars.map((b) => b.tradeValue), t, p.short);
  if (!(avgTradeValue >= p.minAvgTradeValue)) return null;

  // 마지막 이탈 뒤로 두 선 위에 처음 올라온 날부터 셉니다.
  let recover = t;
  for (let k = t; k > lastDip; k--) {
    if (!above(k)) break;
    recover = k;
  }
  return {
    code: bars[t]!.code, day: bars[t]!.tradeDay, close: c[t]!, dayMove, fiveDayMove, aboveShort,
    aboveLong: c[t]! / l(t) - 1, deepestDip, daysSinceRecover: t - recover + 1, avgTradeValue,
  };
}
