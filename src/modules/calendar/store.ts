// krx_calendar / market_events 조회와 저장.
import { db } from "@/lib/db";
import type { MarketEvent } from "@/modules/calendar/events";
import { affectedKrxDay } from "@/modules/calendar/events";
import type { Calendar } from "@/modules/calendar/tradingDay";
import type { TrackedCompany } from "@/modules/calendar/trackedCompanies";

type Row = { krx_day: string; is_open: boolean };

/**
 * 주어진 범위의 달력을 읽습니다.
 * 범위 밖이나 데이터가 없는 날은 맵에 없고, 판정 시 "모름"으로 취급됩니다.
 */
export async function loadCalendar(fromDay: string, toDay: string): Promise<Calendar> {
  const sql = db();
  const rows = await sql<Row[]>`
    select to_char(krx_day, 'YYYY-MM-DD') as krx_day, is_open
    from krx_calendar
    where krx_day between ${fromDay} and ${toDay}
  `;
  return new Map(rows.map((r) => [r.krx_day, r.is_open]));
}

type EventRow = {
  name: string;
  country: "US" | "KR";
  category: string;
  importance: number;
  event_at: string;
  related_sectors: string[] | null;
  source_url: string | null;
};

/** 주어진 기간에 걸리는 경제 이벤트. 시각 기준으로 읽습니다. */
export async function loadEvents(fromDay: string, toDay: string): Promise<MarketEvent[]> {
  const sql = db();
  const rows = await sql<EventRow[]>`
    select name, country, category, importance,
           to_char(event_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as event_at,
           related_sectors, source_url
    from market_events
    where affected_krx_day between ${fromDay} and ${toDay}
    order by event_at
  `;

  return rows.map((r) => ({
    name: r.name,
    country: r.country,
    category: r.category,
    importance: (r.importance === 3 ? 3 : r.importance === 2 ? 2 : 1) as 1 | 2 | 3,
    at: new Date(r.event_at),
    relatedSectors: r.related_sectors ?? undefined,
    sourceUrl: r.source_url ?? undefined,
  }));
}

/**
 * 경제 이벤트를 저장합니다. affected_krx_day 는 달력을 보고 계산합니다.
 * 달력이 없어 계산할 수 없으면 그 이벤트는 건너뛰고 개수에 세지 않습니다.
 */
export async function saveEvents(events: readonly MarketEvent[], cal: Calendar): Promise<number> {
  const sql = db();
  let saved = 0;
  for (const e of events) {
    const affected = affectedKrxDay(e.at, cal);
    if (affected === null) continue;
    await sql`
      insert into market_events (name, country, category, importance, event_at, affected_krx_day, related_sectors, source_url)
      values (${e.name}, ${e.country}, ${e.category}, ${e.importance}, ${e.at.toISOString()},
              ${affected}, ${e.relatedSectors ?? null}, ${e.sourceUrl ?? null})
      on conflict (name, event_at) do update
        set importance       = excluded.importance,
            affected_krx_day = excluded.affected_krx_day,
            related_sectors  = excluded.related_sectors,
            source_url       = excluded.source_url
    `;
    saved++;
  }
  return saved;
}

/** 실적 추적 기업 목록을 저장합니다. next_earnings 는 주 1회 배치가 따로 채웁니다. */
export async function saveTrackedCompanies(companies: readonly TrackedCompany[]): Promise<number> {
  const sql = db();
  for (const c of companies) {
    await sql`
      insert into tracked_companies (ticker, name, country, related_sectors)
      values (${c.ticker}, ${c.name}, ${c.country}, ${c.relatedSectors})
      on conflict (ticker) do update
        set name            = excluded.name,
            related_sectors = excluded.related_sectors,
            updated_at      = now()
    `;
  }
  return companies.length;
}

/**
 * 실적 발표일을 갱신하며 가장 오래된 순으로 티커를 고릅니다.
 *
 * 25개를 한 번에 조회하면 웹 검색이 얕아지고 한 번 실행이 길어집니다.
 * 몇 개씩 돌려가며 채웁니다. 상태 기반이라 실행이 밀리거나 겹쳐도 안전합니다.
 */
export async function stalestCompanies(limit: number): Promise<string[]> {
  const sql = db();
  const rows = await sql<{ ticker: string }[]>`
    select ticker from tracked_companies
    order by updated_at asc nulls first
    limit ${limit}
  `;
  return rows.map((r) => r.ticker);
}

/** 조회한 실적일을 기록합니다. 못 찾았으면 null 로 두고 시각만 올립니다. */
export async function saveEarningsDate(ticker: string, day: string | null): Promise<void> {
  const sql = db();
  await sql`
    update tracked_companies
    set next_earnings = ${day}, updated_at = now()
    where ticker = ${ticker}
  `;
}
