// DART 공시를 수집합니다. 실행: npm run dart:collect
//
// 거래일만 받습니다. 휴장일에는 공시가 거의 없고, 우리가 쓰는 건
// "매수일에 공시가 있었나" 이므로 거래일만 있으면 됩니다.
// 중간에 끊겨도 다시 실행하면 이어서 받습니다(disclosure_progress).
import { closeDb, db } from "../src/lib/db.ts";
import { doneDays, fetchDisclosures, markDay, saveDisclosures } from "../src/modules/briefing/dart.ts";

for (const name of ["DATABASE_URL", "DART_API_KEY"]) {
  if (!process.env[name]) {
    console.error(`환경변수 ${name} 가 설정되지 않았습니다.`);
    process.exit(1);
  }
}

try {
  const sql = db();
  // 일봉이 있는 날 = 실제 거래일
  const days = (
    await sql`select distinct to_char(trade_day,'YYYY-MM-DD') d from daily_prices order by d`
  ).map((r) => r.d);
  const done = await doneDays();
  const todo = days.filter((d) => !done.has(d));

  console.log(`거래일 ${days.length}일, 완료 ${done.size}, 남은 ${todo.length}`);
  if (todo.length > 0) console.log(`예상 소요 약 ${Math.ceil((todo.length * 6 * 0.3) / 60)}분\n`);

  const started = Date.now();
  let ok = 0, failed = 0, rows = 0;

  for (const [i, day] of todo.entries()) {
    try {
      const list = await fetchDisclosures(day);
      await saveDisclosures(list);
      await markDay(day, list.length, "done");
      ok++;
      rows += list.length;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await markDay(day, 0, "failed", msg);
      failed++;
      if (failed <= 5) console.error(`  ${day} 실패: ${msg}`);
    }

    const n = i + 1;
    if (n % 50 === 0 || n === todo.length) {
      const mins = (Date.now() - started) / 60_000;
      console.log(
        `${n}/${todo.length}  성공 ${ok} 실패 ${failed}  누적 ${rows.toLocaleString()}건  ` +
          `경과 ${mins.toFixed(1)}분  남은 ${((mins / n) * (todo.length - n)).toFixed(0)}분`,
      );
    }
  }
  console.log(`\n완료: 성공 ${ok}, 실패 ${failed}, 총 ${rows.toLocaleString()}건`);
} finally {
  await closeDb();
}
