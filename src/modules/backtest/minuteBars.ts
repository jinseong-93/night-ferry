// 청산일 장 초반 분봉. D2 의 청산 규칙을 검증하기 위한 것입니다.
//
// 일봉에는 시가가 하나뿐이라 "갭 +a% 익절 / -b% 손절 / 아니면 09:05~09:10 시간 청산"
// 세 경우가 전부 "시가에 판다"로 붕괴합니다. 파는 시점을 구분하려면 분봉이 필요합니다.
//
// 한 번 호출하면 지정 시각부터 과거로 120건을 줍니다. 09:30 을 넣으면
// 09:00~09:30 이 한 번에 들어오므로 (종목, 날짜)당 1회면 됩니다.
//
// ⚠️ 과거 조회 한계: 약 1년입니다. 2026-09 시점에서 2025-10-01 은 되고
//    2025-09-01 은 빈 응답이 옵니다. 에러가 아니라 output2 가 비어서 오므로
//    실패로 잡히지 않습니다. 조용히 0건이 쌓이니 주의해야 합니다.
export const MINUTE_HISTORY_FROM = "2025-10-01";
import { db } from "@/lib/db";
import { kisRequest } from "@/lib/kis/client";
import { toCompact } from "@/modules/calendar/date";

const PATH = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice";
const TR_ID = "FHKST03010230";

type Row = {
  stck_bsop_date?: string;
  stck_cntg_hour?: string; // HHMMSS
  stck_prpr?: string;
  stck_oprc?: string;
  stck_hgpr?: string;
  stck_lwpr?: string;
  cntg_vol?: string;
};

type Res = { rt_cd: string; msg1?: string; output2?: Row[] };

export type MinuteBar = {
  code: string;
  tradeDay: string;
  hhmm: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

const int = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

/** 한 종목의 특정 날짜 장 초반 분봉을 받습니다. */
export async function fetchMinuteBars(
  code: string,
  day: string,
  untilHour = "093000",
): Promise<MinuteBar[]> {
  const res = await kisRequest<Res>({
    method: "GET",
    path: PATH,
    trId: TR_ID,
    query: {
      FID_COND_MRKT_DIV_CODE: "J",
      FID_INPUT_ISCD: code,
      FID_INPUT_HOUR_1: untilHour,
      FID_INPUT_DATE_1: toCompact(day),
      FID_PW_DATA_INCU_YN: "Y",
      FID_FAKE_TICK_INCU_YN: "",
    },
  });

  const out: MinuteBar[] = [];
  for (const r of res.body.output2 ?? []) {
    if (!r.stck_cntg_hour || !r.stck_bsop_date) continue;
    const d = r.stck_bsop_date;
    const tradeDay = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    // 요청한 날짜의 것만 씁니다. 응답에 전날이 섞여 옵니다.
    if (tradeDay !== day) continue;
    const close = int(r.stck_prpr);
    if (close <= 0) continue;
    out.push({
      code,
      tradeDay,
      hhmm: r.stck_cntg_hour.slice(0, 4),
      open: int(r.stck_oprc),
      high: int(r.stck_hgpr),
      low: int(r.stck_lwpr),
      close,
      volume: int(r.cntg_vol),
    });
  }
  return out.sort((a, b) => a.hhmm.localeCompare(b.hhmm));
}

export async function saveMinuteBars(rows: readonly MinuteBar[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();
  const chunk = rows.map((r) => ({
    code: r.code, trade_day: r.tradeDay, hhmm: r.hhmm,
    open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume,
  }));
  await sql`
    insert into minute_bars ${sql(chunk)}
    on conflict (code, trade_day, hhmm) do nothing
  `;
  return rows.length;
}

export async function doneMinutes(): Promise<Set<string>> {
  const sql = db();
  const rows = await sql<{ k: string }[]>`
    select code || '|' || to_char(trade_day,'YYYY-MM-DD') as k
    from minute_progress where status = 'done'
  `;
  return new Set(rows.map((r) => r.k));
}

export async function markMinute(
  code: string, day: string, rows: number,
  status: "done" | "failed", error?: string,
): Promise<void> {
  const sql = db();
  await sql`
    insert into minute_progress (code, trade_day, rows, status, error)
    values (${code}, ${day}, ${rows}, ${status}, ${error ?? null})
    on conflict (code, trade_day) do update set
      rows = excluded.rows, status = excluded.status,
      error = excluded.error, updated_at = now()
  `;
}

/** (종목, 날짜) → 분 → 봉 */
export async function loadMinuteBars(): Promise<Map<string, Map<string, MinuteBar>>> {
  const sql = db();
  const rows = await sql<{
    code: string; d: string; hhmm: string;
    open: number; high: number; low: number; close: number; volume: string;
  }[]>`
    select code, to_char(trade_day,'YYYY-MM-DD') as d, hhmm, open, high, low, close, volume
    from minute_bars
  `;
  const m = new Map<string, Map<string, MinuteBar>>();
  for (const r of rows) {
    const key = `${r.code}|${r.d}`;
    let byMin = m.get(key);
    if (!byMin) { byMin = new Map(); m.set(key, byMin); }
    byMin.set(r.hhmm, {
      code: r.code, tradeDay: r.d, hhmm: r.hhmm,
      open: Number(r.open), high: Number(r.high), low: Number(r.low),
      close: Number(r.close), volume: Number(r.volume),
    });
  }
  return m;
}
