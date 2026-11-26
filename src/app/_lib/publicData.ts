// 공개 웹이 읽는 데이터. **읽기 전용입니다.**
//
// 공개 원칙(CLAUDE.md)을 코드로 강제합니다.
//   - 잔고·보유 종목·주문 내역·매수 수량·수익률은 쿼리하지 않습니다.
//     여기서 아예 안 읽으면 화면에서 실수로 내보낼 일이 없습니다.
//   - 다음 날 청산이 끝난 뒤(09:10 이후)에만 공개합니다.
//     아직 안 판 종목을 보여주면 지난 기록이 아니라 매매 신호가 됩니다.
import { krDay } from "@/app/_lib/format";
import { db } from "@/lib/db";
import { kstDate, kstMinutes } from "@/lib/market";
import type { Rationale } from "@/modules/briefing";
import { loadCalendar, nextTradingDay, type Calendar } from "@/modules/calendar";
import { addDays } from "@/modules/calendar/date";
import { holdUntil } from "@/modules/swing/rules";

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

// ── 메인 차트 목록 (종가매매 + 테마 스윙) ─────────────────────────────────

/** 테마 스윙 시간 청산(15:10) 주문이 끝나고 장이 닫히는 시각. */
const SWING_DONE_MIN = 15 * 60 + 40;

/**
 * 테마 스윙 추천을 공개해도 되는가.
 *
 * 기준은 "보유 기간(5거래일째)이 끝났는가" 하나입니다. 실제로 샀는지, 손절로 일찍 나왔는지와
 * 상관없이 같은 날 공개합니다. 일찍 공개하면 그 자체가 "이미 팔았다"는 정보가 됩니다.
 * 달력을 모르면 공개하지 않습니다.
 */
export function isSwingPublished(krxDay: string, cal: Calendar, now: Date = new Date()): boolean {
  const end = holdUntil(krxDay, cal);
  if (end === null) return false;
  const today = kstDate(now);
  if (end < today) return true;
  if (end > today) return false;
  return kstMinutes(now) >= SWING_DONE_MIN;
}

/** 쉬는 날 기록(run_logs)을 공개 문구로 바꿉니다. 에러 본문은 내보내지 않습니다(주소·키가 섞일 수 있음). */
export function pauseNote(message: string): string {
  if (message.startsWith("중요도 상 이벤트")) return `밤사이 중요 일정이 있어 쉼 — ${message.replace("중요도 상 이벤트: ", "")}`;
  if (message.startsWith("경제 이벤트") || message.startsWith("거래일 달력")) return "일정 데이터를 확인할 수 없어 쉼";
  if (message.startsWith("공시 수집 실패")) return "당일 공시를 받지 못해 쉼 (악재 공시를 거를 수 없음)";
  return "쉼";
}

/**
 * 종목이 처음 걸린 조건 이름. 규칙 이름(metrics.failed, 2026-10-16 부터 저장)이 있으면 그걸 씁니다.
 * 없으면 사람이 읽는 사유 문장에서 숫자 앞까지를 잘라 씁니다("거래대금 82억 < 100억" → "거래대금").
 */
export function firstRule(excludedBy: string, failed: unknown): string {
  if (Array.isArray(failed) && typeof failed[0] === "string" && failed[0]) return failed[0];
  const first = excludedBy.split(" / ")[0] ?? "";
  return first.split(/[-+]?[0-9]/)[0]?.trim() || first;
}

export type D1DayPick = {
  key: string; symbol: string; name: string;
  /** 선정일 종가와 다음 날 시가. 아직 모르면 null */
  close: number | null; open: number | null;
  rationale: Rationale | null; metrics: PublicMetrics | null;
};
export type D1Day = {
  krxDay: string; sellDay: string | null;
  /** picks: 추천 있음 / none: 조건 통과 없음 / paused: 쉼 */
  status: "picks" | "none" | "paused";
  note: string | null; screened: number; passed: number; picks: D1DayPick[];
};

const json = <T>(v: unknown): T | null => (typeof v === "string" ? (JSON.parse(v) as T) : (v as T | null));
const toMetrics = (m: MetricsRow | null): PublicMetrics | null => m ? {
  changeRate: Number(m.changeRate ?? 0), volumeRatio: Number(m.volumeRatio ?? 0), tradeValue: Number(m.tradeValue ?? 0),
  closePosition: Number(m.closePosition ?? 0), pastCount: Number(m.pastCount ?? 0),
} : null;

/** 최근 거래일(오늘 쪽부터 days 일)의 달력. 앞으로 한 달도 같이 읽습니다 — 청산일 계산에 씁니다. */
async function recentCalendar(days: number): Promise<{ cal: Calendar; tradingDays: string[] }> {
  const today = kstDate();
  const cal = await loadCalendar(addDays(today, -days), addDays(today, 30));
  const tradingDays = [...cal].filter(([d, open]) => open && d <= today).map(([d]) => d).sort().reverse();
  return { cal, tradingDays };
}

/** 처음 기록한 날부터 오늘까지의 달력 일수. 공개 목록을 처음부터 다 보여 주려고 씁니다. 기록이 없으면 45일. */
async function daysSinceFirst(kind: "d1" | "swing"): Promise<number> {
  const sql = db();
  const [r] = kind === "d1"
    ? await sql<{ first: string | null }[]>`select to_char(min(krx_day),'YYYY-MM-DD') as first from candidates`
    : await sql<{ first: string | null }[]>`select to_char(min(krx_day),'YYYY-MM-DD') as first from swing_briefs`;
  if (!r?.first) return 45;
  return Math.round((Date.parse(kstDate()) - Date.parse(r.first)) / 86_400_000) + 1;
}

export type D1Summary = { picks: number; withOpen: number; avgMove: number | null; upRatio: number | null };

/** 목록의 추천 종목 누적 — 추천일 종가 대비 다음 날 시초가. 비용 전, 시초가가 나온 종목만 평균합니다. */
export function d1Summary(days: readonly D1Day[]): D1Summary {
  const all = days.flatMap((d) => d.picks);
  const moves = all.filter((p) => p.close !== null && p.open !== null && p.close > 0).map((p) => p.open! / p.close! - 1);
  return {
    picks: all.length, withOpen: moves.length,
    avgMove: moves.length > 0 ? moves.reduce((a, b) => a + b, 0) / moves.length : null,
    upRatio: moves.length > 0 ? moves.filter((m) => m > 0).length / moves.length : null,
  };
}

/**
 * 종가매매 날짜별 기록(최신순). 공개 가능한 날만. 기간을 주지 않으면 처음 기록부터 전부입니다.
 * 추천 종목은 종가·다음 날 시가·이유를, 추천이 없는 날은 그 이유를 담습니다. 매수 여부·수량·손익은 없습니다.
 */
export async function d1Days(calendarDays?: number): Promise<D1Day[]> {
  calendarDays ??= await daysSinceFirst("d1");
  const sql = db();
  const { cal, tradingDays } = await recentCalendar(calendarDays);
  const days = tradingDays.filter((d) => isPublished(d, cal));
  if (days.length === 0) return [];
  const from = days[days.length - 1]!;

  const [counts, picks, excluded, logs] = await Promise.all([
    sql<{ d: string; screened: string; passed: string }[]>`
      select to_char(krx_day,'YYYY-MM-DD') as d, count(*) as screened, count(*) filter (where excluded_by is null) as passed
      from candidates where krx_day >= ${from} group by krx_day
    `,
    sql<{ d: string; symbol: string; name: string | null; rationale: unknown; metrics: unknown; close: string | null; open: string | null }[]>`
      select to_char(s.krx_day,'YYYY-MM-DD') as d, s.symbol, s.name, s.rationale, c.metrics,
             o.close_price::text as close, o.open_price::text as open
      from selections s
      left join candidates c on c.krx_day = s.krx_day and c.symbol = s.symbol
      left join next_day_outcome o on o.krx_day = s.krx_day and o.symbol = s.symbol
      where s.krx_day >= ${from} order by s.symbol
    `,
    sql<{ d: string; excluded_by: string; failed: unknown }[]>`
      select to_char(krx_day,'YYYY-MM-DD') as d, excluded_by, metrics->'failed' as failed from candidates
      where krx_day >= ${from} and excluded_by is not null
    `,
    sql<{ d: string; message: string }[]>`
      select to_char((created_at at time zone 'Asia/Seoul')::date,'YYYY-MM-DD') as d, message from run_logs
      where trigger = 'cron_screen' and status = 'skipped' and created_at >= ${from}::date - 1
      order by created_at
    `,
  ]);
  const countBy = new Map(counts.map((c) => [c.d, c]));
  const pauseBy = new Map(logs.map((l) => [l.d, l.message]));
  // 가장 많이 거른 조건. "거래대금 82억 < 100억" 에서 조건 이름만 남깁니다.
  const topExcl = new Map<string, Map<string, number>>();
  for (const e of excluded) {
    const label = firstRule(e.excluded_by, json<unknown>(e.failed));
    const m = topExcl.get(e.d) ?? new Map<string, number>();
    m.set(label, (m.get(label) ?? 0) + 1);
    topExcl.set(e.d, m);
  }

  const out: D1Day[] = [];
  for (const d of days) {
    const c = countBy.get(d);
    const dayPicks = picks.filter((p) => p.d === d).map((p) => ({
      key: `d1-${d}-${p.symbol}`, symbol: p.symbol, name: p.name ?? p.symbol,
      close: p.close === null ? null : Number(p.close), open: p.open === null ? null : Number(p.open),
      rationale: json<Rationale>(p.rationale), metrics: toMetrics(json<MetricsRow>(p.metrics)),
    }));
    const base = { krxDay: d, sellDay: nextTradingDay(d, cal), screened: Number(c?.screened ?? 0), passed: Number(c?.passed ?? 0) };
    if (dayPicks.length > 0) { out.push({ ...base, status: "picks", note: null, picks: dayPicks }); continue; }
    if (c) {
      const top = [...(topExcl.get(d) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1])[0];
      out.push({ ...base, status: "none", picks: [],
        note: base.passed > 0
          ? `조건 통과 ${base.passed}개가 있었지만 사유 확인(악재 공시·이유 불명)에서 모두 빠짐`
          : `조건을 모두 만족한 종목이 없음${top ? ` · 가장 많이 걸린 조건은 "${top[0]}" (${top[1]}개)` : ""}` });
      continue;
    }
    const msg = pauseBy.get(d);
    if (msg) out.push({ ...base, status: "paused", note: pauseNote(msg), picks: [] });
    // 후보도 쉬는 기록도 없는 날(운영 시작 전 등)은 건너뜁니다.
  }
  return out;
}

export type SwingDayPick = {
  key: string; symbol: string; name: string; theme: string; reason: string | null; themeWhy: string | null;
  evidence: { title: string; link: string }[];
  /** 추천 당시 값. 매수 상한·익절(목표)·손절. 실제 체결가가 아닙니다 */
  buyHigh: number; target: number; stop: number;
};
export type SwingDay = {
  krxDay: string; endDay: string | null;
  /** pending: 추천은 있지만 보유 기간 중이라 아직 종목을 밝히지 않음 */
  status: "picks" | "pending" | "none" | "failed";
  note: string | null; picks: SwingDayPick[];
  /** 추천 없는 날에만. 그날 아침 시황 요약(LLM)과, 제안했지만 코드가 뺀 종목 */
  market?: string | null;
  dropped?: { symbol: string; name: string | null; why: string }[];
};

/**
 * 뺀 제안의 사유를 공개 문구로. 계좌 현금 이야기는 빼고 규칙만 남깁니다(잔고를 짐작하게 하지 않음).
 */
export function dropReason(why: string): string {
  if (why.includes("현금") || why.includes("자리 금액")) return "1주 가격이 한 종목 예산보다 비쌈";
  return why;
}

/**
 * 테마 스윙 날짜별 기록(최신순).
 * 추천이 있는 날은 보유 기간이 끝난 뒤에(isSwingPublished), 추천이 없는 날은 들고 있는 것이 없으니 바로 공개합니다.
 * 기간을 주지 않으면 처음 기록부터 전부입니다.
 */
export async function swingDays(calendarDays?: number): Promise<SwingDay[]> {
  calendarDays ??= await daysSinceFirst("swing");
  const sql = db();
  const { cal } = await recentCalendar(calendarDays);
  const from = addDays(kstDate(), -calendarDays);
  const [briefs, picks] = await Promise.all([
    sql<{ d: string; status: string; output: unknown; dropped: unknown }[]>`
      select to_char(krx_day,'YYYY-MM-DD') as d, status, output, dropped from swing_briefs
      where krx_day >= ${from} order by krx_day desc
    `,
    sql<{ id: string; d: string; symbol: string; name: string | null; theme: string; reason: string | null;
      evidence: unknown; buy_high: number; stop: number; target: number }[]>`
      select id, to_char(krx_day,'YYYY-MM-DD') as d, symbol, name, theme, reason, evidence, buy_high, stop, target
      from swing_picks where krx_day >= ${from} order by id
    `,
  ]);
  const out: SwingDay[] = [];
  for (const b of briefs) {
    const brief = json<{ themes?: { name?: string; why?: string }[]; noPickReason?: string }>(b.output);
    const dayPicks = picks.filter((p) => p.d === b.d);
    if (dayPicks.length > 0) {
      if (!isSwingPublished(b.d, cal)) {
        const end = holdUntil(b.d, cal);
        out.push({ krxDay: b.d, endDay: end, status: "pending", picks: [],
          note: `추천 ${dayPicks.length}건 — 보유 기간이 끝나는 ${end ? krDay(end) : "정리일"} 장 마감 뒤에 공개합니다` });
        continue;
      }
      out.push({ krxDay: b.d, endDay: holdUntil(b.d, cal), status: "picks", note: null, picks: dayPicks.map((p) => {
        const ev = json<{ title?: string; link?: string }[]>(p.evidence);
        return {
          key: `sw-${p.id}`, symbol: p.symbol, name: p.name ?? p.symbol, theme: p.theme, reason: p.reason,
          themeWhy: brief?.themes?.find((t) => t.name === p.theme)?.why ?? null,
          evidence: Array.isArray(ev) ? ev.map((e) => ({ title: String(e.title ?? ""), link: String(e.link ?? "") })) : [],
          buyHigh: p.buy_high, target: p.target, stop: p.stop,
        };
      }) });
      continue;
    }
    if (b.status === "failed" || !brief) { out.push({ krxDay: b.d, endDay: null, status: "failed", note: "분석에 실패해 추천하지 않음", picks: [] }); continue; }
    const rawDropped = json<{ symbol?: string; why?: string }[]>(b.dropped);
    const proposed = (json<{ themes?: { picks?: { symbol?: string; name?: string }[] }[] }>(b.output)?.themes ?? []).flatMap((t) => t.picks ?? []);
    const dropped = (Array.isArray(rawDropped) ? rawDropped : []).map((x) => ({
      symbol: String(x.symbol ?? ""), why: dropReason(String(x.why ?? "")),
      name: proposed.find((q) => q.symbol === x.symbol)?.name ?? null,
    }));
    const why = brief.noPickReason?.trim()
      || (dropped.length > 0 ? `제안 ${dropped.length}건이 매수 조건(근거 기사·가격·규모)에서 모두 빠짐` : "근거가 충분한 테마가 없음");
    const market = json<{ market?: string }>(b.output)?.market ?? null;
    out.push({ krxDay: b.d, endDay: null, status: "none", note: why, picks: [], market, dropped });
  }
  return out;
}

export type FilteredDetail = {
  /** 종목마다 가장 먼저 걸린 조건 기준. 많이 거른 순 */
  exclusions: { reason: string; count: number }[];
  /** 조건 하나만 못 넘은 종목. 거래대금 큰 순 */
  nearMisses: { symbol: string; name: string | null; reason: string }[];
  /** 조건은 다 넘었지만 사유 확인에서 빠진 종목 */
  droppedAtReason: { symbol: string; name: string | null }[];
  /** 그날 밤 영향 일정 */
  events: { name: string; importance: number }[];
};

/**
 * 추천 없는 날 화면에 바로 보여 줄 "무엇이 왜 걸러졌나". 공개 가능한 날만(아니면 null).
 * 후보 종목 이름과 탈락 조건은 공개해도 되는 정보입니다 — 사지 않은 종목입니다.
 */
export async function filteredDetail(krxDay: string): Promise<FilteredDetail | null> {
  const cal = await loadCalendar(krxDay, addDays(krxDay, 14));
  if (!isPublished(krxDay, cal)) return null;
  const sql = db();
  const [rows, events] = await Promise.all([
    sql<{ symbol: string; name: string | null; excluded_by: string | null; trade_value: string | null; failed: unknown; picked: boolean }[]>`
      select c.symbol, c.name, c.excluded_by, c.metrics->>'tradeValue' as trade_value, c.metrics->'failed' as failed,
             exists (select 1 from selections s where s.krx_day = c.krx_day and s.symbol = c.symbol) as picked
      from candidates c where c.krx_day = ${krxDay}
    `,
    sql<{ name: string; importance: number }[]>`
      select name, importance from market_events where affected_krx_day = ${krxDay} order by importance desc, event_at
    `,
  ]);
  const tally = new Map<string, number>();
  for (const r of rows) {
    if (!r.excluded_by) continue;
    const label = firstRule(r.excluded_by, json<unknown>(r.failed));
    tally.set(label, (tally.get(label) ?? 0) + 1);
  }
  // 걸린 조건이 하나뿐인 종목. 규칙 이름이 있으면 그 개수로, 없으면 사유 문장 개수로 셉니다.
  const oneRule = (r: { excluded_by: string | null; failed: unknown }) => {
    const f = json<unknown>(r.failed);
    return Array.isArray(f) && f.length > 0 ? f.length === 1 : !r.excluded_by!.includes(" / ");
  };
  const nearMisses = rows
    .filter((r) => r.excluded_by && oneRule(r))
    .sort((a, b) => Number(b.trade_value ?? 0) - Number(a.trade_value ?? 0))
    .slice(0, 8)
    .map((r) => ({ symbol: r.symbol, name: r.name, reason: r.excluded_by! }));
  return {
    exclusions: [...tally].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    nearMisses,
    droppedAtReason: rows.filter((r) => !r.excluded_by && !r.picked).map((r) => ({ symbol: r.symbol, name: r.name })),
    events: events.map((e) => ({ name: e.name, importance: e.importance })),
  };
}

// ── 미국 관찰 (src/modules/usScan) ─────────────────────────────────────
// 매매와 관계없는 관찰 목록이라 바로 공개합니다. 실제 매수·계좌 정보는 애초에 없습니다.

export type UsWatchHit = {
  key: string; symbol: string; name: string; sector: string; close: number;
  dayMove: number; fiveDayMove: number; aboveShort: number; aboveLong: number; deepestDip: number;
  daysSinceRecover: number; avgTradeValue: number;
};
export type UsWatchDay = { usDay: string; spxAboveMa60: boolean | null; scanned: number; hits: UsWatchHit[] };

/** 끝난 스캔을 최근 것부터. 차트 일봉은 빼고 읽습니다(usWatchBars). */
export async function usWatchDays(limit = 10): Promise<UsWatchDay[]> {
  const sql = db();
  const runs = await sql<{ d: string; spx: boolean | null; scanned: number }[]>`
    select to_char(us_day,'YYYY-MM-DD') as d, spx_above_ma60 as spx, scanned from us_scan_runs where done order by us_day desc limit ${limit}`;
  if (runs.length === 0) return [];
  const rows = await sql<{ d: string; symbol: string; name: string; sector: string; close: number; day_move: number; five_day_move: number;
    above_short: number; above_long: number; deepest_dip: number; days_since_recover: number; avg_trade_value: string }[]>`
    select to_char(us_day,'YYYY-MM-DD') as d, symbol, name, sector, close, day_move, five_day_move, above_short, above_long,
      deepest_dip, days_since_recover, avg_trade_value
    from us_scan_hits where us_day >= ${runs.at(-1)!.d}
    order by days_since_recover, above_short`;
  return runs.map((r) => ({
    usDay: r.d, spxAboveMa60: r.spx, scanned: r.scanned,
    hits: rows.filter((h) => h.d === r.d).map((h) => ({
      key: `us-${h.d}-${h.symbol}`, symbol: h.symbol, name: h.name, sector: h.sector, close: h.close,
      dayMove: h.day_move, fiveDayMove: h.five_day_move, aboveShort: h.above_short, aboveLong: h.above_long,
      deepestDip: h.deepest_dip, daysSinceRecover: h.days_since_recover, avgTradeValue: Number(h.avg_trade_value),
    })),
  }));
}

/** 관찰 종목의 차트용 일봉. 저장된 값이라 KIS 를 부르지 않습니다. */
export async function usWatchBars(usDay: string, symbol: string): Promise<{ time: string; open: number; high: number; low: number; close: number; volume: number }[]> {
  const [r] = await db()<{ bars: [string, number, number, number, number, number][] }[]>`
    select bars from us_scan_hits where us_day = ${usDay} and symbol = ${symbol}`;
  return (r?.bars ?? []).map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));
}
