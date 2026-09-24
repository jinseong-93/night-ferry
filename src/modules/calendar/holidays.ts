// KIS 국내휴장일조회(CTCA0903R)로 거래일 달력을 채웁니다.
//
// ★ 공식 문서 경고: 이 API는 당사 원장서비스와 연관되어 있어 단시간 내 다수 호출 시
//   서비스에 영향을 줄 수 있으므로 "가급적 1일 1회" 호출해야 합니다.
//   따라서 결과를 krx_calendar 에 캐시하고, 하루 한 번만 동기화합니다.
//   https://github.com/koreainvestment/open-trading-api/tree/main/examples_llm/domestic_stock/chk_holiday
import { db, writeLog } from "@/lib/db";
import { kisRequest } from "@/lib/kis/client";
import { fromCompact, toCompact } from "@/modules/calendar/date";

const PATH = "/uapi/domestic-stock/v1/quotations/chk-holiday";
const TR_ID = "CTCA0903R";
const SYNC_TRIGGER = "calendar_sync";

/** 응답 한 행. 값은 전부 "Y" / "N" 문자열입니다. */
type HolidayRow = {
  bass_dt: string; // 기준일자 YYYYMMDD
  bzdy_yn: string; // 영업일여부
  tr_day_yn: string; // 거래일여부
  opnd_yn: string; // 개장일여부 ← 주문 가능 여부는 이것을 씁니다
  sttl_day_yn: string; // 결제일여부
};

type HolidayResponse = {
  rt_cd: string;
  msg_cd?: string;
  msg1?: string;
  output?: HolidayRow | HolidayRow[];
  ctx_area_fk?: string;
  ctx_area_nk?: string;
};

export type CalendarDay = {
  krxDay: string; // YYYY-MM-DD
  isOpen: boolean;
  isBusinessDay: boolean;
  isTradingDay: boolean;
  isSettlementDay: boolean;
};

const yn = (v: string | undefined) => v === "Y";

/**
 * 기준일자부터의 휴장일 정보를 전부 가져옵니다. 연속조회를 끝까지 따라갑니다.
 * maxPages 는 무한 루프를 막는 안전장치입니다.
 */
export async function fetchCalendar(fromDay: string, maxPages = 10): Promise<CalendarDay[]> {
  const days: CalendarDay[] = [];
  let fk = "";
  let nk = "";
  let trCont = "";

  for (let page = 0; page < maxPages; page++) {
    const res = await kisRequest<HolidayResponse>({
      method: "GET",
      path: PATH,
      trId: TR_ID,
      query: { BASS_DT: toCompact(fromDay), CTX_AREA_FK: fk, CTX_AREA_NK: nk },
      trCont,
    });

    const output = res.body.output;
    const rows = output === undefined ? [] : Array.isArray(output) ? output : [output];
    for (const r of rows) {
      if (!r.bass_dt) continue;
      days.push({
        krxDay: fromCompact(r.bass_dt),
        isOpen: yn(r.opnd_yn),
        isBusinessDay: yn(r.bzdy_yn),
        isTradingDay: yn(r.tr_day_yn),
        isSettlementDay: yn(r.sttl_day_yn),
      });
    }

    // "M"(다음 페이지 있음) / "F"(첫 페이지, 다음 있음) 이면 이어서 조회합니다.
    if (res.trCont !== "M" && res.trCont !== "F") break;
    fk = res.body.ctx_area_fk ?? "";
    nk = res.body.ctx_area_nk ?? "";
    trCont = "N";
  }

  return days;
}

/** 가져온 달력을 krx_calendar 에 upsert 합니다. */
export async function saveCalendar(days: CalendarDay[]): Promise<number> {
  if (days.length === 0) return 0;
  const sql = db();
  for (const d of days) {
    await sql`
      insert into krx_calendar (krx_day, is_open, is_business_day, is_trading_day, is_settlement_day)
      values (${d.krxDay}, ${d.isOpen}, ${d.isBusinessDay}, ${d.isTradingDay}, ${d.isSettlementDay})
      on conflict (krx_day) do update
        set is_open           = excluded.is_open,
            is_business_day   = excluded.is_business_day,
            is_trading_day    = excluded.is_trading_day,
            is_settlement_day = excluded.is_settlement_day,
            updated_at        = now()
    `;
  }
  return days.length;
}

/** 오늘 이미 동기화했는지. 1일 1회 제한을 지키기 위한 확인입니다. */
async function syncedToday(): Promise<boolean> {
  const sql = db();
  const rows = await sql<{ ok: number }[]>`
    select 1 as ok from run_logs
    where trigger = ${SYNC_TRIGGER}
      and status = 'done'
      and created_at >= date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'
    limit 1
  `;
  return rows.length > 0;
}

/**
 * 달력 동기화. 하루 한 번만 실제 호출합니다.
 * force 는 개발 중 수동 실행용이며, 운영 경로에서는 쓰지 마세요.
 */
export async function syncCalendar(
  fromDay: string,
  opts: { force?: boolean } = {},
): Promise<{ synced: boolean; count: number; reason?: string }> {
  if (!opts.force && (await syncedToday())) {
    return { synced: false, count: 0, reason: "오늘 이미 동기화했습니다 (1일 1회 제한)" };
  }

  try {
    const days = await fetchCalendar(fromDay);
    const count = await saveCalendar(days);
    await writeLog(SYNC_TRIGGER, "done", `${fromDay} 기준 ${count}일 저장`);
    return { synced: true, count };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog(SYNC_TRIGGER, "error", msg);
    throw e;
  }
}
