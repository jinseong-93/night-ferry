// 단기 역추세(RSI(2)) 매매의 종목별 시뮬레이션. 장기 상승 중인 종목이 며칠 급하게 빠지면 사서 반등에 팝니다. 순수 함수라 테스트됩니다.
//
// 연구용입니다. 실전 경로(trading·swing)는 이 파일을 쓰지 않습니다.
// 미국 대형주에서 오래 알려진 패턴(Connors 류)을 출발값으로 둡니다. 판정은 전부 종가입니다.
import type { Bar } from "@/modules/backtest/engine";
import type { MaExit, MaTrade } from "@/modules/backtest/maBounce";

export type RsiParams = {
  /** RSI 길이(거래일) */
  rsiLen: number;
  /** RSI 가 이 값 아래로 내려간 날 신호 */
  entryBelow: number;
  /** 장기 추세선 길이. 종가가 이 선 위인 종목만 봅니다 */
  trendLen: number;
  /** 매수 시점. close: 신호일 종가 / nextOpen: 다음 날 시가 */
  entry: "close" | "nextOpen";
  /** 청산. sma: 종가가 exitLen 일선 위로 올라온 날 / rsi: RSI 가 exitRsi 를 넘은 날. 그날 종가에 팝니다 */
  exit: "sma" | "rsi";
  exitLen: number;
  exitRsi: number;
  /** 이만큼 들고 있으면 그날 종가에 정리(매수 다음 날부터 센 거래일 수) */
  maxHold: number;
  /** 손절 — 매수가 대비 하락폭. null 이면 손절 없음(고전 규칙). 종가로 보고 다음 날 시가에 팝니다 */
  stopPct: number | null;
  /** 20일 평균 거래대금 하한 */
  minAvgTradeValue: number;
  /** 시장 필터. 주면 신호일에 true 인 날만 삽니다 */
  marketOk?: (day: string) => boolean;
};

export const RSI_DEFAULTS: RsiParams = {
  rsiLen: 2, entryBelow: 10, trendLen: 200, entry: "close", exit: "sma", exitLen: 5, exitRsi: 70,
  maxHold: 10, stopPct: null, minAvgTradeValue: 5_000_000_000,
};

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
 * 와일더 RSI. 처음 n 개 변화의 단순 평균으로 시작해 (n−1)/n 로 지수 평활합니다. 값이 모자라면 NaN.
 * 내린 날이 하나도 없으면 100, 오른 날이 없으면 0 입니다.
 */
export function rsi(closes: readonly number[], n: number): number[] {
  const out: number[] = Array.from({ length: closes.length }, () => NaN);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    const g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= n) {
      gain += g / n;
      loss += l / n;
      if (i < n) continue;
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
    }
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

type Prepared = { n: number; c: number[]; r: number[]; trend: number[]; exitMa: number[]; tvAvg: number[]; first: number };

function prepare(bars: readonly Bar[], p: RsiParams): Prepared {
  const c = bars.map((b) => b.close);
  return {
    n: bars.length, c, r: rsi(c, p.rsiLen), trend: movingAvg(c, p.trendLen), exitMa: movingAvg(c, p.exitLen),
    tvAvg: movingAvg(bars.map((b) => b.tradeValue), 20), first: Math.max(p.trendLen, p.rsiLen, 20),
  };
}

/** i 일 신호 → 매수 → 청산. 매수할 수 없으면 null */
function tradeFrom(bars: readonly Bar[], x: Prepared, p: RsiParams, i: number): { trade: MaTrade; exitIndex: number } | null {
  const { n, c, r, exitMa } = x;
  const e = p.entry === "close" ? i : i + 1;
  if (e >= n) return null;
  const buyPrice = p.entry === "close" ? c[i]! : bars[e]!.open;
  if (!(buyPrice > 0)) return null;
  // 종가에 샀으면 판정은 다음 날부터, 시가에 샀으면 그날 종가부터 봅니다.
  const start = p.entry === "close" ? e + 1 : e;

  let exit: { k: number; price: number; reason: MaExit } | null = null;
  for (let k = start; k < n && !exit; k++) {
    const hold = k - start + 1;
    const up = p.exit === "sma" ? c[k]! > exitMa[k]! : r[k]! > p.exitRsi;
    if (up) { exit = { k, price: c[k]!, reason: "take" }; break; }
    if (p.stopPct !== null && c[k]! <= buyPrice * (1 - p.stopPct)) {
      const nx = bars[k + 1];
      exit = nx && nx.open > 0 ? { k: k + 1, price: nx.open, reason: "stop" } : { k, price: c[k]!, reason: "end" };
      break;
    }
    if (hold >= p.maxHold) { exit = { k, price: c[k]!, reason: "time" }; break; }
  }
  if (!exit) exit = { k: n - 1, price: c[n - 1]!, reason: "end" };

  return {
    trade: {
      code: bars[i]!.code, market: bars[i]!.market, signalDay: bars[i]!.tradeDay, buyDay: bars[e]!.tradeDay, buyPrice,
      sellDay: bars[exit.k]!.tradeDay, sellPrice: exit.price, reason: exit.reason, holdDays: Math.max(1, exit.k - start + 1),
    },
    exitIndex: exit.k,
  };
}

/**
 * 한 종목의 일봉(날짜 오름차순)으로 거래를 만듭니다. 한 번에 하나만 들고, 판 다음 날부터 다시 신호를 찾습니다.
 * 신호(i일 종가): 종가 > 장기선, RSI < entryBelow, 20일 평균 거래대금 ≥ 하한, 시장 필터 통과.
 */
export function simulateRsiReversion(bars: readonly Bar[], p: RsiParams = RSI_DEFAULTS): MaTrade[] {
  const x = prepare(bars, p);
  const trades: MaTrade[] = [];
  for (let i = x.first; i < x.n - 1; i++) {
    if (!(x.c[i]! > x.trend[i]!)) continue;
    if (!(x.r[i]! < p.entryBelow)) continue;
    if (!(x.tvAvg[i]! >= p.minAvgTradeValue)) continue;
    if (p.marketOk && !p.marketOk(bars[i]!.tradeDay)) continue;
    const t = tradeFrom(bars, x, p, i);
    if (!t) continue;
    trades.push(t.trade);
    i = t.exitIndex;
  }
  return trades;
}

/** 기준선 — 같은 종목에서 장기선 위인 아무 날이나 count 번 골라 같은 청산 규칙을 씁니다(RSI 를 보지 않음). */
export function randomRsiTrades(bars: readonly Bar[], count: number, p: RsiParams, rand: () => number): MaTrade[] {
  const x = prepare(bars, p);
  const pool: number[] = [];
  for (let i = x.first; i < x.n - 1; i++) {
    if (!(x.c[i]! > x.trend[i]!)) continue;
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

/**
 * 포트폴리오 시뮬레이션용 — 신호가 난 날마다 후보 하나(겹쳐도 됨). score 는 그날 RSI 로, 낮을수록 먼저 삽니다.
 * 이미 들고 있는 종목인지는 포트폴리오 쪽에서 거릅니다.
 */
export function rsiCandidates(bars: readonly Bar[], p: RsiParams = RSI_DEFAULTS): (MaTrade & { score: number; buyAtOpen: boolean })[] {
  const x = prepare(bars, p);
  const out: (MaTrade & { score: number; buyAtOpen: boolean })[] = [];
  for (let i = x.first; i < x.n - 1; i++) {
    if (!(x.c[i]! > x.trend[i]!)) continue;
    if (!(x.r[i]! < p.entryBelow)) continue;
    if (!(x.tvAvg[i]! >= p.minAvgTradeValue)) continue;
    if (p.marketOk && !p.marketOk(bars[i]!.tradeDay)) continue;
    const t = tradeFrom(bars, x, p, i);
    if (t) out.push({ ...t.trade, score: x.r[i]!, buyAtOpen: p.entry === "nextOpen" });
  }
  return out;
}
