// VI(변동성완화장치) 발동 조회와 판정. 종목별로 묻습니다.
//
// 2026-10-04 실측. 전체 목록 조회는 한 번에 30건, 연속조회 없음, 최신순이라
// 장 마감 뒤(넥스트레이드) VI 30건만 오고 정규장 VI 가 잘립니다. 종목코드를 넣으면
// 그 종목의 그날 VI 를 전부 주고, 과거 날짜도 됩니다. 없으면 rt_cd=0 에 0건입니다.
import { db } from "@/lib/db";
import { kisRequest } from "@/lib/kis/client";
import { toCompact } from "@/modules/calendar/date";

const PATH = "/uapi/domestic-stock/v1/quotations/inquire-vi-status";
const TR_ID = "FHPST01390000";

/**
 * 이 시각 이전 발동만 "그날 VI 가 있었다"로 셉니다(HHMMSS).
 * 우리는 15:40 시간외 종가에 삽니다. 그 뒤 넥스트레이드 애프터마켓 VI 는
 * 매수 판단 시점에 알 수 없는 정보입니다.
 */
export const VI_CUTOFF = "153000";

export type ViEvent = {
  /** 발동 시각 HHMMSS */
  at: string;
  /** 1 정적 · 2 동적 (응답 모양으로 추정) */
  kind: string;
  price: number;
  /** 기준가 대비 괴리율(%). 정적이면 정적 기준가, 동적이면 동적 기준가 기준 */
  deviation: number;
};

type ViRow = {
  cntg_vi_hour?: string;
  vi_kind_code?: string;
  vi_prc?: string;
  vi_dprt?: string;
  vi_dmc_dprt?: string;
};

type ViResponse = { rt_cd: string; msg_cd?: string; msg1?: string; output?: ViRow[] };

export function parseViRows(rows: readonly ViRow[]): ViEvent[] {
  return rows
    .filter((r) => r.cntg_vi_hour)
    .map((r) => ({
      at: r.cntg_vi_hour!,
      kind: r.vi_kind_code ?? "",
      price: Number(r.vi_prc ?? 0),
      deviation: Number((r.vi_kind_code === "2" ? r.vi_dmc_dprt : r.vi_dprt) ?? 0),
    }));
}

/** 정규장(15:30 이전)에 한 번이라도 발동했는가. */
export function hadViBeforeCutoff(events: readonly ViEvent[]): boolean {
  return events.some((e) => e.at < VI_CUTOFF);
}

/** 한 종목의 그날 VI 를 전부 받습니다. 실패하면 던집니다 — "없음"과 섞이면 안 됩니다. */
export async function fetchViEvents(code: string, day: string): Promise<ViEvent[]> {
  const { body } = await kisRequest<ViResponse>({
    method: "GET",
    path: PATH,
    trId: TR_ID,
    query: {
      FID_DIV_CLS_CODE: "0",
      FID_COND_SCR_DIV_CODE: "20139",
      FID_MRKT_CLS_CODE: "0",
      FID_INPUT_ISCD: code,
      FID_RANK_SORT_CLS_CODE: "0",
      FID_INPUT_DATE_1: toCompact(day),
      FID_TRGT_CLS_CODE: "",
      FID_TRGT_EXLS_CLS_CODE: "",
    },
  });
  return parseViRows(body.output ?? []);
}

/**
 * 조회 결과를 남깁니다. VI 가 없었어도 vi_checks 에 0건으로 남겨
 * "조회했는데 없음"과 "조회 안 함"을 구분합니다.
 */
export async function saveViCheck(day: string, code: string, events: readonly ViEvent[]): Promise<void> {
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`delete from vi_events where trade_day = ${day} and code = ${code}`;
    if (events.length > 0) {
      await tx`insert into vi_events ${tx(events.map((e) => ({
        trade_day: day, code, at: e.at, kind: e.kind, price: e.price, deviation: e.deviation,
      })))}`;
    }
    await tx`
      insert into vi_checks (trade_day, code, events, before_cutoff)
      values (${day}, ${code}, ${events.length}, ${hadViBeforeCutoff(events)})
      on conflict (trade_day, code) do update
        set events = excluded.events, before_cutoff = excluded.before_cutoff, checked_at = now()
    `;
  });
}

/**
 * 날짜 → 종목 → 정규장 VI 여부. 조회한 종목만 들어 있습니다.
 * 없는 종목은 "모름"이라 규칙이 건너뜁니다.
 */
export async function loadViMap(fromDay: string, toDay: string): Promise<Map<string, Map<string, boolean>>> {
  const sql = db();
  const rows = await sql<{ d: string; code: string; vi: boolean }[]>`
    select to_char(trade_day, 'YYYY-MM-DD') as d, code, before_cutoff as vi
    from vi_checks where trade_day between ${fromDay} and ${toDay}
  `;
  const out = new Map<string, Map<string, boolean>>();
  for (const r of rows) {
    let day = out.get(r.d);
    if (!day) { day = new Map(); out.set(r.d, day); }
    day.set(r.code, r.vi);
  }
  return out;
}
