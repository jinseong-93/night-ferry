// 주문 기록. 주문을 보내기 전에 먼저 DB 에 넣습니다.
//
// 순서가 중요합니다. 주문을 먼저 보내고 기록하면, 네트워크가 끊겼을 때
// 실제로 나갔는지 알 수 없어 재실행 시 중복 주문이 납니다.
// idem_key 유니크 충돌로 건너뛰는 것이 유일하게 안전한 방법입니다.
import { db } from "@/lib/db";
import type { Market } from "@/modules/backtest/cost";

export type OrderSide = "buy" | "sell";
export type OrderStatus = "pending" | "sent" | "failed" | "dry_run";

export type PlannedOrder = {
  krxDay: string;
  symbol: string;
  side: OrderSide;
  qty: number;
  /** 기준가(원). 매수는 종가, 매도는 참고가입니다. */
  refPrice: number;
  market: Market;
  reason: string;
};

/**
 * 멱등 키. 같은 날 같은 종목 같은 방향은 한 번만 나갑니다.
 *
 * 전략 이름을 넣지 않습니다. 종가매매는 전략이 하나뿐이고,
 * 나중에 전략이 늘면 그때 키를 바꾸면 됩니다.
 */
export function idemKey(o: Pick<PlannedOrder, "krxDay" | "symbol" | "side">): string {
  return `${o.krxDay}:${o.symbol}:${o.side}`;
}

/**
 * 주문을 pending 으로 먼저 기록합니다.
 * 이미 있으면 null 을 돌려줍니다. 호출부는 그 종목을 건너뛰어야 합니다.
 */
export async function reserveOrder(
  o: PlannedOrder,
  mode: string,
  dryRun: boolean,
): Promise<number | null> {
  const sql = db();
  const rows = await sql<{ id: number }[]>`
    insert into orders (idem_key, krx_day, symbol, side, qty, ref_price, status, mode, dry_run, reason)
    values (${idemKey(o)}, ${o.krxDay}, ${o.symbol}, ${o.side}, ${o.qty}, ${o.refPrice},
            'pending', ${mode}, ${dryRun}, ${o.reason})
    on conflict (idem_key) do nothing
    returning id
  `;
  return rows[0]?.id ?? null;
}

export async function markSent(id: number, brokerOrderNo: string): Promise<void> {
  const sql = db();
  await sql`update orders set status = 'sent', broker_order_no = ${brokerOrderNo} where id = ${id}`;
}

export async function markFailed(id: number, error: string): Promise<void> {
  const sql = db();
  await sql`update orders set status = 'failed', error = ${error} where id = ${id}`;
}

export async function markDryRun(id: number, why: string): Promise<void> {
  const sql = db();
  await sql`update orders set status = 'dry_run', error = ${why} where id = ${id}`;
}

/** 오늘 나간 주문 수. 리스크 한도 확인용입니다. dry_run 도 셉니다. */
export async function countOrdersToday(krxDay: string): Promise<number> {
  const sql = db();
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from orders
    where krx_day = ${krxDay} and status in ('sent', 'dry_run')
  `;
  return r?.n ?? 0;
}

/** 특정 날짜에 매수한 종목. 다음 날 청산 대상입니다. */
export async function boughtOn(krxDay: string): Promise<{ symbol: string; qty: number; market: Market }[]> {
  const sql = db();
  const rows = await sql<{ symbol: string; qty: number; market: Market }[]>`
    select o.symbol, o.qty, s.market
    from orders o join stocks s on s.code = o.symbol
    where o.krx_day = ${krxDay} and o.side = 'buy' and o.status = 'sent'
  `;
  return rows;
}

/**
 * 매도할 때 보유 수량이 0 이던 매수를 "체결 0주"로 표시합니다(filled_qty = 0).
 * 주간 리포트·비공개 화면이 이 매수를 거래로 세지 않게 합니다. 2026-10-21 매수가 체결되지 않았는데
 * 체결가가 비어 종가로 채워져 −1.05% 거래로 잡혔습니다. 나중에 체결이 확인되면 reconcileFills 가 덮어씁니다.
 */
export async function markUnfilled(krxDay: string, symbol: string): Promise<void> {
  await db()`
    update orders set filled_qty = 0
    where krx_day = ${krxDay} and symbol = ${symbol} and side = 'buy' and status = 'sent' and filled_price is null
  `;
}

/**
 * 체결 내역을 주문 기록에 반영합니다.
 *
 * 주문을 보낸 시점에는 체결가를 모릅니다. 시간외 종가는 종가로, 시초가 매도는
 * 09:00 단일가로 체결되는데 둘 다 주문 시점에는 미정입니다. 손익을 보려면
 * 나중에 받아와 채워야 합니다.
 *
 * 증권사 주문번호로 맞춥니다. 번호가 없거나 안 맞으면 (날짜·종목·방향)으로
 * 한 번 더 시도합니다 — 수동 매수를 기록에 넣은 경우가 그렇습니다.
 */
export async function reconcileFills(
  fills: readonly {
    day: string; symbol: string; side: OrderSide; qty: number; price: number; orderNo: string;
  }[],
): Promise<number> {
  if (fills.length === 0) return 0;
  const sql = db();
  let n = 0;

  for (const f of fills) {
    // 주문번호가 맞으면 그걸로, 아니면 날짜·종목·방향으로.
    const rows = await sql<{ id: number }[]>`
      update orders
      set filled_qty = ${f.qty}, filled_price = ${f.price}
      where (broker_order_no = ${f.orderNo} and ${f.orderNo} <> '')
         or (krx_day = ${f.day} and symbol = ${f.symbol} and side = ${f.side}
             and status = 'sent' and filled_price is null)
      returning id
    `;
    n += rows.length;
  }
  return n;
}
