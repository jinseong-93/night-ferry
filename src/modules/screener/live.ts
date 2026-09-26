// 실시간 스크리닝 파이프라인. 15:00~15:30 구간에 한 번 돕니다.
//
// ⚠️ 미검증입니다. kisAdapter 와 같은 이유(작성일이 휴장일)로 실제 응답을
//    확인하지 못했습니다. 첫 거래일에 DRY_RUN=true 로 돌려 결과를 보세요.
//
// 호출 수를 줄이려고 두 단계로 나눕니다.
//   1. 거래량순위 1회 — 200종목의 종가·상승률·거래량·거래대금·상장주식수
//   2. 1차를 통과한 종목만 현재가 조회 — 시가·고가·저가
//
// 2단계를 생략하면 시가·고가·저가가 없어 2차 선별 세 규칙이 전부 건너뛰고
// 승률이 백테스트(63%)가 아니라 1차만 돌린 수준(47%)으로 떨어집니다.
import { db } from "@/lib/db";
import type { Market } from "@/modules/backtest/cost";
import { loadDisclosureTitles } from "@/modules/briefing";
import { fetchDayQuote, fetchTradeValueRank, toScreenInput, type RankedStock } from "@/modules/screener/kisAdapter";
import { loadParams, type ScreenParams } from "@/modules/screener/params";
import { assignTradeValueRank, passesBase, screenOne } from "@/modules/screener/rules";
import { saveCandidates } from "@/modules/screener/store";
import type { ScreenResult } from "@/modules/screener/types";

/** 2단계 조회 상한. 1차를 통과한 종목이 이보다 많으면 거래대금 순으로 자릅니다. */
const MAX_DETAIL_CALLS = 40;

export type LiveCandidate = {
  symbol: string;
  name: string;
  market: Market;
  close: number;
  reason: string;
};

export type LiveScreenResult = {
  /** 순위 응답으로 받은 종목 수 */
  fetched: number;
  /** 1차(기본 조건)를 통과해 상세 조회한 종목 수 */
  detailed: number;
  passed: LiveCandidate[];
  results: ScreenResult[];
};

type StockRow = { code: string; name: string; market: string; excluded: boolean };

/** stocks 마스터에서 시장 구분과 하드 제외 여부를 읽습니다. */
async function loadMaster(codes: readonly string[]): Promise<Map<string, StockRow>> {
  if (codes.length === 0) return new Map();
  const sql = db();
  const rows = await sql<StockRow[]>`
    select code, name, market,
           (group_code <> 'ST' or is_preferred or is_spac or is_managed
            or is_alert or is_warning or is_suspended or is_liquidation) as excluded
    from stocks where code in ${sql([...codes])}
  `;
  return new Map(rows.map((r) => [r.code, r]));
}

/**
 * 종목별 과거 유사 상황 성과.
 * 백테스트에서는 그 시점까지 쌓인 값을 넣었습니다. 실시간은 next_day_outcome 을 읽습니다.
 *
 * ⚠️ 이 표는 운영을 시작해야 쌓입니다. 처음에는 비어 있어 "과거 이력" 규칙이
 *    건너뛰어집니다(규칙이 막는 게 아니라 판정을 포기합니다). 승률이 백테스트보다
 *    낮게 나오는 초기 구간이 생깁니다. docs/DECISIONS.md D1 참고.
 */
async function loadPastOutcomes(codes: readonly string[]): Promise<Map<string, number[]>> {
  if (codes.length === 0) return new Map();
  const sql = db();
  const rows = await sql<{ symbol: string; ret: number }[]>`
    select symbol, (open_price - close_price) / close_price as ret
    from next_day_outcome
    where symbol in ${sql([...codes])}
      and close_price > 0 and open_price is not null
    order by krx_day
  `;
  const map = new Map<string, number[]>();
  for (const r of rows) {
    const list = map.get(r.symbol);
    if (list) list.push(Number(r.ret));
    else map.set(r.symbol, [Number(r.ret)]);
  }
  return map;
}

const marketOf = (v: string | undefined): Market => (v === "KOSPI" ? "KOSPI" : "KOSDAQ");

/** 통과 이유 한 줄. 텔레그램에 그대로 실립니다. */
function describe(r: ScreenResult, s: RankedStock): string {
  const m = r.metrics;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const parts = [
    `+${pct(m.changeRate)}`,
    `거래대금 ${Math.round(m.tradeValue / 100_000_000).toLocaleString()}억`,
    `거래량 ${m.volumeRatio.toFixed(1)}배`,
    `순위 ${s.rank}위`,
  ];
  if (m.pastCount > 0 && m.pastAvg !== null) {
    parts.push(`과거 ${m.pastCount}회 평균 ${m.pastAvg >= 0 ? "+" : ""}${pct(m.pastAvg)}`);
  }
  return parts.join(" · ");
}

/**
 * 오늘 후보를 뽑습니다. 주문은 내지 않습니다 — 목록만 돌려줍니다.
 * 결과는 candidates 표에 전부 저장합니다(탈락 사유 포함). 나중에 깔때기를 봐야 하기 때문입니다.
 */
export async function runLiveScreen(opts: {
  krxDay: string;
  params?: ScreenParams;
}): Promise<LiveScreenResult> {
  const params = opts.params ?? (await loadParams());

  const ranked = assignTradeValueRank(await fetchTradeValueRank());
  const master = await loadMaster(ranked.map((r) => r.code));

  // ── 1차: 순위 응답만으로 판정 ──
  // 시총은 상장주식수 × 종가로 계산합니다(억원). 마스터에 없는 종목은 제외로 봅니다.
  const base = ranked.filter((s) => {
    const meta = master.get(s.code);
    const input = toScreenInput(s, marketOf(meta?.market), {
      marketCap: s.listedShares > 0 ? (s.listedShares * s.close) / 100_000_000 : null,
    }, meta?.excluded ?? true);
    return passesBase(input, params);
  });

  const targets = base
    .slice()
    .sort((a, b) => b.tradeValue - a.tradeValue)
    .slice(0, MAX_DETAIL_CALLS);

  // ── 2차: 살아남은 종목만 상세 조회 ──
  const codes = targets.map((t) => t.code);
  const [titles, past] = await Promise.all([
    loadDisclosureTitles(opts.krxDay, opts.krxDay),
    loadPastOutcomes(codes),
  ]);
  const todayTitles = titles.get(opts.krxDay);

  const results: ScreenResult[] = [];
  const passed: LiveCandidate[] = [];

  for (const s of targets) {
    const meta = master.get(s.code);
    // 한 종목 조회가 실패해도 나머지는 계속합니다. 다만 그 종목은 버립니다 —
    // 시가·고가·저가 없이 통과시키면 2차 선별을 건너뛴 채 사는 셈이 됩니다.
    let quote;
    try {
      quote = await fetchDayQuote(s.code);
    } catch {
      continue;
    }

    const input = toScreenInput(s, marketOf(meta?.market), {
      open: quote.open,
      high: quote.high,
      low: quote.low,
      prevClose: quote.prevClose,
      marketCap: quote.marketCap,
      disclosureTitles: todayTitles?.get(s.code),
      pastOutcomes: past.get(s.code),
    }, meta?.excluded ?? true);

    const r = screenOne(input, params, { collectAll: true });
    results.push(r);
    if (r.passed) {
      passed.push({
        symbol: s.code,
        name: meta?.name ?? s.name,
        market: marketOf(meta?.market),
        close: s.close,
        reason: describe(r, s),
      });
    }
  }

  await saveCandidates(opts.krxDay, results, new Map(ranked.map((r) => [r.code, r.name])));

  return { fetched: ranked.length, detailed: targets.length, passed, results };
}
