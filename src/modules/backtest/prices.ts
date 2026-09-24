// 과거 일봉 수집. inquire-daily-itemchartprice 로 받아 daily_prices 에 넣습니다.
//
// 이 API 는 한 번에 최대 100건을 줍니다. 2년치(약 500 거래일)는 종목당 5~6회 호출입니다.
// 전 종목이면 1만 회가 넘어 한 시간 이상 걸리므로 반드시 재개 가능해야 합니다.
import { db } from "@/lib/db";
import { kisRequest } from "@/lib/kis/client";
import { addDays, toCompact } from "@/modules/calendar/date";

const PATH = "/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice";
const TR_ID = "FHKST03010100";
/** API 가 한 번에 주는 최대 건수 */
const MAX_ROWS = 100;

type ChartRow = {
  stck_bsop_date?: string; // 영업일자 YYYYMMDD
  stck_oprc?: string; // 시가
  stck_hgpr?: string; // 고가
  stck_lwpr?: string; // 저가
  stck_clpr?: string; // 종가
  acml_vol?: string; // 거래량
  acml_tr_pbmn?: string; // 거래대금
  flng_cls_code?: string; // 락 구분
  prtt_rate?: string; // 분할 비율
};

type ChartResponse = {
  rt_cd: string;
  msg_cd?: string;
  msg1?: string;
  output1?: Record<string, string>;
  output2?: ChartRow[];
};

export type DailyPrice = {
  code: string;
  tradeDay: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tradeValue: number;
  flagCode: string | null;
  splitRate: number | null;
};

const int = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

/**
 * 한 종목의 일봉을 기간만큼 받습니다.
 *
 * 수정주가(fid_org_adj_prc=0)를 씁니다. 액면분할 등이 소급 반영되어
 * 종가와 다음 날 시가가 같은 기준으로 비교됩니다. 원주가를 쓰면 분할일에
 * 수익률이 엉뚱하게 계산됩니다.
 */
export async function fetchDailyPrices(
  code: string,
  fromDay: string,
  toDay: string,
): Promise<DailyPrice[]> {
  const all = new Map<string, DailyPrice>();
  let cursorEnd = toDay;

  // 최신부터 100건씩 거슬러 올라갑니다.
  for (let guard = 0; guard < 40; guard++) {
    if (cursorEnd < fromDay) break;

    const res = await kisRequest<ChartResponse>({
      method: "GET",
      path: PATH,
      trId: TR_ID,
      query: {
        FID_COND_MRKT_DIV_CODE: "J",
        FID_INPUT_ISCD: code,
        FID_INPUT_DATE_1: toCompact(fromDay),
        FID_INPUT_DATE_2: toCompact(cursorEnd),
        FID_PERIOD_DIV_CODE: "D",
        FID_ORG_ADJ_PRC: "0",
      },
    });

    const rows = (res.body.output2 ?? []).filter((r) => r.stck_bsop_date);
    if (rows.length === 0) break;

    let oldest = cursorEnd;
    for (const r of rows) {
      const d = r.stck_bsop_date!;
      const day = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      if (day < fromDay || day > toDay) continue;
      if (day < oldest) oldest = day;
      // 종가가 0인 행은 거래가 없던 날이라 버립니다.
      const close = int(r.stck_clpr);
      if (close <= 0) continue;
      all.set(day, {
        code,
        tradeDay: day,
        open: int(r.stck_oprc),
        high: int(r.stck_hgpr),
        low: int(r.stck_lwpr),
        close,
        volume: int(r.acml_vol),
        tradeValue: int(r.acml_tr_pbmn),
        flagCode: r.flng_cls_code || null,
        splitRate: r.prtt_rate ? Number(r.prtt_rate) : null,
      });
    }

    // 100건 미만이면 더 받을 게 없습니다.
    if (rows.length < MAX_ROWS) break;
    // 가장 오래된 날의 하루 전부터 다시 받습니다.
    const next = addDays(oldest, -1);
    if (next >= cursorEnd) break; // 진전이 없으면 중단 (무한 루프 방지)
    cursorEnd = next;
  }

  return [...all.values()].sort((a, b) => a.tradeDay.localeCompare(b.tradeDay));
}

/** 일봉을 저장합니다. */
export async function saveDailyPrices(rows: readonly DailyPrice[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => ({
      code: r.code,
      trade_day: r.tradeDay,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: r.volume,
      trade_value: r.tradeValue,
      flag_code: r.flagCode,
      split_rate: r.splitRate,
    }));
    await sql`
      insert into daily_prices ${sql(chunk)}
      on conflict (code, trade_day) do update set
        open = excluded.open, high = excluded.high, low = excluded.low,
        close = excluded.close, volume = excluded.volume,
        trade_value = excluded.trade_value, flag_code = excluded.flag_code,
        split_rate = excluded.split_rate
    `;
  }
  return rows.length;
}

/** 이미 수집을 끝낸 종목 코드. 재개할 때 건너뛰기 위한 것입니다. */
export async function doneCodes(fromDay: string, toDay: string): Promise<Set<string>> {
  const sql = db();
  const rows = await sql<{ code: string }[]>`
    select code from collect_progress
    where status = 'done' and from_day <= ${fromDay} and to_day >= ${toDay}
  `;
  return new Set(rows.map((r) => r.code));
}

export async function markProgress(
  code: string,
  fromDay: string,
  toDay: string,
  rows: number,
  status: "done" | "failed",
  error?: string,
): Promise<void> {
  const sql = db();
  await sql`
    insert into collect_progress (code, from_day, to_day, rows, status, error)
    values (${code}, ${fromDay}, ${toDay}, ${rows}, ${status}, ${error ?? null})
    on conflict (code) do update set
      from_day = excluded.from_day, to_day = excluded.to_day, rows = excluded.rows,
      status = excluded.status, error = excluded.error, updated_at = now()
  `;
}
