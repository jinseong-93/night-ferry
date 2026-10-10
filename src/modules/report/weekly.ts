// 주간 실전 점검 리포트의 계산과 문안. 순수 함수라 테스트됩니다. 데이터는 report/data.ts 가 모읍니다.
//
// 순수익은 백테스트와 같은 settle()(비용 포함)로 냅니다. 같은 자로 재야 기대치와 비교할 수 있습니다.
// 멈추는 기준은 미리 정해 둔 값이고(context-notes 2026-10-08), 리포트는 알리기만 합니다. 자동으로 멈추지 않습니다.
import { settle, type Market } from "@/modules/backtest/cost";

/** D1 실거래 한 건. 매도가가 없으면 아직 안 팔렸거나 체결가를 못 받은 것입니다. */
export type D1Trade = {
  buyDay: string; symbol: string; market: Market;
  buyPrice: number; sellPrice: number | null;
  /**
   * 매수 체결가를 못 받아 그날 종가로 채웠는가. 시간외 종가 매수는 정의상 종가에 체결되지만
   * 체결 조회에 안 잡히는 경우가 있습니다(2026-09-30 동진쎄미켐). 매수 슬리피지 계산에서는 뺍니다 — 넣으면 항상 0 입니다.
   */
  buyEstimated?: boolean;
  /** 그날 종가 / 다음 날 시가 — 백테스트가 가정한 매수·매도가 */
  close: number | null; nextOpen: number | null;
};

/** 스크리닝 종목 하나의 다음 날 결과. failed 가 null 이면 규칙 이름을 기록하기 전 데이터입니다. */
export type ScoredCandidate = { krxDay: string; passed: boolean; failed: string[] | null; netReturn: number };

export type SwingClosed = { symbol: string; market: Market; buyPrice: number; sellPrice: number; soldDay: string; reason: string };

/** 건너뛰거나 만료된 테마 추천을 샀다면. 5거래일째 종가 기준 단순 비교(손절·목표 무시). null 이면 아직 5일이 안 됐거나 매수가에 안 닿음 */
export type SwingShadow = { symbol: string; response: string; netReturn: number | null };

export const STOP_RULES = {
  /** D1 — 이만큼 쌓였는데 평균 슬리피지가 이 값보다 나쁘면 */
  d1SlipTrades: 30, d1SlipBps: 20,
  /** D1 — 이만큼 쌓였는데 평균 순수익이 0 이하면 */
  d1AvgTrades: 60,
  /** 테마 스윙 — 청산이 이만큼 쌓였는데 평균 < 0 이고 건너뛴 추천도 평균 < 0 이면 */
  swingTrades: 40,
} as const;

/** 백테스트 기대치(STRATEGY.md) — 거래당 순수익 0.2~0.3% */
export const D1_EXPECT = { low: 0.002, high: 0.003 } as const;

const avg = (xs: readonly number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);

export function d1Stats(trades: readonly D1Trade[]) {
  const done = trades.filter((t) => t.sellPrice !== null && t.sellPrice > 0);
  const nets = done.map((t) => settle({ buyPrice: t.buyPrice, sellPrice: t.sellPrice!, qty: 1, market: t.market }).netReturn);
  // 슬리피지는 백테스트 가정가 대비 불리한 쪽을 양수로. 매수는 종가보다 비싸게, 매도는 시가보다 싸게 산 만큼입니다.
  const buySlip = done.filter((t) => t.close && !t.buyEstimated).map((t) => t.buyPrice / t.close! - 1);
  const sellSlip = done.filter((t) => t.nextOpen).map((t) => 1 - t.sellPrice! / t.nextOpen!);
  const totalSlip = done.filter((t) => t.close && t.nextOpen && !t.buyEstimated).map((t) => (t.buyPrice / t.close! - 1) + (1 - t.sellPrice! / t.nextOpen!));
  return {
    count: done.length,
    open: trades.length - done.length,
    estimated: done.filter((t) => t.buyEstimated).length,
    win: done.length ? nets.filter((n) => n > 0).length / done.length : null,
    avg: avg(nets),
    sum: nets.reduce((a, x) => a + x, 0),
    buySlip: avg(buySlip),
    sellSlip: avg(sellSlip),
    totalSlip: avg(totalSlip),
  };
}

/** 규칙 채점. 추천(통과) / 규칙 하나로만 탈락(규칙별) / 기본 조건 통과 전체의 다음 날 평균 순수익. */
export function ruleScores(rows: readonly ScoredCandidate[]) {
  const by = new Map<string, number[]>();
  for (const r of rows) {
    if (r.passed || !r.failed || r.failed.length !== 1) continue;
    const k = r.failed[0]!;
    by.set(k, [...(by.get(k) ?? []), r.netReturn]);
  }
  const passed = rows.filter((r) => r.passed).map((r) => r.netReturn);
  return {
    passed: { n: passed.length, avg: avg(passed) },
    all: { n: rows.length, avg: avg(rows.map((r) => r.netReturn)) },
    byRule: [...by].map(([rule, xs]) => ({ rule, n: xs.length, avg: avg(xs)! })).sort((a, b) => b.n - a.n),
  };
}

export function swingStats(closed: readonly SwingClosed[], shadows: readonly SwingShadow[]) {
  const nets = closed.map((c) => settle({ buyPrice: c.buyPrice, sellPrice: c.sellPrice, qty: 1, market: c.market }).netReturn);
  const shadowNets = shadows.filter((s) => s.netReturn !== null).map((s) => s.netReturn!);
  return {
    count: closed.length,
    win: closed.length ? nets.filter((n) => n > 0).length / closed.length : null,
    avg: avg(nets),
    shadow: { n: shadowNets.length, pending: shadows.length - shadowNets.length, avg: avg(shadowNets) },
  };
}

/** 미리 정한 멈추는 기준에 걸렸는지. 걸린 것만 문장으로 돌려줍니다. */
export function stopWarnings(d1: ReturnType<typeof d1Stats>, swing: ReturnType<typeof swingStats>): string[] {
  const S = STOP_RULES;
  const out: string[] = [];
  if (d1.count >= S.d1SlipTrades && d1.totalSlip !== null && d1.totalSlip * 10_000 > S.d1SlipBps) {
    out.push(`D1 ${d1.count}건 · 평균 슬리피지 ${(d1.totalSlip * 10_000).toFixed(0)}bp > ${S.d1SlipBps}bp — 백테스트 수익이 실전에서 사라지고 있습니다`);
  }
  if (d1.count >= S.d1AvgTrades && d1.avg !== null && d1.avg <= 0) {
    out.push(`D1 ${d1.count}건 · 평균 순수익 ${pct(d1.avg)} ≤ 0 — 미리 정한 중단 기준입니다`);
  }
  if (swing.count >= S.swingTrades && swing.avg !== null && swing.avg < 0 && swing.shadow.avg !== null && swing.shadow.avg < 0) {
    out.push(`테마 스윙 ${swing.count}건 · 평균 ${pct(swing.avg)} < 0, 건너뛴 추천도 ${pct(swing.shadow.avg)} — LLM 테마 판단에 우위가 없다는 기준입니다`);
  }
  return out;
}

const pct = (v: number | null) => (v === null ? "-" : `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(2)}%`);
const bp = (v: number | null) => (v === null ? "-" : `${(v * 10_000).toFixed(0)}bp`);
const share = (v: number | null) => (v === null ? "-" : `${Math.round(v * 100)}%`);

export function weeklyMessage(opts: {
  weekLabel: string;
  d1All: readonly D1Trade[];
  d1Week: readonly D1Trade[];
  scores: ReadonlyArray<ScoredCandidate>;
  scoreSince: string;
  swingClosed: readonly SwingClosed[];
  swingWeek: readonly SwingClosed[];
  shadows: readonly SwingShadow[];
}): string {
  const all = d1Stats(opts.d1All);
  const week = d1Stats(opts.d1Week);
  const rs = ruleScores(opts.scores);
  const sw = swingStats(opts.swingClosed, opts.shadows);
  const swWeek = swingStats(opts.swingWeek, []);
  const warn = stopWarnings(all, sw);

  const L = [`📊 주간 실전 점검 (${opts.weekLabel})`];
  if (warn.length > 0) {
    L.push("", "🚨 미리 정한 기준에 걸렸습니다");
    for (const w of warn) L.push(`- ${w}`);
  }

  L.push("", "[종가매매 D1]");
  L.push(`이번 주 ${week.count}건 · 평균 ${pct(week.avg)} · 승률 ${share(week.win)}`);
  L.push(`누적 ${all.count}건 · 평균 ${pct(all.avg)} · 합계 ${pct(all.count ? all.sum : null)} (기대 ${pct(D1_EXPECT.low)}~${pct(D1_EXPECT.high)})`);
  L.push(`슬리피지 매수 ${bp(all.buySlip)} · 매도 ${bp(all.sellSlip)} · 합 ${bp(all.totalSlip)} (본전 여유 약 35bp)`);
  if (all.estimated > 0) L.push(`매수 체결가를 못 받아 종가로 채운 거래 ${all.estimated}건 (매수 슬리피지에서 뺌)`);
  if (all.open > 0) L.push(`체결가를 아직 모르는 거래 ${all.open}건`);

  L.push("", `[D1 규칙 채점 — ${opts.scoreSince} 부터, 다음 날 순수익]`);
  L.push(`추천(전 조건 통과) ${rs.passed.n}건 ${pct(rs.passed.avg)} · 기본 조건 통과 전체 ${rs.all.n}건 ${pct(rs.all.avg)}`);
  if (rs.byRule.length === 0) L.push("규칙 하나로만 떨어진 종목 — 아직 없음");
  for (const r of rs.byRule) L.push(`- "${r.rule}" 조건 하나로 탈락 ${r.n}건 ${pct(r.avg)}${r.avg < 0 ? " ✓ 손실을 막음" : " · 놓친 이익"}`);
  L.push("표본이 적을 때는 방향만 보세요. 수십 건이 쌓여야 판단할 수 있습니다.");

  L.push("", "[테마 스윙]");
  L.push(`이번 주 청산 ${swWeek.count}건 · 평균 ${pct(swWeek.avg)}`);
  L.push(`누적 ${sw.count}건 · 평균 ${pct(sw.avg)} · 승률 ${share(sw.win)}`);
  L.push(`건너뛴·만료 추천을 샀다면 ${sw.shadow.n}건 ${pct(sw.shadow.avg)}${sw.shadow.pending ? ` (5거래일 전 ${sw.shadow.pending}건)` : ""} — 5거래일째 종가 단순 비교`);

  L.push("", "손익은 비용(수수료·세금) 포함, 체결가 기준입니다.");
  return L.join("\n");
}

/**
 * 건너뛴 추천을 샀다면. 추천일(1일째) 저가가 매수 상한 이하였으면 min(시가, 상한)에 샀다고 보고,
 * 5거래일째 종가에 판 것으로 봅니다. 손절·목표는 무시한 단순 비교입니다. 5일이 안 됐거나 상한에 안 닿았으면 null.
 */
export function shadowReturn(buyHigh: number, bars: readonly { open: number; low: number; close: number }[], market: Market, holdDays = 5): number | null {
  const first = bars[0];
  const last = bars[holdDays - 1];
  if (!first || !last || first.low > buyHigh) return null;
  const entry = Math.min(first.open, buyHigh);
  return settle({ buyPrice: entry, sellPrice: last.close, qty: 1, market }).netReturn;
}
