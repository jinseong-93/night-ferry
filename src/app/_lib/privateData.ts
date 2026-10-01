// 비공개 화면이 읽는 데이터. **공개 웹과 섞지 마세요.**
//
// 공개 웹(publicData.ts)은 잔고·주문·수익률을 아예 쿼리하지 않습니다.
// 이 파일은 반대로 그것들을 봅니다. 그래서 /my 경로에만 쓰고, 미들웨어가
// 비밀번호로 막습니다. 한 파일에 섞으면 실수로 공개 화면에 새어 나갑니다.
import { asJson, db } from "@/lib/db";
import type { Rationale } from "@/modules/briefing";

export type TradeRow = {
  krxDay: string;
  symbol: string;
  name: string | null;
  /** 추천 당시 종가 */
  close: number | null;
  rationale: Rationale | null;
  /** 승인했는가. null 이면 응답 없음 */
  approved: boolean | null;
  /** 주문 상태. 없으면 주문 자체가 없었던 것(미매수) */
  buyStatus: string | null;
  buyQty: number | null;
  /** 실제 매수가. 체결 기록이 없으면 주문가로 대체합니다 */
  buyPrice: number | null;
  buyPriceIsEstimate: boolean;
  /** 매도 */
  sellDay: string | null;
  sellQty: number | null;
  sellPrice: number | null;
  sellPriceIsEstimate: boolean;
};

export type TradeResult = TradeRow & {
  /** 체결 기준 손익. 매수·매도가 모두 있어야 계산됩니다 */
  pnl: number | null;
  pnlRate: number | null;
};

/** 왕복 비용. backtest/cost.ts 와 같은 기준입니다. */
const COMMISSION = 0.000140527;
const TAX = 0.002;

function settle(buy: number, sell: number, qty: number) {
  const buyAmt = buy * qty;
  const sellAmt = sell * qty;
  const cost = Math.floor(buyAmt * COMMISSION) + Math.floor(sellAmt * (COMMISSION + TAX));
  const pnl = sellAmt - buyAmt - cost;
  return { pnl, rate: buyAmt > 0 ? pnl / buyAmt : 0 };
}

/**
 * 추천부터 청산까지를 한 줄로 묶습니다.
 *
 * 매도는 **다음 거래일의 매도 주문**을 찾습니다. 같은 종목을 여러 날 산 적이
 * 없어서 (종목, 매수일 이후 첫 매도)로 맞춰도 충분합니다.
 */
export async function tradeHistory(limit = 60): Promise<TradeResult[]> {
  const sql = db();
  const rows = await sql<{
    krx_day: string; symbol: string; name: string | null; rationale: unknown;
    approved: boolean | null; metrics: unknown;
    buy_status: string | null; buy_qty: number | null;
    buy_ref: string | null; buy_filled: string | null;
    sell_day: string | null; sell_qty: number | null;
    sell_ref: string | null; sell_filled: string | null;
  }[]>`
    with buys as (
      select krx_day, symbol, status, qty, ref_price, filled_price, filled_qty
      from orders where side = 'buy'
    ),
    sells as (
      select krx_day, symbol, qty, ref_price, filled_price, filled_qty
      from orders where side = 'sell' and status = 'sent'
    )
    select to_char(s.krx_day,'YYYY-MM-DD') as krx_day, s.symbol, s.name,
           s.rationale, s.approved, c.metrics,
           b.status as buy_status, coalesce(b.filled_qty, b.qty) as buy_qty,
           b.ref_price::text as buy_ref, b.filled_price::text as buy_filled,
           to_char(x.krx_day,'YYYY-MM-DD') as sell_day,
           coalesce(x.filled_qty, x.qty) as sell_qty,
           x.ref_price::text as sell_ref, x.filled_price::text as sell_filled
    from selections s
    left join candidates c on c.krx_day = s.krx_day and c.symbol = s.symbol
    left join buys b on b.krx_day = s.krx_day and b.symbol = s.symbol
    left join lateral (
      select * from sells
      where sells.symbol = s.symbol and sells.krx_day > s.krx_day
      order by sells.krx_day limit 1
    ) x on true
    order by s.krx_day desc, s.symbol
    limit ${limit}
  `;

  return rows.map((r) => {
    const m = asJson<{ close?: number }>(r.metrics);
    const buyFilled = r.buy_filled ? Number(r.buy_filled) : null;
    const buyRef = r.buy_ref ? Number(r.buy_ref) : null;
    const sellFilled = r.sell_filled ? Number(r.sell_filled) : null;
    const sellRef = r.sell_ref ? Number(r.sell_ref) : null;

    const buyPrice = buyFilled ?? buyRef;
    const sellPrice = sellFilled ?? sellRef;
    const qty = r.buy_qty ?? 0;

    const bought = r.buy_status === "sent";
    const s = bought && buyPrice && sellPrice && qty > 0 ? settle(buyPrice, sellPrice, qty) : null;

    return {
      krxDay: r.krx_day,
      symbol: r.symbol,
      name: r.name,
      close: m?.close ?? buyRef ?? null,
      rationale: asJson<Rationale>(r.rationale),
      approved: r.approved,
      buyStatus: r.buy_status,
      buyQty: r.buy_qty,
      buyPrice,
      buyPriceIsEstimate: bought && buyFilled === null,
      sellDay: r.sell_day,
      sellQty: r.sell_qty,
      sellPrice,
      sellPriceIsEstimate: sellPrice !== null && sellFilled === null,
      pnl: s?.pnl ?? null,
      pnlRate: s?.rate ?? null,
    };
  });
}

export type Summary = {
  recommended: number;
  bought: number;
  closed: number;
  wins: number;
  totalPnl: number;
};

export function summarize(rows: readonly TradeResult[]): Summary {
  const closed = rows.filter((r) => r.pnl !== null);
  return {
    recommended: rows.length,
    bought: rows.filter((r) => r.buyStatus === "sent").length,
    closed: closed.length,
    wins: closed.filter((r) => (r.pnl ?? 0) > 0).length,
    totalPnl: closed.reduce((a, r) => a + (r.pnl ?? 0), 0),
  };
}
