// 미국 S&P500 종목 일봉과 SPX 지수를 연구 DB 에 모읍니다. 실행: npm run us:collect [-- 시작일 종료일]
//
// 종목 목록은 data/us-sp500.csv(2026-11-06 기준 구성 종목)입니다. 기본 기간은 2020-01-01 ~ 마지막으로 끝난 미국 장.
// 종목당 호출 약 20회(100건씩) + 거래소 찾기 1~3회라 500종목이면 1만 회 남짓입니다. 한 시간 안팎 걸립니다.
// 중간에 끊겨도 다시 실행하면 끝난 종목은 건너뜁니다(us_collect_progress). 처음부터 받으려면 --fresh.
// 최신 일봉만 더 받으려면 시작일을 줍니다. 예: npm run us:collect -- 2026-10-01 → 그 뒤만 받아 10분 남짓.
// 한 번 찾은 거래소·표기는 다시 찾지 않습니다.
// 조회만 합니다. 주문은 없습니다.
import { readFileSync } from "node:fs";
import { closeDb, db } from "../src/lib/db.ts";
import { getRateLimitHits } from "../src/lib/kis/client.ts";
import { fetchUsDaily, fetchUsIndex, findUsListing, lastCompleteUsDay, saveUsDaily } from "../src/modules/backtest/usPrices.ts";

for (const name of ["DATABASE_URL", "KIS_APP_KEY", "KIS_APP_SECRET", "KIS_ACCOUNT_NO"]) {
  if (!process.env[name]) {
    console.error(`환경변수 ${name} 가 설정되지 않았습니다.`);
    process.exit(1);
  }
}

const args = process.argv.slice(2);
const fresh = args.includes("--fresh");
const [fromArg, toArg] = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const fromDay = fromArg ?? "2020-01-01";
const toDay = toArg ?? lastCompleteUsDay();

const symbols = readFileSync(new URL("../data/us-sp500.csv", import.meta.url), "utf8")
  .split("\n").filter((l) => l && !l.startsWith("#")).slice(1).map((l) => l.split(",")[0].trim()).filter(Boolean);

const sql = db();
const started = Date.now();
const fmtMin = (ms) => `${(ms / 60000).toFixed(1)}분`;

try {
  console.log(`미국 일봉 수집 · ${symbols.length}종목 · ${fromDay} ~ ${toDay} (동부 날짜)`);

  // 1) 지수. 시장 필터용이라 먼저 받습니다.
  for (const code of ["SPX"]) {
    const rows = await fetchUsIndex(code, fromDay, toDay);
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500).map((r) => ({ index_code: code, trade_day: r.tradeDay, open: r.open, high: r.high, low: r.low, close: r.close }));
      await sql`insert into us_index_daily ${sql(chunk)} on conflict (index_code, trade_day) do update set close = excluded.close, open = excluded.open, high = excluded.high, low = excluded.low`;
    }
    console.log(`  지수 ${code} ${rows.length}일`);
  }

  // 2) 종목
  const done = new Map((fresh ? [] : await sql`select symbol, exch, kis_symbol, status from us_collect_progress
    where from_day <= ${fromDay} and to_day >= ${toDay}`).map((r) => [r.symbol, r]));
  const known = new Map((await sql`select symbol, exch, kis_symbol from us_collect_progress where status = 'done' and exch is not null`)
    .map((r) => [r.symbol, { exch: r.exch, kisSymbol: r.kis_symbol }]));
  let ok = 0, skipped = 0, failed = 0, notFound = 0, rowsTotal = 0;
  for (const [i, symbol] of symbols.entries()) {
    const prev = done.get(symbol);
    if (prev && (prev.status === "done" || prev.status === "not_found")) { skipped++; continue; }
    try {
      const listing = known.get(symbol) ?? (await findUsListing(symbol, toDay));
      if (!listing) {
        notFound++;
        await sql`insert into us_collect_progress (symbol, from_day, to_day, status, error) values (${symbol}, ${fromDay}, ${toDay}, 'not_found', '세 거래소 모두 일봉 없음')
          on conflict (symbol) do update set from_day = excluded.from_day, to_day = excluded.to_day, status = excluded.status, error = excluded.error, updated_at = now()`;
        console.log(`  [${i + 1}/${symbols.length}] ${symbol} 못 찾음`);
        continue;
      }
      const rows = await fetchUsDaily(symbol, listing.kisSymbol, listing.exch, fromDay, toDay);
      await saveUsDaily(rows);
      rowsTotal += rows.length;
      ok++;
      await sql`insert into us_collect_progress (symbol, exch, kis_symbol, from_day, to_day, rows, status)
        values (${symbol}, ${listing.exch}, ${listing.kisSymbol}, ${fromDay}, ${toDay}, ${rows.length}, 'done')
        on conflict (symbol) do update set exch = excluded.exch, kis_symbol = excluded.kis_symbol,
          from_day = least(us_collect_progress.from_day, excluded.from_day),
          to_day = excluded.to_day, rows = excluded.rows, status = excluded.status, error = null, updated_at = now()`;
    } catch (e) {
      failed++;
      const msg = e instanceof Error ? e.message : String(e);
      await sql`insert into us_collect_progress (symbol, from_day, to_day, status, error) values (${symbol}, ${fromDay}, ${toDay}, 'failed', ${msg})
        on conflict (symbol) do update set status = excluded.status, error = excluded.error, updated_at = now()`;
      console.log(`  [${i + 1}/${symbols.length}] ${symbol} 실패: ${msg}`);
    }
    if ((i + 1) % 25 === 0) {
      const spent = Date.now() - started;
      const left = (spent / (i + 1)) * (symbols.length - i - 1);
      console.log(`  ${i + 1}/${symbols.length} · 성공 ${ok} · 건너뜀 ${skipped} · 못 찾음 ${notFound} · 실패 ${failed} · ${rowsTotal.toLocaleString()}행 · 경과 ${fmtMin(spent)} · 남은 시간 약 ${fmtMin(left)}`);
    }
  }

  console.log(`\n끝 · 성공 ${ok} · 건너뜀(이미 받음) ${skipped} · 못 찾음 ${notFound} · 실패 ${failed} · ${rowsTotal.toLocaleString()}행 · ${fmtMin(Date.now() - started)} · 초당 한도 재시도 ${getRateLimitHits()}회`);
  if (failed > 0) console.log("실패한 종목은 다시 실행하면 그것만 다시 받습니다.");
  const [cnt] = await sql`select count(distinct symbol) as s, count(*) as n, min(trade_day)::text as a, max(trade_day)::text as b from us_daily_prices`;
  console.log(`연구 DB 미국 일봉: ${cnt.s}종목 · ${Number(cnt.n).toLocaleString()}행 · ${cnt.a} ~ ${cnt.b}`);
} finally {
  await closeDb();
}
