// 이평선 눌림목 매매(20·60일선 아래로 빠졌다가 회복하면 매수 → 한방 익절 / 선 이탈 손절)의 종목별 시뮬레이션. 순수 함수라 테스트됩니다.
//
// 연구용입니다. 실전 경로(trading·swing)는 이 파일을 쓰지 않습니다.
// 판정은 전부 종가로 합니다. 장중 가격으로 손절하는 경우는 일봉으로 재현할 수 없어 다루지 않습니다.
import type { Bar } from "@/modules/backtest/engine";

export type TakeRule =
  /** 하루 상승률(전일 종가 대비)이 pct 이상인 날 종가에 판다 */
  | { kind: "day"; pct: number }
  /** 종가가 단기선보다 pct 이상 위(이격도)인 날 종가에 판다 */
  | { kind: "gap"; pct: number };

export type MaParams = {
  /** 단기·장기 이평선 길이(거래일) */
  short: number;
  long: number;
  /** 장기선이 이 기간 전보다 높아야 추세가 살아 있다고 봅니다 */
  trendLookback: number;
  /** 신호일 직전 이 기간 안에 이탈한 날이 있어야 "눌림"입니다 */
  dipLookback: number;
  /** 이탈로 볼 선. short 면 단기선 아래, long 이면 장기선 아래 */
  dipLine: "short" | "long";
  /** 신호일 거래량이 직전 단기 기간 평균의 몇 배 이상이어야 하나 */
  volMult: number;
  /** 단기 기간 평균 거래대금 하한(원) */
  minAvgTradeValue: number;
  /** 손절 — 매수가 대비 하락폭(0.04 = −4%) */
  stopPct: number;
  /** and: 종가가 단기선 아래이면서 하락폭 이상일 때 / or: 둘 중 하나만 돼도 / pct: 선과 상관없이 하락폭만 */
  stopMode: "and" | "or" | "pct";
  take: TakeRule;
  /** 이만큼 들고 있어도 익절·손절이 없으면 그날 종가에 정리(매수일 포함 거래일 수) */
  maxHold: number;
  /** 시장 필터. 주면 신호일에 true 인 날만 삽니다(예: 지수가 60일선 위). 없으면 거르지 않습니다 */
  marketOk?: (day: string) => boolean;
};

export const MA_DEFAULTS: MaParams = {
  short: 20,
  long: 60,
  trendLookback: 20,
  dipLookback: 10,
  dipLine: "short",
  volMult: 1,
  minAvgTradeValue: 5_000_000_000,
  stopPct: 0.04,
  stopMode: "and",
  take: { kind: "day", pct: 0.08 },
  maxHold: 30,
};

export type MaExit = "take" | "stop" | "time" | "end";

export type MaTrade = {
  code: string;
  market: Bar["market"];
  /** 신호를 확인한 날(종가 기준). 매수는 다음 거래일 시가입니다 */
  signalDay: string;
  buyDay: string;
  buyPrice: number;
  sellDay: string;
  sellPrice: number;
  reason: MaExit;
  /** 매수일 포함 보유 거래일 수 */
  holdDays: number;
};

/** 구간 합으로 이동평균. i 번째 값은 i 를 포함한 직전 n 개의 평균이고, 모자라면 NaN 입니다. */
function movingAvg(xs: readonly number[], n: number): number[] {
  const out: number[] = Array.from({ length: xs.length }, () => NaN);
  let sum = 0;
  for (let i = 0; i < xs.length; i++) {
    sum += xs[i]!;
    if (i >= n) sum -= xs[i - n]!;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * 한 종목의 일봉(날짜 오름차순)으로 거래를 만듭니다. 한 번에 하나만 들고, 판 다음 날부터 다시 신호를 찾습니다.
 *
 * 신호(i일 종가): 장기선이 위를 향하고, 직전 dipLookback 일 안에 이탈한 날이 있고,
 * 어제는 두 선 중 하나라도 아래였는데 오늘 종가가 두 선을 모두 넘었고, 거래량·거래대금이 기준 이상.
 * 매수는 i+1 일 시가. 이후 매일 종가로 익절 → 손절 → 시간 청산 순서로 봅니다.
 * 익절·시간 청산은 그날 종가, 손절은 다음 날 시가에 팝니다(종가를 보고 판단하므로).
 */
export function simulateMaBounce(bars: readonly Bar[], p: MaParams = MA_DEFAULTS): MaTrade[] {
  const x = prepare(bars, p);
  const { n, c, s, l, vAvg, tvAvg } = x;
  const above = (i: number) => c[i]! > s[i]! && c[i]! > l[i]!;
  const dipped = (j: number) => (p.dipLine === "short" ? c[j]! < s[j]! : c[j]! < l[j]!);

  const trades: MaTrade[] = [];
  for (let i = Math.max(x.first, 1); i < n - 1; i++) {
    if (!(l[i]! > l[i - p.trendLookback]!)) continue;
    if (!above(i) || above(i - 1)) continue;
    let dip = false;
    for (let j = i - p.dipLookback; j < i && !dip; j++) dip = dipped(j);
    if (!dip) continue;
    // 거래량은 신호일을 뺀 직전 평균과 비교합니다. 오늘을 넣으면 급증이 평균을 끌어올립니다.
    if (!(bars[i]!.volume >= p.volMult * vAvg[i - 1]!)) continue;
    if (!(tvAvg[i]! >= p.minAvgTradeValue)) continue;
    if (p.marketOk && !p.marketOk(bars[i]!.tradeDay)) continue;
    const t = tradeFrom(bars, x, p, i);
    if (!t) continue;
    trades.push(t.trade);
    i = t.exitIndex; // 판 날 다음부터 다시 봅니다
  }
  return trades;
}

/**
 * 기준선 — 같은 종목에서 아무 날이나 count 번 골라 같은 청산 규칙을 씁니다(눌림·회복 신호를 보지 않음).
 * 거래대금·시장 필터는 신호와 똑같이 적용해, 신호 덕분인지 그냥 그 종목·그 시기를 들고 있어서인지를 가릅니다.
 * rand 는 0 이상 1 미만을 돌려주는 함수입니다(씨앗을 고정해 다시 돌려도 같게).
 */
export function randomMaTrades(bars: readonly Bar[], count: number, p: MaParams, rand: () => number): MaTrade[] {
  const x = prepare(bars, p);
  const pool: number[] = [];
  for (let i = Math.max(x.first, 1); i < x.n - 1; i++) {
    if (!(x.tvAvg[i]! >= p.minAvgTradeValue)) continue;
    if (p.marketOk && !p.marketOk(bars[i]!.tradeDay)) continue;
    pool.push(i);
  }
  const out: MaTrade[] = [];
  for (let k = 0; k < count && pool.length > 0; k++) {
    const t = tradeFrom(bars, x, p, pool[Math.floor(rand() * pool.length)]!);
    if (t) out.push(t.trade);
  }
  return out;
}

type Prepared = { n: number; c: number[]; s: number[]; l: number[]; vAvg: number[]; tvAvg: number[]; first: number };

function prepare(bars: readonly Bar[], p: MaParams): Prepared {
  const c = bars.map((b) => b.close);
  return {
    n: bars.length, c, s: movingAvg(c, p.short), l: movingAvg(c, p.long),
    vAvg: movingAvg(bars.map((b) => b.volume), p.short), tvAvg: movingAvg(bars.map((b) => b.tradeValue), p.short),
    first: p.long - 1 + Math.max(p.trendLookback, p.dipLookback),
  };
}

/** i 일 신호 → i+1 일 시가 매수 → 청산. 시가가 없으면 null */
function tradeFrom(bars: readonly Bar[], x: Prepared, p: MaParams, i: number): { trade: MaTrade; exitIndex: number } | null {
  const { n, c, s } = x;
  const e = i + 1;
  const buyPrice = bars[e]?.open ?? 0;
  if (!(buyPrice > 0)) return null;

  let exit: { k: number; price: number; day: string; reason: MaExit } | null = null;
  for (let k = e; k < n && !exit; k++) {
    const hold = k - e + 1;
    const takeHit = p.take.kind === "day"
      ? k > 0 && c[k]! / c[k - 1]! - 1 >= p.take.pct
      : c[k]! / s[k]! - 1 >= p.take.pct;
    if (takeHit) { exit = { k, price: c[k]!, day: bars[k]!.tradeDay, reason: "take" }; break; }
    const below = c[k]! < s[k]!;
    const loss = c[k]! <= buyPrice * (1 - p.stopPct);
    const stopHit = p.stopMode === "and" ? below && loss : p.stopMode === "or" ? below || loss : loss;
    if (stopHit) {
      // 다음 날 시가가 없으면(데이터 끝) 그날 종가로 둡니다.
      const nx = bars[k + 1];
      exit = nx && nx.open > 0
        ? { k: k + 1, price: nx.open, day: nx.tradeDay, reason: "stop" }
        : { k, price: c[k]!, day: bars[k]!.tradeDay, reason: "end" };
      break;
    }
    if (hold >= p.maxHold) { exit = { k, price: c[k]!, day: bars[k]!.tradeDay, reason: "time" }; break; }
  }
  if (!exit) exit = { k: n - 1, price: c[n - 1]!, day: bars[n - 1]!.tradeDay, reason: "end" };

  return {
    trade: {
      code: bars[i]!.code, market: bars[i]!.market, signalDay: bars[i]!.tradeDay,
      buyDay: bars[e]!.tradeDay, buyPrice, sellDay: exit.day, sellPrice: exit.price,
      reason: exit.reason, holdDays: exit.k - e + 1,
    },
    exitIndex: exit.k,
  };
}
