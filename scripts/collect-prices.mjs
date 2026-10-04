// 과거 일봉을 수집합니다. 실행: npm run prices:collect [년수] 또는 [-- 시작일 종료일]
//
// 전 종목 2년치면 1만 회 넘게 호출하므로 한 시간 이상 걸립니다.
// 중간에 끊겨도 다시 실행하면 이어서 받습니다(collect_progress).
import { closeDb } from "../src/lib/db.ts";
import { getRateLimitHits } from "../src/lib/kis/client.ts";
import {
  doneCodes,
  fetchDailyPrices,
  markProgress,
  saveDailyPrices,
} from "../src/modules/backtest/prices.ts";
import { loadUniverse } from "../src/modules/backtest/store.ts";

for (const name of ["DATABASE_URL", "KIS_APP_KEY", "KIS_APP_SECRET", "KIS_ACCOUNT_NO"]) {
  if (!process.env[name]) {
    console.error(`환경변수 ${name} 가 설정되지 않았습니다.`);
    process.exit(1);
  }
}

// 날짜 두 개를 주면 그 범위를, 아니면 오늘부터 N년 전까지 받습니다.
// 범위를 주는 쪽은 이미 받은 구간 앞으로 늘릴 때 씁니다(2020 ~ 2024-09, context-notes 2026-10-04).
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const [a1, a2] = process.argv.slice(2);
let fromDay, toDay, label;
if (DATE.test(a1 ?? "") && DATE.test(a2 ?? "")) {
  [fromDay, toDay] = [a1, a2];
  label = "지정 범위";
} else {
  const years = Number(a1 ?? 2);
  const today = new Date();
  toDay = today.toISOString().slice(0, 10);
  fromDay = new Date(today.getTime() - years * 365 * 86_400_000).toISOString().slice(0, 10);
  label = `${years}년`;
}
if (fromDay > toDay) {
  console.error(`시작일(${fromDay})이 종료일(${toDay})보다 늦습니다.`);
  process.exit(1);
}

try {
  const universe = await loadUniverse();
  const done = await doneCodes(fromDay, toDay);
  const todo = universe.filter((s) => !done.has(s.code));

  console.log(`기간 ${fromDay} ~ ${toDay} (${label})`);
  console.log(`유니버스 ${universe.length}종목, 완료 ${done.size}, 남은 ${todo.length}`);
  if (todo.length === 0) {
    console.log("모두 수집됐습니다.");
  } else {
    console.log(`예상 소요 약 ${Math.ceil((todo.length * 5 * 0.25) / 60)}분\n`);
  }

  const started = Date.now();
  let ok = 0, failed = 0, rows = 0;

  for (const [i, s] of todo.entries()) {
    try {
      const prices = await fetchDailyPrices(s.code, fromDay, toDay);
      await saveDailyPrices(prices);
      await markProgress(s.code, fromDay, toDay, prices.length, "done");
      ok++;
      rows += prices.length;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await markProgress(s.code, fromDay, toDay, 0, "failed", msg);
      failed++;
      if (failed <= 5) console.error(`  ${s.code} 실패: ${msg}`);
    }

    const n = i + 1;
    if (n % 50 === 0 || n === todo.length) {
      const mins = (Date.now() - started) / 60_000;
      const eta = (mins / n) * (todo.length - n);
      console.log(
        `${n}/${todo.length}  성공 ${ok} 실패 ${failed}  누적 ${rows.toLocaleString()}행  ` +
          `${((mins * 60) / n).toFixed(1)}초/종목  한도재시도 ${getRateLimitHits()}회  ` +
          `경과 ${mins.toFixed(1)}분  남은 ${eta.toFixed(0)}분`,
      );
    }
  }

  console.log(`\n완료: 성공 ${ok}, 실패 ${failed}, 총 ${rows.toLocaleString()}행`);
  if (failed > 0) console.log("실패한 종목은 다시 실행하면 재시도합니다.");
} finally {
  await closeDb();
}
