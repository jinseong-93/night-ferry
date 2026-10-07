// 테마 스윙 DB 접근. 분석 기록·추천·버튼 응답·보유·정지 스위치.
import type { JSONValue } from "postgres";
import { asJson, db } from "@/lib/db";
import type { Calendar } from "@/modules/calendar/tradingDay";
import type { Dropped, PlannedPick } from "@/modules/swing/plan";
import { inReentryBan, type OpenPosition } from "@/modules/swing/rules";
import type { Pos } from "@/modules/swing/tick";

/** 오늘 분석이 이미 있는가. cron 이 두 번 불려도 한 번만 보내기 위해서입니다(안전 규칙 4). */
export async function briefStatus(day: string): Promise<string | null> {
  const rows = await db()<{ status: string }[]>`select status from swing_briefs where krx_day = ${day}`;
  return rows[0]?.status ?? null;
}

/**
 * 분석 결과와 추천을 한 번에 저장합니다. 같은 날 두 번째 호출은 아무것도 하지 않고 null.
 * 추천 id 를 돌려줍니다(버튼 데이터에 씁니다).
 */
export async function saveBrief(day: string, rec: {
  input: unknown; output: unknown; dropped: readonly Dropped[]; picks: readonly PlannedPick[]; status: "drafted" | "failed";
}): Promise<number[] | null> {
  return db().begin(async (sql) => {
    const ins = await sql`
      insert into swing_briefs (krx_day, status, input, output, dropped)
      values (${day}, ${rec.status}, ${sql.json(rec.input as JSONValue)}, ${sql.json(rec.output as JSONValue)}, ${sql.json(rec.dropped as JSONValue)})
      on conflict (krx_day) do nothing
      returning krx_day
    `;
    if (ins.length === 0) return null;
    const ids: number[] = [];
    for (const p of rec.picks) {
      const [r] = await sql<{ id: string }[]>`
        insert into swing_picks (krx_day, symbol, name, theme, reason, evidence, suggested, buy_high, target, stop, qty)
        values (${day}, ${p.symbol}, ${p.name}, ${p.theme}, ${p.reason}, ${sql.json(p.evidence as JSONValue)},
                ${sql.json({ ...p.suggested, stopRate: p.stopRate, targetRate: p.targetRate } as JSONValue)},
                ${p.buyHigh}, ${p.target}, ${p.stop}, ${p.qty})
        returning id
      `;
      ids.push(Number(r!.id));
    }
    return ids;
  });
}

export async function markBriefSent(day: string, messageId: number): Promise<void> {
  await db()`update swing_briefs set status = 'sent', message_id = ${messageId} where krx_day = ${day}`;
}

export type PickRow = {
  id: number; krxDay: string; symbol: string; name: string; theme: string;
  buyHigh: number; target: number; stop: number; qty: number; response: string;
  stopRate: number; targetRate: number;
};

type RawPick = {
  id: string; krx_day: string; symbol: string; name: string | null; theme: string;
  buy_high: number; target: number; stop: number; qty: number; response: string;
  suggested: unknown;
};
const toPick = (r: RawPick): PickRow => ({
  id: Number(r.id), krxDay: r.krx_day, symbol: r.symbol, name: r.name ?? r.symbol, theme: r.theme,
  buyHigh: r.buy_high, target: r.target, stop: r.stop, qty: r.qty, response: r.response,
  stopRate: Number(asJson<{ stopRate?: number }>(r.suggested)?.stopRate ?? -0.04),
  targetRate: Number(asJson<{ targetRate?: number }>(r.suggested)?.targetRate ?? 0.08),
});

/**
 * 버튼 응답. 오늘 추천이고 아직 응답 전일 때만 바뀝니다. 두 번 눌러도 한 번만 반영됩니다.
 * 바뀌었으면 그 추천을, 아니면 null 을 돌려줍니다.
 */
export async function respondPick(id: number, today: string, response: "approved" | "skipped"): Promise<PickRow | null> {
  const rows = await db()<RawPick[]>`
    update swing_picks set response = ${response}, responded_at = now()
    where id = ${id} and krx_day = ${today} and response = 'pending'
    returning id, to_char(krx_day, 'YYYY-MM-DD') as krx_day, symbol, name, theme, buy_high, target, stop, qty, response, suggested
  `;
  return rows[0] ? toPick(rows[0]) : null;
}

/** 오늘 승인됐는데 아직 매수 포지션이 없는 추천. 매수 사이클이 이것만 봅니다. */
export async function approvedWithoutPosition(today: string): Promise<PickRow[]> {
  const rows = await db()<RawPick[]>`
    select p.id, to_char(p.krx_day, 'YYYY-MM-DD') as krx_day, p.symbol, p.name, p.theme, p.buy_high, p.target, p.stop, p.qty, p.response, p.suggested
    from swing_picks p left join swing_positions s on s.pick_id = p.id
    where p.krx_day = ${today} and p.response = 'approved' and s.id is null
    order by p.id
  `;
  return rows.map(toPick);
}

/** 아직 응답이 없는 오늘 추천을 만료시킵니다(매수 구간이 끝난 뒤). */
export async function expirePending(today: string): Promise<number> {
  const r = await db()`update swing_picks set response = 'expired' where krx_day = ${today} and response = 'pending'`;
  return r.count;
}

/** 열린 보유(매수 중·보유·청산 중). 자리 계산과 08:00 보유 의견에 씁니다. */
export async function openPositions(): Promise<(OpenPosition & { id: number; name: string; status: string; qty: number; buyPrice: number | null; boughtDay: string | null })[]> {
  const rows = await db()<{ id: string; symbol: string; name: string | null; theme: string; status: string; qty: number; buy_price: number | null; bought_day: string | null }[]>`
    select s.id, s.symbol, p.name, p.theme, s.status, s.qty, s.buy_price, to_char(s.bought_day, 'YYYY-MM-DD') as bought_day
    from swing_positions s join swing_picks p on p.id = s.pick_id
    where s.status in ('buying', 'open', 'closing')
    order by s.id
  `;
  return rows.map((r) => ({
    id: Number(r.id), symbol: r.symbol, name: r.name ?? r.symbol, theme: r.theme, status: r.status,
    qty: r.qty, buyPrice: r.buy_price, boughtDay: r.bought_day,
  }));
}

/** 오늘 매수 주문을 낸(포지션을 만든) 수. 하루 신규 한도에 씁니다. */
export async function boughtTodayCount(today: string): Promise<number> {
  const [r] = await db()<{ n: number }[]>`
    select count(*)::int as n from swing_positions s join swing_picks p on p.id = s.pick_id
    where p.krx_day = ${today} and s.status <> 'cancelled'
  `;
  return r?.n ?? 0;
}

/** 손절 후 재진입 금지 중인 종목. 최근 3주 손절 기록에 달력 규칙을 적용합니다. */
export async function bannedSymbols(today: string, cal: Calendar): Promise<Set<string>> {
  const rows = await db()<{ symbol: string; d: string }[]>`
    select symbol, to_char(sold_day, 'YYYY-MM-DD') as d from swing_positions
    where sell_reason = 'stop' and sold_day >= ${today}::date - 21
  `;
  return new Set(rows.filter((r) => inReentryBan(r.d, today, cal)).map((r) => r.symbol));
}

export async function swingPaused(): Promise<{ paused: boolean; reason: string | null }> {
  const rows = await db()<{ paused: boolean; paused_reason: string | null }[]>`select paused, paused_reason from swing_settings where id = 1`;
  // 줄이 없으면 정지로 봅니다(안전한 쪽). db:init 이 기본 줄을 넣습니다.
  return rows[0] ? { paused: rows[0].paused, reason: rows[0].paused_reason } : { paused: true, reason: "swing_settings 가 비어 있음 (db:init 필요)" };
}

export async function setSwingPaused(paused: boolean, reason: string | null): Promise<void> {
  await db()`
    insert into swing_settings (id, paused, paused_reason) values (1, ${paused}, ${reason})
    on conflict (id) do update set paused = excluded.paused, paused_reason = excluded.paused_reason, updated_at = now()
  `;
}

// ── 장중(tick) ─────────────────────────────────────────────────────────


export type ActivePos = Pos & { name: string; theme: string; stopRate: number; targetRate: number; stopOrgNo: string | null; buyOrgNo: string | null };

/** 매수 중·보유·청산 중 포지션. 추천의 이름·테마·손절/목표 비율을 같이 읽습니다. */
export async function loadActivePositions(): Promise<ActivePos[]> {
  const rows = await db()<{
    id: string; symbol: string; status: Pos["status"]; qty: number; buy_price: number | null; stop_price: number; target_price: number;
    stop_mode: Pos["stopMode"]; stop_order_no: string | null; stop_orgno: string | null; stop_order_day: string | null; hold_until: string | null;
    buy_order_no: string | null; buy_orgno: string | null; sell_order_no: string | null; sell_reason: string | null; target_alerted_day: string | null;
    name: string | null; theme: string; suggested: unknown;
  }[]>`
    select s.id, s.symbol, s.status, s.qty, s.buy_price, s.stop_price, s.target_price, s.stop_mode, s.stop_order_no, s.stop_orgno,
           to_char(s.stop_order_day, 'YYYY-MM-DD') as stop_order_day, to_char(s.hold_until, 'YYYY-MM-DD') as hold_until,
           s.buy_order_no, s.buy_orgno, s.sell_order_no, s.sell_reason, to_char(s.target_alerted_day, 'YYYY-MM-DD') as target_alerted_day,
           p.name, p.theme, p.suggested
    from swing_positions s join swing_picks p on p.id = s.pick_id
    where s.status in ('buying', 'open', 'closing')
    order by s.id
  `;
  return rows.map((r) => {
    const sg = asJson<{ stopRate?: number; targetRate?: number }>(r.suggested);
    return {
      id: Number(r.id), symbol: r.symbol, status: r.status, qty: r.qty, buyPrice: r.buy_price, stopPrice: r.stop_price, targetPrice: r.target_price,
      stopMode: r.stop_mode, stopOrderNo: r.stop_order_no, stopOrderDay: r.stop_order_day, holdUntil: r.hold_until,
      buyOrderNo: r.buy_order_no, sellOrderNo: r.sell_order_no, sellReason: r.sell_reason, targetAlertedDay: r.target_alerted_day,
      name: r.name ?? r.symbol, theme: r.theme, stopRate: Number(sg?.stopRate ?? -0.04), targetRate: Number(sg?.targetRate ?? 0.08),
      stopOrgNo: r.stop_orgno, buyOrgNo: r.buy_orgno,
    };
  });
}

/** 매수 주문 직전에 포지션을 만듭니다. 추천 하나에 포지션 하나(unique)라 두 번 만들어지지 않습니다. */
export async function createPosition(p: { pickId: number; symbol: string; qty: number; stop: number; target: number }): Promise<number | null> {
  const rows = await db()<{ id: string }[]>`
    insert into swing_positions (pick_id, symbol, status, qty, stop_price, target_price)
    values (${p.pickId}, ${p.symbol}, 'buying', ${p.qty}, ${p.stop}, ${p.target})
    on conflict (pick_id) do nothing
    returning id
  `;
  return rows[0] ? Number(rows[0].id) : null;
}

type PosPatch = Partial<{
  status: string; qty: number; buy_price: number; bought_day: string; stop_price: number; target_price: number; stop_mode: string;
  stop_order_no: string | null; stop_orgno: string | null; stop_order_day: string | null; stop_note: string;
  buy_order_no: string; buy_orgno: string; sell_order_no: string; sell_reason: string; sell_price: number; sold_day: string;
  hold_until: string | null; target_alerted_day: string;
}>;

export async function updatePosition(id: number, patch: PosPatch): Promise<void> {
  const sql = db();
  const keys = Object.keys(patch) as (keyof PosPatch)[];
  if (keys.length === 0) return;
  await sql`update swing_positions set ${sql(patch, ...keys)}, updated_at = now() where id = ${id}`;
}

/** [팔기] 버튼. 보유 중일 때만 청산 요청으로 바뀝니다. 주문은 다음 tick 이 냅니다. */
export async function requestSell(id: number, reason: "target" | "manual"): Promise<{ symbol: string; name: string } | null> {
  const rows = await db()<{ symbol: string; name: string | null }[]>`
    update swing_positions s set status = 'closing', sell_reason = ${reason}, updated_at = now()
    from swing_picks p
    where s.id = ${id} and s.status = 'open' and p.id = s.pick_id
    returning s.symbol, p.name
  `;
  return rows[0] ? { symbol: rows[0].symbol, name: rows[0].name ?? rows[0].symbol } : null;
}

/**
 * 주문을 보내기 전에 기록합니다(안전 규칙 3). idem_key 가 겹치면 null — 이미 같은 주문을 냈거나 내는 중입니다.
 */
export async function reserveSwingOrder(o: {
  idemKey: string; day: string; positionId: number; symbol: string; side: "buy" | "sell"; kind: "buy" | "stop" | "cancel" | "sell";
  qty: number; price: number | null; condPrice: number | null; dryRun: boolean;
}): Promise<number | null> {
  const rows = await db()<{ id: string }[]>`
    insert into swing_orders (idem_key, krx_day, position_id, symbol, side, kind, qty, price, cond_price, status, dry_run)
    values (${o.idemKey}, ${o.day}, ${o.positionId}, ${o.symbol}, ${o.side}, ${o.kind}, ${o.qty}, ${o.price}, ${o.condPrice}, 'reserved', ${o.dryRun})
    on conflict (idem_key) do nothing
    returning id
  `;
  return rows[0] ? Number(rows[0].id) : null;
}

export async function markSwingOrder(id: number, r: { status: "sent" | "failed" | "dry_run"; orderNo?: string; orgNo?: string; error?: string }): Promise<void> {
  await db()`
    update swing_orders set status = ${r.status}, broker_order_no = ${r.orderNo ?? null}, broker_orgno = ${r.orgNo ?? null}, error = ${r.error ?? null}
    where id = ${id}
  `;
}

/** 이 포지션에 이미 나간(sent) 매도 주문. 있으면 새로 내지 않고 그 주문을 기다립니다. */
export async function sentSellOrder(positionId: number): Promise<string | null> {
  const rows = await db()<{ no: string | null }[]>`
    select broker_order_no as no from swing_orders
    where position_id = ${positionId} and kind = 'sell' and status = 'sent'
    order by id desc limit 1
  `;
  return rows[0]?.no ?? null;
}

/** 오늘 청산된 포지션. 15:40 요약에 씁니다. */
export async function closedOn(day: string): Promise<{ name: string; symbol: string; reason: string; buyPrice: number | null; sellPrice: number | null }[]> {
  const rows = await db()<{ name: string | null; symbol: string; sell_reason: string | null; buy_price: number | null; sell_price: number | null }[]>`
    select p.name, s.symbol, s.sell_reason, s.buy_price, s.sell_price
    from swing_positions s join swing_picks p on p.id = s.pick_id
    where s.status = 'closed' and s.sold_day = ${day}
    order by s.id
  `;
  return rows.map((r) => ({ name: r.name ?? r.symbol, symbol: r.symbol, reason: r.sell_reason ?? "", buyPrice: r.buy_price, sellPrice: r.sell_price }));
}
