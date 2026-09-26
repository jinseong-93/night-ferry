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
