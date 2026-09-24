// 투자자별 매매동향 수집. D1 의 "외국인 또는 기관 순매수" 조건을 검증합니다.
//
// ⚠️ 이 API 는 한 번에 30일치만 줍니다(일봉은 100일). 2년이면 종목당 17회라
//    전 종목을 받으면 6시간이 넘습니다. D1 후보가 된 적 있는 종목만 받습니다.
import { db } from "@/lib/db";
import { kisRequest } from "@/lib/kis/client";
import { addDays, toCompact } from "@/modules/calendar/date";

const PATH = "/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily";
const TR_ID = "FHPTJ04160001";
/** API 가 한 번에 주는 최대 건수 */
const MAX_ROWS = 30;

type FlowRow = {
  stck_bsop_date?: string;
  stck_clpr?: string;
  frgn_ntby_qty?: string;
  orgn_ntby_qty?: string;
  prsn_ntby_qty?: string;
  frgn_ntby_tr_pbmn?: string;
  orgn_ntby_tr_pbmn?: string;
  prsn_ntby_tr_pbmn?: string;
};

type FlowResponse = {
  rt_cd: string;
  msg_cd?: string;
  msg1?: string;
  output2?: FlowRow[];
};

export type InvestorFlow = {
  code: string;
  tradeDay: string;
  close: number;
  foreignQty: number;
  instQty: number;
  personQty: number;
  /** 백만원 단위 */
  foreignAmt: number;
  instAmt: number;
  personAmt: number;
};

const int = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

/**
 * 한 종목의 투자자별 매매동향을 기간만큼 받습니다.
 * 기준일자 하나를 주면 그날부터 과거 30일을 주므로, 거슬러 올라가며 모읍니다.
 */
export async function fetchFlows(
  code: string,
  fromDay: string,
  toDay: string,
): Promise<InvestorFlow[]> {
  const all = new Map<string, InvestorFlow>();
  let cursor = toDay;

  for (let guard = 0; guard < 40; guard++) {
    if (cursor < fromDay) break;

    const res = await kisRequest<FlowResponse>({
      method: "GET",
      path: PATH,
      trId: TR_ID,
      query: {
        FID_COND_MRKT_DIV_CODE: "J",
        FID_INPUT_ISCD: code,
        FID_INPUT_DATE_1: toCompact(cursor),
        FID_ORG_ADJ_PRC: "",
        FID_ETC_CLS_CODE: "",
      },
    });

    const rows = (res.body.output2 ?? []).filter((r) => r.stck_bsop_date);
    if (rows.length === 0) break;

    let oldest = cursor;
    for (const r of rows) {
      const d = r.stck_bsop_date!;
      const day = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      if (day < oldest) oldest = day;
      if (day < fromDay || day > toDay) continue;
      all.set(day, {
        code,
        tradeDay: day,
        close: int(r.stck_clpr),
        foreignQty: int(r.frgn_ntby_qty),
        instQty: int(r.orgn_ntby_qty),
        personQty: int(r.prsn_ntby_qty),
        foreignAmt: int(r.frgn_ntby_tr_pbmn),
        instAmt: int(r.orgn_ntby_tr_pbmn),
        personAmt: int(r.prsn_ntby_tr_pbmn),
      });
    }

    if (rows.length < MAX_ROWS) break;
    const next = addDays(oldest, -1);
    if (next >= cursor) break; // 진전이 없으면 중단
    cursor = next;
  }

  return [...all.values()].sort((a, b) => a.tradeDay.localeCompare(b.tradeDay));
}

export async function saveFlows(rows: readonly InvestorFlow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => ({
      code: r.code,
      trade_day: r.tradeDay,
      close: r.close,
      foreign_qty: r.foreignQty,
      inst_qty: r.instQty,
      person_qty: r.personQty,
      foreign_amt: r.foreignAmt,
      inst_amt: r.instAmt,
      person_amt: r.personAmt,
    }));
    await sql`
      insert into investor_flows ${sql(chunk)}
      on conflict (code, trade_day) do update set
        close = excluded.close,
        foreign_qty = excluded.foreign_qty, inst_qty = excluded.inst_qty,
        person_qty = excluded.person_qty, foreign_amt = excluded.foreign_amt,
        inst_amt = excluded.inst_amt, person_amt = excluded.person_amt
    `;
  }
  return rows.length;
}

export async function doneFlowCodes(fromDay: string, toDay: string): Promise<Set<string>> {
  const sql = db();
  const rows = await sql<{ code: string }[]>`
    select code from flow_progress
    where status = 'done' and from_day <= ${fromDay} and to_day >= ${toDay}
  `;
  return new Set(rows.map((r) => r.code));
}

export async function markFlow(
  code: string,
  fromDay: string,
  toDay: string,
  rows: number,
  status: "done" | "failed",
  error?: string,
): Promise<void> {
  const sql = db();
  await sql`
    insert into flow_progress (code, from_day, to_day, rows, status, error)
    values (${code}, ${fromDay}, ${toDay}, ${rows}, ${status}, ${error ?? null})
    on conflict (code) do update set
      from_day = excluded.from_day, to_day = excluded.to_day, rows = excluded.rows,
      status = excluded.status, error = excluded.error, updated_at = now()
  `;
}

/** 날짜별·종목별 수급. 백테스트에서 ScreenInput 에 채우기 위한 것입니다. */
export async function loadFlows(
  fromDay: string,
  toDay: string,
): Promise<Map<string, Map<string, { foreignAmt: number; instAmt: number }>>> {
  const sql = db();
  const rows = await sql<{ d: string; code: string; f: string | number; i: string | number }[]>`
    select to_char(trade_day,'YYYY-MM-DD') as d, code,
           foreign_amt as f, inst_amt as i
    from investor_flows
    where trade_day between ${fromDay} and ${toDay}
  `;
  const byDay = new Map<string, Map<string, { foreignAmt: number; instAmt: number }>>();
  for (const r of rows) {
    let day = byDay.get(r.d);
    if (!day) { day = new Map(); byDay.set(r.d, day); }
    day.set(r.code, { foreignAmt: Number(r.f), instAmt: Number(r.i) });
  }
  return byDay;
}
