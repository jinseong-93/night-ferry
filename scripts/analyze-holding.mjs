// 보유 기간을 늘리면 어떤가. 실행: npm run holding:analyze
//
// 우리 후보(next_day_outcome, D1 기본 조건 통과분)를 그날 종가에 사서
// N번째 거래일에 파는 경우를 전부 계산합니다.
//
// 비용은 보유 기간과 무관하게 왕복 1회분(0.228%)입니다. 현금 매수라
// 이자가 붙지 않습니다. 즉 오래 들고 있는 것이 비용 면에서는 유리합니다.
import { closeDb, db } from "../src/lib/db.ts";
import { DEFAULT_COST, roundTripCostRate, settle } from "../src/modules/backtest/cost.ts";
import { loadBars } from "../src/modules/backtest/store.ts";

const sql = db();
const COST = roundTripCostRate("KOSPI", DEFAULT_COST);
const HOLDS = [1, 2, 3, 5, 10, 20];

const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
const dayIndex = new Map(days.map((d, i) => [d, i]));

// 후보: (날짜, 종목, 매수가=종가)
const cands = await sql`
  select to_char(krx_day,'YYYY-MM-DD') d, symbol, close_price::numeric c
  from next_day_outcome where close_price > 0 order by krx_day`;
console.log(`후보 ${cands.length.toLocaleString()}건 / ${days.length}거래일\n`);

// 날짜별 종목 조회를 빠르게
const barOf = new Map();
for (const [d, bars] of barsByDay) barOf.set(d, new Map(bars.map((b) => [b.code, b])));

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const report = (label, rets) => {
  const n = rets.length;
  if (!n) return console.log(`${label.padEnd(22)} (표본 없음)`);
  const avg = rets.reduce((a, b) => a + b, 0) / n;
  const win = rets.filter((r) => r > 0).length / n;
  const sorted = [...rets].sort((a, b) => b - a);
  const tail = sorted.slice(Math.ceil(n * 0.1));
  const tailAvg = tail.reduce((a, b) => a + b, 0) / (tail.length || 1);
  console.log(`${label.padEnd(22)} ${n.toLocaleString().padStart(7)}건  ` +
    `순수익 ${(avg * 100).toFixed(3).padStart(7)}%  ` +
    `중앙값 ${(median(rets) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(win * 100).toFixed(1).padStart(5)}%  ` +
    `상위10%제외 ${(tailAvg * 100).toFixed(3).padStart(7)}%`);
};

for (const kind of ["open", "close"]) {
  console.log(`=== N번째 거래일 ${kind === "open" ? "시가" : "종가"}에 매도 ===\n`);
  for (const hold of HOLDS) {
    const rets = [];
    for (const c of cands) {
      const i = dayIndex.get(c.d);
      if (i === undefined) continue;
      const exitDay = days[i + hold];
      if (!exitDay) continue;
      const b = barOf.get(exitDay)?.get(c.symbol);
      if (!b) continue;
      const sell = kind === "open" ? b.open : b.close;
      if (!(sell > 0)) continue;
      // 시장 구분은 세율이 같아 결과에 영향이 없습니다.
      rets.push(settle({ buyPrice: Number(c.c), sellPrice: sell, qty: 1, market: "KOSPI" }, DEFAULT_COST).netReturn);
    }
    report(`  ${hold}거래일 보유`, rets);
  }
  console.log("");
}

console.log(`※ 비용은 보유 기간과 무관하게 왕복 ${(COST * 100).toFixed(3)}% 입니다.`);
console.log("※ 1거래일 보유 + 시가 매도 = 지금 전략입니다.");
await closeDb();
