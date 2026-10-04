// 과거 D1 통과 종목의 VI 발동을 종목별로 받아 연구 DB 에 쌓습니다. 실행: npm run vi:collect
//
// 대상은 VI 를 뺀 나머지 D1 규칙을 모두 통과한 (날짜, 종목)입니다. 실제 screenerSelector 로
// 뽑습니다 — 조건을 여기 다시 쓰면 백테스트와 어긋납니다. 2년치 약 700건이라 몇 분이면 끝납니다.
//
// 이미 조회한 (날짜, 종목)은 건너뜁니다. 중간에 끊겨도 다시 돌리면 이어서 받습니다.
// 조회가 실패한 건은 저장하지 않습니다. "VI 없음"으로 남으면 백테스트가 틀어집니다.
import { closeDb, db } from "../src/lib/db.ts";
import { runBacktest, screenerSelector } from "../src/modules/backtest/engine.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { fetchViEvents, hadViBeforeCutoff, saveViCheck } from "../src/modules/screener/vi.ts";

for (const n of ["DATABASE_URL", "KIS_APP_KEY", "KIS_APP_SECRET"]) {
  if (!process.env[n]) { console.error(`환경변수 ${n} 없음`); process.exit(1); }
}

try {
  console.log("대상 계산 중... (백테스트와 같은 selector)");
  const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
  if (days.length < 2) {
    console.error("일봉 데이터가 부족합니다. 연구 DB 에 일봉이 있는지 확인하세요(npm run research:sync 는 일봉을 옮기지 않습니다).");
    process.exit(1);
  }
  const metaByCode = await loadStockMeta();
  const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);

  // maxPicks 를 무한으로 두면 자리 수와 상관없이 통과 종목이 전부 나옵니다.
  // runBacktest 로 날짜 순서대로 돌려야 과거 이력 규칙이 미래를 보지 않습니다.
  const targets = [];
  const select = screenerSelector({
    params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures,
    maxPicks: Number.POSITIVE_INFINITY,
  });
  runBacktest({
    days, barsByDay, initialCapital: 1_000_000, positionSlots: 1,
    select: (bars, day) => {
      const picks = select(bars, day);
      for (const p of picks) targets.push({ day, code: p.code });
      return picks;
    },
  });

  const sql = db();
  const done = new Set(
    (await sql`select to_char(trade_day,'YYYY-MM-DD') as d, code from vi_checks`).map((r) => `${r.d}|${r.code}`),
  );
  const todo = targets.filter((t) => !done.has(`${t.day}|${t.code}`));
  console.log(`대상 ${targets.length}건 · 이미 조회 ${targets.length - todo.length}건 · 남은 것 ${todo.length}건`);

  let ok = 0, hit = 0, failed = 0;
  for (const [i, t] of todo.entries()) {
    try {
      const events = await fetchViEvents(t.code, t.day);
      await saveViCheck(t.day, t.code, events);
      ok++;
      if (hadViBeforeCutoff(events)) hit++;
    } catch (e) {
      failed++;
      console.error(`  실패 ${t.day} ${t.code}: ${e instanceof Error ? e.message : e}`);
    }
    if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${todo.length} (정규장 VI ${hit}건)`);
  }
  console.log(`완료 — 조회 ${ok}건, 정규장 VI ${hit}건, 실패 ${failed}건`);
  if (failed > 0) {
    console.log("실패한 건은 저장하지 않았습니다. 다시 실행하면 그것만 받습니다.");
    process.exitCode = 1;
  }
} finally {
  await closeDb();
}
