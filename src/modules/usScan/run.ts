// 미국 관찰 탭 배치 — S&P500 을 KIS 일봉으로 훑어 이평선 눌림목 모양(maScan)인 종목과 차트용 일봉을 운영 DB 에 저장합니다.
//
// 조회만 합니다. 주문과 관계없고 매매 신호도 아닙니다(관찰용). 공개 화면은 저장된 값만 읽어 방문자가 KIS 를 부르지 않습니다.
// 상태 기반·멱등입니다(CLAUDE.md 안전 규칙 4). 데이터 기준일(마지막으로 끝난 미국 장)마다 한 번 돌고,
// 시간 안에 못 끝내면 진행 위치를 남겨 다음 호출이 이어 갑니다. 같은 기준일이 끝났으면 아무것도 하지 않습니다.
import { db } from "@/lib/db";
import type { Bar } from "@/modules/backtest/engine";
import { SCAN_DEFAULTS, scanMaHold } from "@/modules/backtest/maScan";
import { fetchUsDaily, fetchUsIndex, findUsListing, lastCompleteUsDay, PRICE_SCALE, type UsDaily } from "@/modules/backtest/usPrices";
import { addDays } from "@/modules/calendar/date";
import { SP500 } from "@/modules/usScan/sp500";

/** 차트용 일봉 한 개 — [날짜, 시, 고, 저, 종(달러), 거래량] */
export type CompactBar = [string, number, number, number, number, number];

/** 판정용 일봉. market 은 판정에 쓰지 않아 형식만 맞춥니다. */
export function toBars(rows: readonly UsDaily[]): Bar[] {
  return rows.map((r) => ({
    code: r.symbol, market: "KOSPI", tradeDay: r.tradeDay,
    open: r.open / PRICE_SCALE, high: r.high / PRICE_SCALE, low: r.low / PRICE_SCALE, close: r.close / PRICE_SCALE,
    volume: r.volume, tradeValue: r.tradeValue,
  }));
}

export function compactBars(rows: readonly UsDaily[]): CompactBar[] {
  const d = (v: number) => Math.round((v / PRICE_SCALE) * 100) / 100;
  return rows.map((r) => [r.tradeDay, d(r.open), d(r.high), d(r.low), d(r.close), r.volume]);
}

/** 종가가 n일 이동평균 위인가. 값이 모자라면 null */
export function closeAboveMa(closes: readonly number[], n: number): boolean | null {
  if (closes.length < n) return null;
  const tail = closes.slice(-n);
  return closes[closes.length - 1]! > tail.reduce((a, b) => a + b, 0) / n;
}

export type UsScanResult = { usDay: string | null; status: "done" | "partial" | "already" | "nodata"; scanned: number; hits: number; failed: number };

// 판정에 거래일 80개쯤 필요합니다. 달력 150일이면 100건 한 번 호출로 들어옵니다.
const SCAN_SPAN_DAYS = 150;
// 차트는 60일선을 그리고도 6개월쯤 보이게 더 길게 받습니다(관찰 종목만).
const CHART_SPAN_DAYS = 300;
// 못 찾은 종목은 사흘 뒤에 다시 찾아봅니다. findUsListing 은 일시적인 KIS 에러도 "못 찾음"으로 돌려줘서 길게 두면 종목이 오래 빠집니다.
const RECHECK_DAYS = 3;

/**
 * deadline(ms 시각)까지 이어서 훑습니다. 리스(lease)로 같은 기준일을 두 호출이 동시에 돌지 않게 합니다.
 */
export async function runUsScan(deadline: number): Promise<UsScanResult> {
  const sql = db();
  // 1) 데이터 기준일 — 휴장일이면 그 전 거래일이 됩니다. AAPL 의 마지막 일봉 날짜로 정합니다.
  const probe = await fetchUsDaily("AAPL", "AAPL", "NAS", addDays(lastCompleteUsDay(), -10), lastCompleteUsDay());
  const usDay = probe.at(-1)?.tradeDay ?? null;
  if (!usDay) return { usDay: null, status: "nodata", scanned: 0, hits: 0, failed: 0 };

  await sql`insert into us_scan_runs (us_day) values (${usDay}) on conflict (us_day) do nothing`;
  const [run] = await sql<{ next_index: number; done: boolean }[]>`
    update us_scan_runs set lease_until = now() + interval '6 minutes', started_at = coalesce(started_at, now())
    where us_day = ${usDay} and not done and (lease_until is null or lease_until < now())
    returning next_index, done`;
  if (!run) return { usDay, status: "already", scanned: 0, hits: 0, failed: 0 };

  const listings = new Map((await sql<{ symbol: string; exch: string | null; kis_symbol: string | null; checked_at: Date }[]>`
    select symbol, exch, kis_symbol, checked_at from us_listing`).map((r) => [r.symbol, r]));

  let i = run.next_index, scanned = 0, hits = 0, failed = 0;
  for (; i < SP500.length && Date.now() < deadline; i++) {
    const [symbol, name, sector] = SP500[i]!;
    try {
      let l = listings.get(symbol);
      const stale = !l || (l.exch === null && Date.now() - l.checked_at.getTime() > RECHECK_DAYS * 86_400_000);
      if (stale) {
        const found = await findUsListing(symbol, usDay);
        await sql`insert into us_listing (symbol, exch, kis_symbol, checked_at) values (${symbol}, ${found?.exch ?? null}, ${found?.kisSymbol ?? null}, now())
          on conflict (symbol) do update set exch = excluded.exch, kis_symbol = excluded.kis_symbol, checked_at = now()`;
        l = { symbol, exch: found?.exch ?? null, kis_symbol: found?.kisSymbol ?? null, checked_at: new Date() };
      }
      if (!l!.exch || !l!.kis_symbol) continue;
      const rows = await fetchUsDaily(symbol, l!.kis_symbol, l!.exch, addDays(usDay, -SCAN_SPAN_DAYS), usDay);
      scanned++;
      if (rows.at(-1)?.tradeDay !== usDay) continue; // 그날 일봉이 없는 종목(거래정지 등)은 뺍니다
      const h = scanMaHold(toBars(rows), SCAN_DEFAULTS);
      if (!h) continue;
      const chart = await fetchUsDaily(symbol, l!.kis_symbol, l!.exch, addDays(usDay, -CHART_SPAN_DAYS), usDay);
      await sql`insert into us_scan_hits ${sql({
        us_day: usDay, symbol, name, sector, close: h.close, day_move: h.dayMove, five_day_move: h.fiveDayMove,
        above_short: h.aboveShort, above_long: h.aboveLong, deepest_dip: h.deepestDip, days_since_recover: h.daysSinceRecover,
        avg_trade_value: Math.round(h.avgTradeValue), bars: sql.json(compactBars(chart)),
      })} on conflict (us_day, symbol) do nothing`;
      hits++;
    } catch {
      failed++;
    }
    if (i % 20 === 0) await sql`update us_scan_runs set next_index = ${i + 1} where us_day = ${usDay}`;
  }

  const done = i >= SP500.length;
  let spxAbove: boolean | null = null;
  if (done) {
    const spx = await fetchUsIndex("SPX", addDays(usDay, -130), usDay).catch(() => []);
    spxAbove = closeAboveMa(spx.map((r) => r.close), 60);
    // 공개 화면은 최근 것만 봅니다. 운영 DB 용량(500MB) 때문에 90일 지난 차트 일봉은 지웁니다.
    await sql`update us_scan_hits set bars = '[]'::jsonb where us_day < ${addDays(usDay, -90)} and bars <> '[]'::jsonb`;
  }
  await sql`update us_scan_runs set next_index = ${i}, done = ${done}, lease_until = null,
    scanned = scanned + ${scanned}, failed = failed + ${failed},
    hits = (select count(*) from us_scan_hits where us_day = ${usDay}),
    spx_above_ma60 = coalesce(${spxAbove}, spx_above_ma60), finished_at = ${done ? sql`now()` : null}
    where us_day = ${usDay}`;
  return { usDay, status: done ? "done" : "partial", scanned, hits, failed };
}
