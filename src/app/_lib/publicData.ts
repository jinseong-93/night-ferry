// 공개 웹이 읽는 데이터. **읽기 전용입니다.**
//
// 공개 원칙(CLAUDE.md)을 코드로 강제합니다.
//   - 잔고·보유 종목·주문 내역·매수 수량·수익률은 쿼리하지 않습니다.
//     여기서 아예 안 읽으면 화면에서 실수로 내보낼 일이 없습니다.
//   - 다음 날 청산이 끝난 뒤(09:10 이후)에만 공개합니다.
//     아직 안 판 종목을 보여주면 지난 기록이 아니라 매매 신호가 됩니다.
import { db } from "@/lib/db";
import { kstDate, kstMinutes } from "@/lib/market";
import type { Rationale } from "@/modules/briefing";
import { loadCalendar, nextTradingDay, type Calendar } from "@/modules/calendar";

/** 청산을 끝내는 시각. 이 뒤에야 전날 기록이 "지난 일"이 됩니다. */
const EXIT_DONE_MIN = 9 * 60 + 10;

/**
 * 이 날의 기록을 공개해도 되는가.
 *
 * 기준은 "청산이 끝났는가" 하나입니다. 달력을 모르면 공개하지 않습니다 —
 * 언제 팔았는지 모르는 채로 내보내는 것은 규칙 밖입니다.
 */
export function isPublished(
  krxDay: string,
  cal: Calendar,
  now: Date = new Date(),
): boolean {
  const sellDay = nextTradingDay(krxDay, cal);
  if (sellDay === null) return false;
  const today = kstDate(now);
  if (sellDay < today) return true;
  if (sellDay > today) return false;
  return kstMinutes(now) >= EXIT_DONE_MIN;
}

export type DaySummary = {
  krxDay: string;
  /** 1차 스크리닝에서 본 종목 수 */
  screened: number;
  /** 조건을 통과한 종목 수 */
  passed: number;
  picks: { symbol: string; name: string | null }[];
};

/** 최근 기록 목록. 공개 가능한 날만 돌려줍니다. */
export async function recentDays(limit = 30): Promise<DaySummary[]> {
  const sql = db();
  const rows = await sql<{ krx_day: string; screened: string; passed: string }[]>`
    select to_char(krx_day,'YYYY-MM-DD') as krx_day,
           count(*) as screened,
           count(*) filter (where excluded_by is null) as passed
    from candidates group by krx_day order by krx_day desc limit ${limit + 5}
  `;
  if (rows.length === 0) return [];

  const cal = await loadCalendar(rows[rows.length - 1]!.krx_day, kstDate());
  const visible = rows.filter((r) => isPublished(r.krx_day, cal)).slice(0, limit);
  if (visible.length === 0) return [];

  const picks = await sql<{ krx_day: string; symbol: string; name: string | null }[]>`
    select to_char(krx_day,'YYYY-MM-DD') as krx_day, symbol, name
    from selections where krx_day in ${sql(visible.map((v) => v.krx_day))}
    order by symbol
  `;
  const byDay = new Map<string, { symbol: string; name: string | null }[]>();
  for (const p of picks) {
    const list = byDay.get(p.krx_day);
    if (list) list.push({ symbol: p.symbol, name: p.name });
    else byDay.set(p.krx_day, [{ symbol: p.symbol, name: p.name }]);
  }

  return visible.map((r) => ({
    krxDay: r.krx_day,
    screened: Number(r.screened),
    passed: Number(r.passed),
    picks: byDay.get(r.krx_day) ?? [],
  }));
}

export type DayDetail = {
  krxDay: string;
  screened: number;
  passed: number;
  picks: {
    symbol: string;
    name: string | null;
    rationale: Rationale | null;
    metrics: PublicMetrics | null;
  }[];
  /** 어느 조건이 몇 개를 걸렀나. 많이 거른 순입니다. */
  exclusions: { reason: string; count: number }[];
  /** 그날 밤 영향 이벤트 */
  events: { name: string; importance: number }[];
};

/** 화면에 내보내는 지표. 수량·금액처럼 비공개인 값은 여기 없습니다. */
export type PublicMetrics = {
  changeRate: number;
  volumeRatio: number;
  tradeValue: number;
  closePosition: number;
  pastCount: number;
};

type MetricsRow = Partial<PublicMetrics> & Record<string, unknown>;

/** 하루 상세. 공개 불가한 날이면 null 입니다. */
export async function dayDetail(krxDay: string): Promise<DayDetail | null> {
  const sql = db();
  const cal = await loadCalendar(krxDay, kstDate());
  if (!isPublished(krxDay, cal)) return null;

  const [counts] = await sql<{ screened: string; passed: string }[]>`
    select count(*) as screened, count(*) filter (where excluded_by is null) as passed
    from candidates where krx_day = ${krxDay}
  `;
  if (!counts || Number(counts.screened) === 0) return null;

  const picks = await sql<{
    symbol: string; name: string | null; rationale: unknown; metrics: unknown;
  }[]>`
    select s.symbol, s.name, s.rationale, c.metrics
    from selections s left join candidates c
      on c.krx_day = s.krx_day and c.symbol = s.symbol
    where s.krx_day = ${krxDay} order by s.symbol
  `;

  // 탈락 사유는 " / " 로 이어 붙여 저장됩니다. 첫 번째가 주된 이유입니다.
  const excluded = await sql<{ excluded_by: string }[]>`
    select excluded_by from candidates
    where krx_day = ${krxDay} and excluded_by is not null
  `;
  const tally = new Map<string, number>();
  for (const e of excluded) {
    const first = e.excluded_by.split(" / ")[0] ?? "";
    // "거래대금 82억 < 100억" 처럼 값이 붙어 있어 조건 이름만 남깁니다.
    const label = first.split(/[0-9]/)[0]?.trim() || first;
    tally.set(label, (tally.get(label) ?? 0) + 1);
  }

  const events = await sql<{ name: string; importance: number }[]>`
    select name, importance from market_events
    where affected_krx_day = ${krxDay} order by importance desc, event_at
  `;

  const asObj = (v: unknown): MetricsRow | null =>
    typeof v === "string" ? (JSON.parse(v) as MetricsRow) : (v as MetricsRow | null);

  return {
    krxDay,
    screened: Number(counts.screened),
    passed: Number(counts.passed),
    picks: picks.map((p) => {
      const m = asObj(p.metrics);
      return {
        symbol: p.symbol,
        name: p.name,
        rationale: (typeof p.rationale === "string"
          ? (JSON.parse(p.rationale) as Rationale)
          : (p.rationale as Rationale | null)),
        metrics: m
          ? {
              changeRate: Number(m.changeRate ?? 0),
              volumeRatio: Number(m.volumeRatio ?? 0),
              tradeValue: Number(m.tradeValue ?? 0),
              closePosition: Number(m.closePosition ?? 0),
              pastCount: Number(m.pastCount ?? 0),
            }
          : null,
      };
    }),
    exclusions: [...tally].map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count).slice(0, 8),
    events: events.map((e) => ({ name: e.name, importance: e.importance })),
  };
}

/** 다가오는 경제 일정. 밤사이 터지는 것만 중요도 순으로. */
export async function upcomingEvents(limit = 12): Promise<
  { krxDay: string; name: string; importance: number; category: string }[]
> {
  const sql = db();
  const rows = await sql<{ krx_day: string; name: string; importance: number; category: string }[]>`
    select to_char(affected_krx_day,'YYYY-MM-DD') as krx_day, name, importance, category
    from market_events where affected_krx_day >= ${kstDate()}
    order by affected_krx_day, importance desc limit ${limit}
  `;
  return rows.map((r) => ({
    krxDay: r.krx_day, name: r.name, importance: r.importance, category: r.category,
  }));
}
