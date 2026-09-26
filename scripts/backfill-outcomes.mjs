// next_day_outcome 백필. D1 "과거 이력" 조건이 읽을 데이터를 만듭니다.
//
//   npm run outcomes:backfill
//
// 무엇을 쌓는지가 핵심입니다. **기본 조건(passesBase)을 통과한 날만** 쌓습니다.
// 매일 모든 종목을 쌓으면 "이 종목이 비슷한 상황이었을 때 어땠나"가
// "그냥 이 종목 평균"으로 바뀌어 다른 지표가 됩니다.
// backtest/engine.ts 의 screenerSelector 와 같은 정의입니다.
//
// 운영으로만 쌓으면 3회 이력이 모이는 데 몇 달 걸립니다. 2년치 일봉이
// 이미 있으니 그걸로 채웁니다.
import { closeDb } from "../src/lib/db.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { saveOutcomes } from "../src/modules/screener/outcomes.ts";
import { loadParams } from "../src/modules/screener/params.ts";
import { passesBase } from "../src/modules/screener/rules.ts";

const fromDay = process.argv[2] ?? "2024-01-01";
const toDay = process.argv[3] ?? "2030-12-31";

const started = Date.now();
const params = await loadParams();
console.log("기준값", JSON.stringify(params));

const meta = await loadStockMeta();
console.log(`종목 메타 ${meta.size}건`);

const { days, barsByDay } = await loadBars(fromDay, toDay);
console.log(`일봉 ${days.length}거래일 (${days[0]} ~ ${days.at(-1)})\n`);

let total = 0;
let saved = 0;

// 마지막 날은 다음 날이 없어 성과를 계산할 수 없습니다. 건너뜁니다.
for (let i = 0; i < days.length - 1; i++) {
  const day = days[i];
  const nextDay = days[i + 1];

  const inputs = toScreenInputs(
    barsByDay.get(day) ?? [],
    prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined),
    meta,
  );

  const nextBars = new Map((barsByDay.get(nextDay) ?? []).map((b) => [b.code, b]));

  const rows = [];
  for (const inp of inputs) {
    if (!passesBase(inp, params)) continue;
    const nb = nextBars.get(inp.code);
    // 다음 날 거래가 없으면 팔 수 없었던 날입니다. 이력에 넣지 않습니다.
    if (!nb || nb.open <= 0) continue;
    rows.push({
      krxDay: day,
      symbol: inp.code,
      market: inp.market,
      close: inp.close,
      nextOpen: nb.open,
    });
  }

  total += rows.length;
  saved += await saveOutcomes(rows);

  if ((i + 1) % 40 === 0 || i === days.length - 2) {
    const min = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`${i + 1}/${days.length - 1}  ${day}  누적 ${total.toLocaleString()}건  경과 ${min}분`);
  }
}

console.log(`\n완료: ${saved.toLocaleString()}건 저장 (하루 평균 ${(total / (days.length - 1)).toFixed(1)}건)`);
await closeDb();
