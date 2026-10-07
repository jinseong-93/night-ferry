// 테마 스윙 DB 접근. 분석 기록·추천·버튼 응답·보유·정지 스위치.
import type { JSONValue } from "postgres";
import { asJson, db } from "@/lib/db";
import type { Calendar } from "@/modules/calendar/tradingDay";
import type { Dropped, PlannedPick } from "@/modules/swing/plan";
import { inReentryBan, type OpenPosition } from "@/modules/swing/rules";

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
