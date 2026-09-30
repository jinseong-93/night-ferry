// 요일 효과가 **최종 후보**(2차 선별까지 통과)에도 남는가. 실행: npm run probe:final
//
// next_day_outcome 은 1차 통과분(하루 42건)입니다. 최종 후보는 하루 1.45건이고
// 2차 선별(과거이력·양봉약함·종가위치·변동폭·악재공시)을 더 거칩니다.
// 그 조건들이 요일 효과를 이미 흡수했을 수 있습니다.
import { closeDb } from "../src/lib/db.ts";
import { DEFAULT_COST, settle } from "../src/modules/backtest/cost.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { passesBase, screenDay } from "../src/modules/screener/rules.ts";

const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
const metaByCode = await loadStockMeta();
const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);

const past = new Map();
const rows = []; // { day, dow, net }

for (let i = 0; i < days.length - 1; i++) {
  const day = days[i];
  const next = days[i + 1];
  const prev = prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined);
  const inputs = toScreenInputs(barsByDay.get(day) ?? [], prev, metaByCode, {
    disclosures: disclosures.get(day), past,
  });
  const passed = new Set(screenDay(inputs, DEFAULT_PARAMS).filter((r) => r.passed).map((r) => r.code));
  const nb = new Map((barsByDay.get(next) ?? []).map((b) => [b.code, b]));
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();

  for (const inp of inputs) {
    const b = nb.get(inp.code);
    if (!b || b.open <= 0) continue;
    const net = settle({ buyPrice: inp.close, sellPrice: b.open, qty: 1, market: inp.market }, DEFAULT_COST).netReturn;
    if (passed.has(inp.code)) rows.push({ day, dow, net });
    if (!passesBase(inp, DEFAULT_PARAMS)) continue;
    const list = past.get(inp.code);
    if (list) list.push(net);
    else past.set(inp.code, [net]);
  }
}

const HALF = days[Math.floor(days.length / 2)];
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m-1]+s[m])/2; };
const stat = (arr) => {
  const n = arr.length;
  if (!n) return null;
  const nets = arr.map((r) => r.net);
  const sorted = [...nets].sort((a, b) => b - a);
  const tail = sorted.slice(Math.ceil(n * 0.1));
  return {
    n, med: median(nets), win: nets.filter((x) => x > 0).length / n,
    tail: tail.reduce((a, b) => a + b, 0) / (tail.length || 1),
    days: new Set(arr.map((r) => r.day)).size,
  };
};
const show = (label, arr, totalDays) => {
  const s = stat(arr);
  if (!s || s.n < 50) return console.log(`  ${label.padEnd(16)} ${(s?.n ?? 0).toString().padStart(4)}건  (표본 부족)`);
  console.log(`  ${label.padEnd(16)} ${s.n.toString().padStart(4)}건  ${(s.n / totalDays).toFixed(2)}건/일  ` +
    `중앙값 ${(s.med*100).toFixed(3).padStart(7)}%  승률 ${(s.win*100).toFixed(1).padStart(5)}%  꼬리제외 ${(s.tail*100).toFixed(3).padStart(7)}%`);
};

const dowDays = (ds) => days.filter((d) => ds.includes(new Date(`${d}T00:00:00Z`).getUTCDay())).length;

console.log(`\n최종 후보 ${rows.length}건 / ${days.length}거래일\n`);
console.log("요일별");
for (const [d, l] of [[1,"월"],[2,"화"],[3,"수"],[4,"목"],[5,"금"]])
  show(`${l}요일`, rows.filter((r) => r.dow === d), dowDays([d]));

console.log("\n필터 비교");
show("전체", rows, days.length);
show("목요일 제외", rows.filter((r) => r.dow !== 4), dowDays([1,2,3,5]));
show("월·화·수만", rows.filter((r) => [1,2,3].includes(r.dow)), dowDays([1,2,3]));

console.log("\n앞뒤 1년 (중앙값 / 승률)");
for (const [l, f] of [["전체", () => true], ["목요일 제외", (r) => r.dow !== 4]]) {
  const a = stat(rows.filter((r) => f(r) && r.day < HALF));
  const b = stat(rows.filter((r) => f(r) && r.day >= HALF));
  console.log(`  ${l.padEnd(14)} 전반 ${a.n.toString().padStart(3)}건 ${(a.med*100).toFixed(3).padStart(7)}% / ${(a.win*100).toFixed(1)}%` +
    `   후반 ${b.n.toString().padStart(3)}건 ${(b.med*100).toFixed(3).padStart(7)}% / ${(b.win*100).toFixed(1)}%`);
}
await closeDb();
