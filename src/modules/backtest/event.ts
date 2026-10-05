// 두 번째 바구니 A — 호재 공시 종가매매의 종목 선정. 연구 단계라 실전에 연결되어 있지 않습니다.
//
// D1 은 가격·거래량 모양으로 고르고, A 는 "그날 호재 공시가 있었나"로 고릅니다.
// 규칙과 통과 기준은 결과를 보기 전에 정했습니다(context-notes 2026-10-05).
import type { Bar, Pick } from "@/modules/backtest/engine";
import { classifyReason } from "@/modules/briefing/reason";
import type { StockMeta } from "@/modules/screener/backtestAdapter";

export const EVENT_RULES = {
  /** 시가총액 하한(억원). D1 과 같은 유동성 바닥입니다. */
  minMarketCap: 1_000,
  /** 거래대금 하한(원). D1 과 같습니다. */
  minTradeValue: 10_000_000_000,
  /** 상승률 하한. 떨어진 종목만 뺍니다. D1(+2%)보다 느슨합니다. */
  minChangeRate: 0,
  /** 상승률 상한(이하). D1 과 같은 비교(`>` 면 제외)입니다. 상한가(+30%)는 살 수 없습니다. */
  maxChangeRate: 0.22,
} as const;

/**
 * 하루치 후보. 거래대금이 큰 순서로 돌려줍니다. 자리 수만큼 자르는 것은 호출부가 합니다.
 *
 * `titles` 는 판정에 쓸 공시 제목입니다. 당일 공시를 넣을지 전 거래일 공시를 넣을지는
 * 호출부가 정합니다 — 당일 공시는 장 마감 뒤 공시가 섞여 실제보다 좋게 나옵니다.
 */
export function eventPicks(
  bars: readonly Bar[],
  prevByCode: ReadonlyMap<string, Bar>,
  metaByCode: ReadonlyMap<string, StockMeta>,
  titles: ReadonlyMap<string, readonly string[]>,
): Pick[] {
  const out: (Pick & { tradeValue: number })[] = [];
  for (const b of bars) {
    const prev = prevByCode.get(b.code);
    if (!prev || prev.close <= 0) continue;
    const meta = metaByCode.get(b.code);
    if (!meta || meta.excludedByMaster) continue;
    if ((meta.marketCap ?? 0) < EVENT_RULES.minMarketCap) continue;
    if (b.tradeValue < EVENT_RULES.minTradeValue) continue;
    const chg = b.close / prev.close - 1;
    if (chg < EVENT_RULES.minChangeRate || chg > EVENT_RULES.maxChangeRate) continue;
    const t = titles.get(b.code);
    if (!t || classifyReason(t).kind !== "호재") continue;
    out.push({ code: b.code, market: b.market, close: b.close, tradeValue: b.tradeValue });
  }
  return out
    .sort((a, b) => b.tradeValue - a.tradeValue)
    .map(({ code, market, close }) => ({ code, market, close }));
}
