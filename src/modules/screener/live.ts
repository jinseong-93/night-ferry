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
import { masterExcluded } from "@/modules/backtest/store";
import { fetchDayQuote, fetchTradeValueRank, toScreenInput, type RankedStock } from "@/modules/screener/kisAdapter";
import { loadPastOutcomes } from "@/modules/screener/outcomes";
import { loadParams, type ScreenParams } from "@/modules/screener/params";
import { assignTradeValueRank, passesBase, screenOne } from "@/modules/screener/rules";
import { saveCandidates } from "@/modules/screener/store";
import type { ScreenResult } from "@/modules/screener/types";

/**
 * 2단계 조회 상한. 1차를 통과한 종목이 이보다 많으면 거래대금 순으로 자릅니다.
 *
 * 처음에 40 으로 뒀는데 2년치로 재 보니 **485일 중 225일(46%)에서 잘렸습니다.**
 * 1차 통과가 하루 평균 42.4개, 상위 1% 날은 106개, 최대 153개입니다.
 * 게다가 자르는 기준이 거래대금인데 후보의 거래대금 순위 중앙값이 125위라
 * **잘리는 쪽에 후보가 몰립니다.**
 *
 * 160 이면 2년 중 잘리는 날이 없습니다. 호출 비용은 160회 × 250ms = 약 40초로
 * 라우트 제한(300초) 안에 넉넉히 들어옵니다.
 */
const MAX_DETAIL_CALLS = 160;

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
  /**
   * 기본 조건(passesBase)을 통과한 전부. 상세 조회 상한과 무관합니다.
   * 과거 이력 표에 쌓는 대상이며, 백테스트와 같은 정의여야 합니다.
   */
  basePassers: { symbol: string; market: Market; close: number }[];
  /** 기본 조건은 통과했고 규칙 하나로만 떨어진 종목. 매수하지 않고 보여 주기·채점용입니다 */
  nearMisses: NearMiss[];
};

export type NearMiss = { symbol: string; name: string; rule: string; reason: string };

/**
 * 아깝게 떨어진 후보. 기본 조건 통과 + 탈락 규칙이 딱 하나인 종목을 거래대금 순으로.
 * 기본 조건을 통과했으니 다음 날 결과가 next_day_outcome 에 쌓여 주간 리포트가 채점할 수 있습니다.
 */
export function pickNearMisses(
  results: readonly ScreenResult[],
  baseCodes: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
  limit = 3,
): NearMiss[] {
  return results
    .filter((r) => !r.passed && r.failed.length === 1 && baseCodes.has(r.code))
    .sort((a, b) => b.metrics.tradeValue - a.metrics.tradeValue)
    .slice(0, limit)
    .map((r) => ({ symbol: r.code, name: names.get(r.code) ?? r.code, rule: r.failed[0]!, reason: r.reasons[0]! }));
}

type StockRow = { code: string; name: string; market: string; excluded: boolean };

/**
 * stocks 마스터에서 시장 구분과 하드 제외 여부를 읽습니다.
 * 제외 식은 백테스트와 공유합니다(masterExcluded). 두 벌로 두면 어긋납니다.
 */
async function loadMaster(codes: readonly string[]): Promise<Map<string, StockRow>> {
  if (codes.length === 0) return new Map();
  const sql = db();
  const rows = await sql<StockRow[]>`
    select code, name, market, ${masterExcluded(sql)} as excluded
    from stocks where code in ${sql([...codes])}
  `;
  return new Map(rows.map((r) => [r.code, r]));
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
  /**
   * 그날 종목별 공시 제목.
   *
   * `null` 은 "공시를 확인하지 못했다"이고 악재 규칙이 건너뜁니다.
   * 빈 Map 은 "확인했고 공시가 없다"입니다. 둘을 구분해야 합니다 —
   * 확인 못 한 것을 "없음"으로 처리하면 악재 종목을 그냥 삽니다.
   */
  disclosures: ReadonlyMap<string, readonly string[]> | null;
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
  const past = await loadPastOutcomes(codes);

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
      // 공시를 확인했는데 이 종목 것이 없으면 빈 배열입니다.
      // undefined 로 넘기면 규칙이 "모른다"로 보고 건너뜁니다.
      disclosureTitles: opts.disclosures ? (opts.disclosures.get(s.code) ?? []) : undefined,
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

  const names = new Map(ranked.map((r) => [r.code, r.name]));
  await saveCandidates(opts.krxDay, results, names);

  return {
    fetched: ranked.length,
    detailed: targets.length,
    passed,
    results,
    basePassers: base.map((s2) => ({
      symbol: s2.code,
      market: marketOf(master.get(s2.code)?.market),
      close: s2.close,
    })),
    nearMisses: pickNearMisses(results, new Set(base.map((b) => b.code)), names),
  };
}
