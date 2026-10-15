// 비공개 화면이 읽는 데이터. **공개 웹과 섞지 마세요.**
//
// 공개 웹(publicData.ts)은 잔고·주문·수익률을 아예 쿼리하지 않습니다.
// 이 파일은 반대로 그것들을 봅니다. 그래서 PRIVATE_PAGE_PATH 화면(/[secret] 아래)에만 씁니다.
// 한 파일에 섞으면 실수로 공개 화면에 새어 나갑니다.
import { asJson, db } from "@/lib/db";
import type { Rationale } from "@/modules/briefing";

export type TradeRow = {
  krxDay: string;
  symbol: string;
  name: string | null;
  /** 추천 당시 종가 */
  close: number | null;
  /** 추천 당시 지표. 기록이 없으면 null */
  metrics: { changeRate: number; volumeRatio: number; tradeValue: number; closePosition: number } | null;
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
    const m = asJson<{ close?: number; changeRate?: number; volumeRatio?: number; tradeValue?: number; closePosition?: number }>(r.metrics);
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
      metrics: m && m.changeRate !== undefined
        ? { changeRate: Number(m.changeRate), volumeRatio: Number(m.volumeRatio ?? 0), tradeValue: Number(m.tradeValue ?? 0), closePosition: Number(m.closePosition ?? 0) }
        : null,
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

// ── 테마 스윙 ──────────────────────────────────────────────────────────

export type SwingPosition = {
  /** buying / open / closing / closed / cancelled */
  status: string;
  qty: number;
  buyPrice: number | null;
  boughtDay: string | null;
  stopPrice: number;
  targetPrice: number;
  holdUntil: string | null;
  /** stop / target / time / swap / manual */
  sellReason: string | null;
  sellPrice: number | null;
  soldDay: string | null;
};

export type SwingPickView = {
  id: number;
  krxDay: string;
  symbol: string;
  name: string;
  theme: string;
  reason: string | null;
  evidence: { title: string; link: string }[];
  buyHigh: number;
  stop: number;
  target: number;
  qty: number;
  /** pending / approved / skipped / expired */
  response: string;
  /** 그날 분석의 테마 설명과 시황. 분석 기록이 없으면 null */
  themeWhy: string | null;
  market: string | null;
  position: SwingPosition | null;
  /** 청산까지 끝났을 때 비용 포함 손익 */
  pnl: number | null;
  pnlRate: number | null;
};

type SwingRow = {
  id: string; krx_day: string; symbol: string; name: string | null; theme: string; reason: string | null;
  evidence: unknown; buy_high: number; stop: number; target: number; qty: number; response: string;
  output: unknown;
  p_status: string | null; p_qty: number | null; p_buy_price: number | null; p_bought_day: string | null;
  p_stop: number | null; p_target: number | null; p_hold_until: string | null;
  p_sell_reason: string | null; p_sell_price: number | null; p_sold_day: string | null;
};

async function swingRows(limit: number): Promise<SwingPickView[]> {
  const sql = db();
  const rows = await sql<SwingRow[]>`
    select p.id, to_char(p.krx_day,'YYYY-MM-DD') as krx_day, p.symbol, p.name, p.theme, p.reason, p.evidence,
           p.buy_high, p.stop, p.target, p.qty, p.response, b.output,
           s.status as p_status, s.qty as p_qty, s.buy_price as p_buy_price, to_char(s.bought_day,'YYYY-MM-DD') as p_bought_day,
           s.stop_price as p_stop, s.target_price as p_target, to_char(s.hold_until,'YYYY-MM-DD') as p_hold_until,
           s.sell_reason as p_sell_reason, s.sell_price as p_sell_price, to_char(s.sold_day,'YYYY-MM-DD') as p_sold_day
    from swing_picks p
    left join swing_briefs b on b.krx_day = p.krx_day
    left join swing_positions s on s.pick_id = p.id
    order by p.krx_day desc, p.id
    limit ${limit}
  `;
  return rows.map((r) => {
    const out = asJson<{ market?: string; themes?: { name?: string; why?: string }[] }>(r.output);
    const position: SwingPosition | null = r.p_status === null ? null : {
      status: r.p_status, qty: r.p_qty ?? 0, buyPrice: r.p_buy_price, boughtDay: r.p_bought_day,
      stopPrice: r.p_stop ?? r.stop, targetPrice: r.p_target ?? r.target, holdUntil: r.p_hold_until,
      sellReason: r.p_sell_reason, sellPrice: r.p_sell_price, soldDay: r.p_sold_day,
    };
    const done = position?.status === "closed" && position.buyPrice && position.sellPrice && position.qty > 0
      ? settle(position.buyPrice, position.sellPrice, position.qty) : null;
    const evidence = asJson<{ title?: string; link?: string }[]>(r.evidence);
    return {
      id: Number(r.id), krxDay: r.krx_day, symbol: r.symbol, name: r.name ?? r.symbol, theme: r.theme, reason: r.reason,
      evidence: Array.isArray(evidence) ? evidence.map((e) => ({ title: String(e.title ?? ""), link: String(e.link ?? "") })) : [],
      buyHigh: r.buy_high, stop: r.stop, target: r.target, qty: r.qty, response: r.response,
      themeWhy: out?.themes?.find((t) => t.name === r.theme)?.why ?? null,
      market: out?.market ?? null,
      position,
      pnl: done?.pnl ?? null,
      pnlRate: done?.rate ?? null,
    };
  });
}

/** 최근 테마 스윙 추천(최신순). 보유·청산 상태를 같이 붙입니다. */
export function swingPicks(limit = 40): Promise<SwingPickView[]> {
  return swingRows(limit);
}

// ── 타임라인 ────────────────────────────────────────────────────────────

export type TimelineItem = { at: string; text: string; tone: "up" | "down" | "flat" };

const KST_TIME = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const at = (d: Date) => KST_TIME.format(d);
const KIND: Record<string, string> = { buy: "매수", stop: "스톱", cancel: "취소", sell: "매도" };
const STATUS: Record<string, string> = { reserved: "예약", sent: "접수", failed: "실패", dry_run: "모의" };

/** 테마 스윙 추천 하나의 흐름. 추천 → 응답 → 주문들(시간순). */
export async function swingTimeline(pickId: number): Promise<TimelineItem[]> {
  const sql = db();
  const [p] = await sql<{ created_at: Date; responded_at: Date | null; response: string }[]>`
    select created_at, responded_at, response from swing_picks where id = ${pickId}
  `;
  if (!p) return [];
  const items: (TimelineItem & { t: number })[] = [{ t: +p.created_at, at: at(p.created_at), text: "추천", tone: "flat" }];
  if (p.responded_at) {
    const txt = p.response === "approved" ? "매수 승인" : p.response === "skipped" ? "건너뜀" : p.response;
    items.push({ t: +p.responded_at, at: at(p.responded_at), text: txt, tone: "flat" });
  }
  const orders = await sql<{ created_at: Date; kind: string; side: string; qty: number; price: number | null; cond_price: number | null; status: string; error: string | null }[]>`
    select o.created_at, o.kind, o.side, o.qty, o.price, o.cond_price, o.status, o.error
    from swing_orders o join swing_positions s on s.id = o.position_id
    where s.pick_id = ${pickId} order by o.created_at
  `;
  for (const o of orders) {
    const px = o.cond_price ?? o.price;
    items.push({
      t: +o.created_at, at: at(o.created_at),
      text: `${KIND[o.kind] ?? o.kind} ${px ? `${px.toLocaleString()} ` : ""}× ${o.qty} ${STATUS[o.status] ?? o.status}${o.error ? ` (${o.error.slice(0, 40)})` : ""}`,
      tone: o.status === "failed" ? "down" : o.side === "buy" ? "up" : o.side === "sell" ? "down" : "flat",
    });
  }
  return items.sort((a, b) => a.t - b.t).map(({ t: _t, ...r }) => r);
}

/** D1 추천 하나의 흐름. 선정 → 매수 주문 → 다음 매도 주문. */
export async function d1Timeline(krxDay: string, symbol: string): Promise<TimelineItem[]> {
  const sql = db();
  const [s] = await sql<{ created_at: Date; approved: boolean | null }[]>`
    select created_at, approved from selections where krx_day = ${krxDay} and symbol = ${symbol}
  `;
  if (!s) return [];
  const items: TimelineItem[] = [{ at: at(s.created_at), text: s.approved === false ? "선정 · 쉼 선택" : "선정", tone: "flat" }];
  const orders = await sql<{ created_at: Date; side: string; qty: number; ref_price: string | null; filled_price: string | null; status: string }[]>`
    (select created_at, side, qty, ref_price::text, filled_price::text, status from orders
      where symbol = ${symbol} and side = 'buy' and krx_day = ${krxDay})
    union all
    (select created_at, side, qty, ref_price::text, filled_price::text, status from orders
      where symbol = ${symbol} and side = 'sell' and krx_day > ${krxDay} order by krx_day limit 1)
    order by created_at
  `;
  for (const o of orders) {
    const px = Number(o.filled_price ?? o.ref_price ?? 0);
    items.push({
      at: at(o.created_at),
      text: `${o.side === "buy" ? "매수" : "매도"} ${px > 0 ? `${px.toLocaleString()} ` : ""}× ${o.qty} ${o.filled_price ? "체결" : (STATUS[o.status] ?? o.status)}`,
      tone: o.status === "failed" ? "down" : o.side === "buy" ? "up" : "down",
    });
  }
  return items;
}

// ── LLM 사용량 ──────────────────────────────────────────────────────────

export type UsagePurposeRow = {
  purpose: string; calls: number; inputTokens: number; outputTokens: number; webSearches: number; costMicroUsd: number;
};
export type UsageDayRow = { day: string; byPurpose: Record<string, number>; costMicroUsd: number };
export type UsageReport = { monthMicroUsd: number; byPurpose: UsagePurposeRow[]; days: UsageDayRow[] };

/** 이번 달(KST) 용도별 합계와 최근 31일 일별 비용. 날짜는 KST 로 자릅니다. 단가를 모르는 호출은 비용 0 으로 셉니다. */
export async function llmUsage(): Promise<UsageReport> {
  const sql = db();
  const kstDay = sql`(created_at at time zone 'Asia/Seoul')::date`;
  const [purposes, days] = await Promise.all([
    sql<{ purpose: string; calls: string; input: string; output: string; searches: string; cost: string }[]>`
      select purpose, count(*) as calls, sum(input_tokens + cache_write_tokens + cache_read_tokens) as input,
        sum(output_tokens) as output, sum(web_searches) as searches, coalesce(sum(cost_micro_usd), 0) as cost
      from llm_usage
      where date_trunc('month', ${kstDay}) = date_trunc('month', (now() at time zone 'Asia/Seoul')::date)
      group by purpose order by cost desc
    `,
    sql<{ day: string; purpose: string; cost: string }[]>`
      select to_char(${kstDay}, 'YYYY-MM-DD') as day, purpose, coalesce(sum(cost_micro_usd), 0) as cost
      from llm_usage
      where created_at >= now() - interval '31 days'
      group by 1, 2 order by 1 desc
    `,
  ]);
  const byPurpose = purposes.map((r) => ({
    purpose: r.purpose, calls: Number(r.calls), inputTokens: Number(r.input), outputTokens: Number(r.output),
    webSearches: Number(r.searches), costMicroUsd: Number(r.cost),
  }));
  const dayMap = new Map<string, UsageDayRow>();
  for (const r of days) {
    const d = dayMap.get(r.day) ?? { day: r.day, byPurpose: {}, costMicroUsd: 0 };
    d.byPurpose[r.purpose] = Number(r.cost);
    d.costMicroUsd += Number(r.cost);
    dayMap.set(r.day, d);
  }
  return {
    monthMicroUsd: byPurpose.reduce((a, r) => a + r.costMicroUsd, 0),
    byPurpose,
    days: [...dayMap.values()],
  };
}
