// 미국 주식 일봉 수집(연구용). KIS 해외주식 기간별시세로 받아 us_daily_prices 에 넣습니다.
//
// 응답 형식은 2026-11-06 실제 호출로 확인했습니다(npm run probe:us, context-notes 같은 날짜).
//   - HHDFS76240000: 기준일(BYMD)부터 과거로 최대 100건. MODP=1 이 수정주가(분할·배당 반영)
//   - 필드 xymd(YYYYMMDD) open high low clos tvol(주) tamt(달러). 가격은 소수 넷째 자리까지 옵니다
//   - 장이 열려 있는 날의 행도 섞여 옵니다(장중 값). 완성된 날까지만 저장합니다
// 가격은 금액 정수 규칙(CLAUDE.md)에 맞춰 1/10000 달러 정수로 저장합니다. 수정주가가 넷째 자리까지라 센트로는 깎입니다.
// 지수(SPX)는 FHKST03030100 으로 받습니다. 이 API 는 종목에는 원주가만 줘서 종목에는 쓰지 않습니다.
import { db } from "@/lib/db";
import { kisRequest } from "@/lib/kis/client";
import { addDays, toCompact } from "@/modules/calendar/date";
import { instantToEt } from "@/modules/calendar/timezone";

/** 1달러 = 10000. 가격 저장 단위 */
export const PRICE_SCALE = 10_000;
/** 시도할 거래소. 종목마다 어디 상장인지 몰라서 차례로 봅니다 */
export const US_EXCHANGES = ["NAS", "NYS", "AMS"] as const;
const MAX_ROWS = 100;

export type UsDaily = {
  symbol: string;
  tradeDay: string;
  /** 1/10000 달러 */
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** 달러 */
  tradeValue: number;
};

type DailyRow = { xymd?: string; open?: string; high?: string; low?: string; clos?: string; tvol?: string; tamt?: string };

const scaled = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * PRICE_SCALE) : 0;
};
const whole = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const ymd = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/** 응답 한 행 → 일봉. 날짜가 없거나 종가가 0 이하면 null */
export function parseUsRow(symbol: string, r: DailyRow): UsDaily | null {
  if (!r.xymd || !/^\d{8}$/.test(r.xymd)) return null;
  const close = scaled(r.clos);
  if (close <= 0) return null;
  return {
    symbol, tradeDay: ymd(r.xymd), open: scaled(r.open), high: scaled(r.high), low: scaled(r.low), close,
    volume: whole(r.tvol), tradeValue: whole(r.tamt),
  };
}

/**
 * 장이 끝나 값이 확정된 마지막 미국 날짜(동부). 동부 17시 이후면 오늘, 아니면 어제.
 * 주말·휴장일은 그날 행이 애초에 없으니 따로 따지지 않습니다.
 */
export function lastCompleteUsDay(now: Date = new Date()): string {
  const et = instantToEt(now);
  return et.hour >= 17 ? et.date : addDays(et.date, -1);
}

/** KIS 가 받을 법한 티커 표기. BRK.B 같은 클래스 주식은 표기를 몰라 몇 가지를 시도합니다. */
export function symbolVariants(symbol: string): string[] {
  return symbol.includes(".") ? [symbol, symbol.replace(".", "/"), symbol.replace(".", "")] : [symbol];
}

/** 한 종목·한 거래소에서 기간만큼. 최신부터 100건씩 거슬러 올라갑니다. */
export async function fetchUsDaily(symbol: string, kisSymbol: string, exch: string, fromDay: string, toDay: string): Promise<UsDaily[]> {
  const all = new Map<string, UsDaily>();
  let cursor = toDay;
  for (let guard = 0; guard < 60 && cursor >= fromDay; guard++) {
    const res = await kisRequest<{ rt_cd: string; output2?: DailyRow[] }>({
      method: "GET", path: "/uapi/overseas-price/v1/quotations/dailyprice", trId: "HHDFS76240000",
      query: { AUTH: "", EXCD: exch, SYMB: kisSymbol, GUBN: "0", BYMD: toCompact(cursor), MODP: "1" },
    });
    const rows = res.body.output2 ?? [];
    let oldest = cursor;
    for (const r of rows) {
      const d = parseUsRow(symbol, r);
      if (!d) continue;
      if (d.tradeDay < oldest) oldest = d.tradeDay;
      if (d.tradeDay >= fromDay && d.tradeDay <= toDay) all.set(d.tradeDay, d);
    }
    if (rows.length < MAX_ROWS) break;
    const next = addDays(oldest, -1);
    if (next >= cursor) break;
    cursor = next;
  }
  return [...all.values()].sort((a, b) => a.tradeDay.localeCompare(b.tradeDay));
}

/**
 * 거래소·표기를 바꿔 가며 처음으로 일봉이 나오는 조합을 찾습니다. 못 찾으면 null.
 * 먼저 최근 100건만 받아 보고, 나오면 그 조합으로 전체 기간을 받습니다.
 */
export async function findUsListing(symbol: string, toDay: string): Promise<{ exch: string; kisSymbol: string } | null> {
  for (const kisSymbol of symbolVariants(symbol)) {
    for (const exch of US_EXCHANGES) {
      try {
        const rows = await fetchUsDaily(symbol, kisSymbol, exch, addDays(toDay, -10), toDay);
        if (rows.length > 0) return { exch, kisSymbol };
      } catch {
        // 없는 조합이면 에러로 옵니다. 다음 조합으로 넘어갑니다.
      }
    }
  }
  return null;
}

export async function saveUsDaily(rows: readonly UsDaily[]): Promise<void> {
  const sql = db();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({
      symbol: r.symbol, trade_day: r.tradeDay, open: r.open, high: r.high, low: r.low, close: r.close,
      volume: r.volume, trade_value: r.tradeValue,
    }));
    await sql`
      insert into us_daily_prices ${sql(chunk)}
      on conflict (symbol, trade_day) do update set
        open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close,
        volume = excluded.volume, trade_value = excluded.trade_value
    `;
  }
}

type IndexRow = { stck_bsop_date?: string; ovrs_nmix_prpr?: string; ovrs_nmix_oprc?: string; ovrs_nmix_hgpr?: string; ovrs_nmix_lwpr?: string };

/** 지수 일봉(예: SPX). 날짜 구간으로 받고, 한 번에 100건이 안 넘게 120일씩 끊어 받습니다. */
export async function fetchUsIndex(code: string, fromDay: string, toDay: string): Promise<{ tradeDay: string; open: number; high: number; low: number; close: number }[]> {
  const out = new Map<string, { tradeDay: string; open: number; high: number; low: number; close: number }>();
  for (let a = fromDay; a <= toDay; a = addDays(a, 121)) {
    const b = addDays(a, 120) < toDay ? addDays(a, 120) : toDay;
    const res = await kisRequest<{ rt_cd: string; output2?: IndexRow[] }>({
      method: "GET", path: "/uapi/overseas-price/v1/quotations/inquire-daily-chartprice", trId: "FHKST03030100",
      query: { FID_COND_MRKT_DIV_CODE: "N", FID_INPUT_ISCD: code, FID_INPUT_DATE_1: toCompact(a), FID_INPUT_DATE_2: toCompact(b), FID_PERIOD_DIV_CODE: "D" },
    });
    for (const r of res.body.output2 ?? []) {
      if (!r.stck_bsop_date) continue;
      const close = scaled(r.ovrs_nmix_prpr);
      if (close <= 0) continue;
      const day = ymd(r.stck_bsop_date);
      out.set(day, { tradeDay: day, open: scaled(r.ovrs_nmix_oprc), high: scaled(r.ovrs_nmix_hgpr), low: scaled(r.ovrs_nmix_lwpr), close });
    }
  }
  return [...out.values()].sort((x, y) => x.tradeDay.localeCompare(y.tradeDay));
}
