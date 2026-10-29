// 주간 리포트에 넣을 데이터를 운영 DB 와 KIS 일봉에서 모읍니다. 계산은 report/weekly.ts 가 합니다.
//
// 조회만 합니다. 주문·설정을 바꾸지 않습니다.
import { asJson, db } from "@/lib/db";
import type { Market } from "@/modules/backtest/cost";
import { fetchDailyPrices } from "@/modules/backtest/prices";
import { addDays } from "@/modules/calendar/date";
import { shadowReturn, type D1Trade, type ScoredCandidate, type SwingClosed, type SwingShadow } from "@/modules/report/weekly";

const mkt = (m: string | null): Market => (m === "KOSPI" ? "KOSPI" : "KOSDAQ");
const num = (v: string | number | null) => (v === null ? null : Number(v));

/**
 * D1 실거래(잠금 해제 후 실제로 나간 매수). 매도가는 그 종목의 다음 매도 체결가입니다.
 * 종가·다음 날 시가는 next_day_outcome 에서 — 백테스트가 가정한 가격이라 슬리피지 기준이 됩니다.
 */
export async function loadD1Trades(): Promise<D1Trade[]> {
  const rows = await db()<{
    buy_day: string; symbol: string; market: string | null; buy_price: string | null;
    sell_price: string | null; close_price: string | null; open_price: string | null;
  }[]>`
    select to_char(b.krx_day, 'YYYY-MM-DD') as buy_day, b.symbol, s.market, b.filled_price as buy_price,
           (select x.filled_price from orders x
             where x.symbol = b.symbol and x.side = 'sell' and x.status = 'sent' and x.dry_run = false
               and x.krx_day > b.krx_day and x.filled_price is not null
             order by x.krx_day limit 1) as sell_price,
           o.close_price, o.open_price
    from orders b
    left join stocks s on s.code = b.symbol
    left join next_day_outcome o on o.krx_day = b.krx_day and o.symbol = b.symbol
    where b.side = 'buy' and b.status = 'sent' and b.dry_run = false
      and coalesce(b.filled_qty, -1) <> 0  -- 매도 때 보유가 없던 매수(미체결)는 거래가 아닙니다
      and (b.filled_price is not null or o.close_price is not null)
    order by b.krx_day
  `;
  // 매수 체결가가 비면 그날 종가로 채웁니다. 시간외 종가 매수는 종가에 체결되지만 체결 조회에 안 잡히는 경우가 있습니다.
  return rows.map((r) => ({
    buyDay: r.buy_day, symbol: r.symbol, market: mkt(r.market),
    buyPrice: Number(r.buy_price ?? r.close_price), sellPrice: num(r.sell_price),
    close: num(r.close_price), nextOpen: num(r.open_price),
    buyEstimated: r.buy_price === null,
  }));
}

/** 스크리닝 종목의 다음 날 순수익. 기본 조건을 통과한 종목만 next_day_outcome 에 있습니다. */
export async function loadScoredCandidates(fromDay: string): Promise<ScoredCandidate[]> {
  const rows = await db()<{ d: string; passed: boolean; metrics: unknown; net_return: string }[]>`
    select to_char(c.krx_day, 'YYYY-MM-DD') as d, (c.excluded_by is null) as passed, c.metrics, o.net_return
    from candidates c join next_day_outcome o on o.krx_day = c.krx_day and o.symbol = c.symbol
    where c.krx_day >= ${fromDay} and o.net_return is not null
  `;
  return rows.map((r) => {
    const failed = asJson<{ failed?: string[] }>(r.metrics)?.failed;
    return { krxDay: r.d, passed: r.passed, failed: Array.isArray(failed) ? failed : null, netReturn: Number(r.net_return) };
  });
}

/** 규칙 이름을 처음 기록한 날. 채점 기간의 시작으로 씁니다. 아직 없으면 null. */
export async function firstScoredDay(): Promise<string | null> {
  const rows = await db()<{ d: string | null }[]>`
    select to_char(min(krx_day), 'YYYY-MM-DD') as d from candidates where metrics ? 'failed'
  `;
  return rows[0]?.d ?? null;
}

export async function loadSwingClosed(): Promise<SwingClosed[]> {
  const rows = await db()<{ symbol: string; market: string | null; buy_price: number; sell_price: number; sold_day: string; sell_reason: string | null }[]>`
    select p.symbol, s.market, p.buy_price, p.sell_price, to_char(p.sold_day, 'YYYY-MM-DD') as sold_day, p.sell_reason
    from swing_positions p left join stocks s on s.code = p.symbol
    where p.status = 'closed' and p.buy_price is not null and p.sell_price is not null
    order by p.sold_day
  `;
  return rows.map((r) => ({ symbol: r.symbol, market: mkt(r.market), buyPrice: r.buy_price, sellPrice: r.sell_price, soldDay: r.sold_day, reason: r.sell_reason ?? "" }));
}

/**
 * 건너뛰거나 만료된 테마 추천(최근 6주)을 샀다면. 종목마다 일봉을 한 번 받습니다(보통 주 10건 안쪽).
 * 한 종목이 실패해도 나머지는 계속합니다 — 그 종목은 "아직 모름"으로 셉니다.
 */
export async function loadSwingShadows(today: string): Promise<SwingShadow[]> {
  const rows = await db()<{ d: string; symbol: string; market: string | null; buy_high: number; response: string }[]>`
    select to_char(p.krx_day, 'YYYY-MM-DD') as d, p.symbol, s.market, p.buy_high, p.response
    from swing_picks p left join stocks s on s.code = p.symbol
    where p.response in ('skipped', 'expired') and p.krx_day >= ${addDays(today, -42)}
    order by p.krx_day
  `;
  const out: SwingShadow[] = [];
  for (const r of rows) {
    let ret: number | null = null;
    try {
      const bars = (await fetchDailyPrices(r.symbol, r.d, today))
        .filter((b) => b.tradeDay >= r.d)
        .sort((a, b) => a.tradeDay.localeCompare(b.tradeDay));
      ret = shadowReturn(r.buy_high, bars, mkt(r.market));
    } catch {
      ret = null;
    }
    out.push({ symbol: r.symbol, response: r.response, netReturn: ret });
  }
  return out;
}
