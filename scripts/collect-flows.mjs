// 투자자별 매매동향을 수집합니다. 실행: npm run flows:collect
//
// D1 후보가 된 적 있는 종목만 받습니다. 기준값을 나중에 바꿔 스윕할
// 여유를 두려고 조건을 완화한 기준으로 대상을 뽑습니다.
// API 가 30일씩만 주므로 종목당 17회입니다. 전 종목이면 6시간이 넘습니다.
import { asJson, closeDb, db } from "../src/lib/db.ts";
import { getRateLimitHits } from "../src/lib/kis/client.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { doneFlowCodes, fetchFlows, markFlow, saveFlows } from "../src/modules/screener/flows.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { screenDay } from "../src/modules/screener/rules.ts";

for (const name of ["DATABASE_URL", "KIS_APP_KEY", "KIS_APP_SECRET", "KIS_ACCOUNT_NO"]) {
  if (!process.env[name]) {
    console.error(`환경변수 ${name} 가 설정되지 않았습니다.`);
    process.exit(1);
  }
}

try {
  const sql = db();

  // 대상 종목 목록을 DB 에 캐시합니다.
  // 목록을 뽑으려면 일봉 121만 행을 읽어야 하는데, 재개할 때마다 읽으면
  // 메모리가 수백 MB 씩 잡혀 OS 가 프로세스를 죽입니다. 한 번만 계산합니다.
  const CACHE_KEY = "flow_targets";
  const cached = await sql`select value from strategy_params where key = ${CACHE_KEY}`;

  let fromDay, toDay, targets;

  const cachedVal = asJson(cached[0]?.value);
  if (cachedVal?.codes) {
    const v = cachedVal;
    fromDay = v.fromDay;
    toDay = v.toDay;
    targets = new Set(v.codes);
    console.log(`대상 목록 캐시 사용 (${targets.size}종목)`);
  } else {
    console.log("대상 목록 계산 중... (일봉을 읽으므로 메모리를 씁니다)");
    const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
    const meta = await loadStockMeta();
    fromDay = days[0];
    toDay = days[days.length - 1];

    // 기준값을 넓게 잡습니다. 나중에 조건을 바꿔도 재수집이 없도록.
    const loose = {
      ...DEFAULT_PARAMS,
      minChangeRate: 0.01,
      minVolumeRatio: 1.2,
      maxCloseToHigh: 0.05,
      minMarketCap: 500,
      requireNetBuying: false,
    };

    const set = new Set();
    for (let i = 1; i < days.length; i++) {
      const bars = barsByDay.get(days[i]) ?? [];
      const inputs = toScreenInputs(bars, prevDayMap(barsByDay, days[i - 1]), meta);
      for (const r of screenDay(inputs, loose)) if (r.passed) set.add(r.code);
      barsByDay.delete(days[i - 1]); // 다 쓴 날짜는 놓아줍니다
    }
    barsByDay.clear();
    targets = set;

    await sql`
      insert into strategy_params (key, value, note)
      values (${CACHE_KEY}, ${sql.json({ fromDay, toDay, codes: [...targets] })},
              '수급 수집 대상. 완화 기준으로 D1 을 한 번이라도 통과한 종목')
      on conflict (key) do update set value = excluded.value, updated_at = now()
    `;
    console.log(`대상 목록 계산·저장 완료 (${targets.size}종목)`);
  }

  const done = await doneFlowCodes(fromDay, toDay);
  const todo = [...targets].filter((c) => !done.has(c)).sort();

  console.log(`기간 ${fromDay} ~ ${toDay}`);
  console.log(`대상 ${targets.size}종목 (완화 기준), 완료 ${done.size}, 남은 ${todo.length}`);
  if (todo.length > 0) console.log(`예상 소요 약 ${Math.ceil((todo.length * 17 * 0.35) / 60)}분\n`);

  const started = Date.now();
  let ok = 0, failed = 0, rows = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let consecutive = 0;

  for (const [i, code] of todo.entries()) {
    // 네트워크가 끊기는 경우가 있어 종목 단위로도 재시도합니다.
    let saved = false;
    for (let attempt = 0; attempt < 3 && !saved; attempt++) {
      try {
        const list = await fetchFlows(code, fromDay, toDay);
        await saveFlows(list);
        await markFlow(code, fromDay, toDay, list.length, "done");
        ok++;
        rows += list.length;
        saved = true;
        consecutive = 0;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const transient = /ECONNRESET|ETIMEDOUT|socket|fetch failed|EAI_AGAIN/i.test(msg);
        if (transient && attempt < 2) {
          await sleep(3000 * (attempt + 1));
          continue;
        }
        await markFlow(code, fromDay, toDay, 0, "failed", msg);
        failed++;
        consecutive++;
        if (failed <= 5) console.error(`  ${code} 실패: ${msg}`);
      }
    }
    // 연속으로 계속 실패하면 뭔가 근본적으로 잘못된 것이라 멈춥니다.
    if (consecutive >= 10) {
      console.error(`\n연속 ${consecutive}건 실패. 중단합니다. 원인을 확인하고 다시 실행하세요.`);
      break;
    }

    const n = i + 1;
    if (n % 25 === 0 || n === todo.length) {
      const mins = (Date.now() - started) / 60_000;
      console.log(
        `${n}/${todo.length}  성공 ${ok} 실패 ${failed}  누적 ${rows.toLocaleString()}행  ` +
          `${((mins * 60) / n).toFixed(1)}초/종목  한도재시도 ${getRateLimitHits()}회  ` +
          `경과 ${mins.toFixed(1)}분  남은 ${((mins / n) * (todo.length - n)).toFixed(0)}분`,
      );
    }
  }
  console.log(`\n완료: 성공 ${ok}, 실패 ${failed}, 총 ${rows.toLocaleString()}행`);
} finally {
  await closeDb();
}
