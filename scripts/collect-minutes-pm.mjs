// 장 후반 분봉(13:30~15:30)을 수집합니다. 실행: npm run minutes:pm
//
// "오후에 사서 마감에 팔면 어떤가"를 재기 위한 것입니다.
// 기존 오전 수집(09:00~09:30)과 **같은 (종목, 날짜) 조합**을 받습니다.
// 표본이 같아야 오전/오후를 같은 잣대로 비교할 수 있습니다.
//
// 한 번 호출하면 지정 시각부터 과거로 120건(=2시간)을 줍니다.
// 153000 을 넣으면 13:30~15:30 이 한 번에 들어와 조합당 1회면 됩니다.
//
// ⚠️ 표본 편향: 이 조합들은 "전날 거래가 몰려 오른 종목의 다음 날"입니다.
//    전 종목 무작위가 아닙니다. 결과를 읽을 때 감안하세요.
import { asJson, closeDb, db } from "../src/lib/db.ts";
import { fetchMinuteBars, saveMinuteBars } from "../src/modules/backtest/minuteBars.ts";

for (const n of ["DATABASE_URL", "KIS_APP_KEY", "KIS_APP_SECRET"]) {
  if (!process.env[n]) { console.error(`환경변수 ${n} 없음`); process.exit(1); }
}

const sql = db();
const cached = await sql`select value from strategy_params where key = 'minute_targets'`;
const targets = asJson(cached[0]?.value)?.list;
if (!targets?.length) {
  console.error("minute_targets 캐시가 없습니다. 먼저 npm run minutes:collect 를 돌리세요.");
  process.exit(1);
}

// 청산일(sellDay)의 오후를 봅니다. 오전 분봉과 같은 날짜입니다.
const all = [...new Map(targets.map((t) => [`${t.code}|${t.sellDay}`, t])).values()];

// 이미 받은 것은 건너뜁니다. minute_progress 는 오전 수집이 쓰고 있어
// 별도 표를 만들지 않고 실제 데이터 유무로 판단합니다.
const doneRows = await sql`
  select code || '|' || to_char(trade_day,'YYYY-MM-DD') k
  from minute_bars where hhmm >= '1330' group by 1`;
const done = new Set(doneRows.map((r) => r.k));
const todo = all.filter((t) => !done.has(`${t.code}|${t.sellDay}`));

console.log(`대상 ${all.length}건 · 완료 ${done.size} · 남은 ${todo.length}`);
console.log(`예상 소요 약 ${Math.ceil(todo.length * 0.5 / 60)}분\n`);

const started = Date.now();
let ok = 0, fail = 0, bars = 0, consecutiveFail = 0;

for (let i = 0; i < todo.length; i++) {
  const t = todo[i];
  try {
    const rows = await fetchMinuteBars(t.code, t.sellDay, "153000");
    bars += await saveMinuteBars(rows);
    ok++;
    consecutiveFail = 0;
  } catch (e) {
    fail++;
    consecutiveFail++;
    // 근본 원인이 있는데 계속 돌면 실패 기록만 쌓입니다.
    if (consecutiveFail >= 10) {
      console.error(`\n연속 10건 실패. 중단합니다: ${e.message}`);
      break;
    }
  }
  if ((i + 1) % 200 === 0 || i === todo.length - 1) {
    const min = ((Date.now() - started) / 60000).toFixed(1);
    const left = ((todo.length - i - 1) * ((Date.now() - started) / (i + 1)) / 60000).toFixed(0);
    console.log(`${i + 1}/${todo.length}  성공 ${ok} 실패 ${fail}  누적 ${bars.toLocaleString()}봉  경과 ${min}분  남은 ${left}분`);
  }
}

console.log(`\n완료: 성공 ${ok}, 실패 ${fail}, ${bars.toLocaleString()}봉 저장`);
await closeDb();
