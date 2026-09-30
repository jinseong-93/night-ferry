// 두 단서를 파봅니다. 실행: npm run probe:upper
//   ① +22% 초과 구간 — 상한가(매수 불가)와 그 아래를 나눠 봅니다
//   ② 요일 효과 — 목·금이 나쁜 것이 앞뒤 1년 모두에서 그런가
import { closeDb, db } from "../src/lib/db.ts";
import { DEFAULT_COST, roundTripCostRate } from "../src/modules/backtest/cost.ts";
import { masterExcluded } from "../src/modules/backtest/store.ts";

const sql = db();
const COST = roundTripCostRate("KOSPI", DEFAULT_COST);

const BASE = sql`
  select p.code, p.trade_day,
         (lead(p.open) over w - p.close)::numeric / p.close - ${COST}::numeric as net,
         (p.close - lag(p.close) over w)::numeric / nullif(lag(p.close) over w, 0) as chg,
         case when p.high > p.low then (p.close - p.low)::numeric / (p.high - p.low) else 0.5 end as pos,
         p.close, p.high, p.low, p.trade_value, s.market_cap,
         extract(dow from p.trade_day) as dow
  from daily_prices p join stocks s on s.code = p.code
  where not ${masterExcluded(sql)}
  window w as (partition by p.code order by p.trade_day)`;

const HALF = "2025-09-24"; // 487거래일의 중간 무렵

const stats = (whereSql, period = sql`true`) => sql`
  with b as (${BASE}),
       f as (select net, trade_day from b
             where net is not null and trade_value >= 1e10 and market_cap >= 1000
               and ${whereSql} and ${period}),
       r as (select net, percent_rank() over (order by net desc) pr from f)
  select count(*) n, avg(net) avg,
         percentile_cont(0.5) within group (order by net) med,
         avg(case when net > 0 then 1 else 0 end) win,
         (select avg(net) from r where pr >= 0.1) tail
  from f`;

const row = (label, r, min = 100) => {
  const n = Number(r.n);
  if (n < min) return console.log(`  ${label.padEnd(24)} ${n.toLocaleString().padStart(6)}건  (표본 부족)`);
  console.log(`  ${label.padEnd(24)} ${n.toLocaleString().padStart(6)}건  ` +
    `순수익 ${(Number(r.avg) * 100).toFixed(3).padStart(7)}%  ` +
    `중앙값 ${(Number(r.med) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(Number(r.win) * 100).toFixed(1).padStart(5)}%  ` +
    `꼬리제외 ${(Number(r.tail) * 100).toFixed(3).padStart(7)}%`);
};

console.log("① 상승률 상단을 쪼갠다 — 어디까지 살 수 있나\n");
for (const [lo, hi, l] of [
  [0.15, 0.20, "+15~20%"], [0.20, 0.22, "+20~22%"], [0.22, 0.25, "+22~25%"],
  [0.25, 0.28, "+25~28%"], [0.28, 0.295, "+28~29.5%"], [0.295, 1, "+29.5% 이상 (상한가)"],
]) row(l, (await stats(sql`chg >= ${lo} and chg < ${hi}`))[0]);

console.log("\n  ※ 상한가는 매도 물량이 없어 실제로는 살 수 없습니다.");
console.log("  ※ 종가가 고가와 같으면(상한가 잠김) 시간외 종가에도 체결이 어렵습니다.");

console.log("\n  종가 = 고가 인지로 다시 나눠 봅니다 (잠김 여부 대용)");
for (const [lo, hi, l] of [[0.22, 0.295, "+22~29.5%"], [0.295, 1, "+29.5%↑"]]) {
  row(`${l} · 종가<고가`, (await stats(sql`chg >= ${lo} and chg < ${hi} and close < high`))[0]);
  row(`${l} · 종가=고가`, (await stats(sql`chg >= ${lo} and chg < ${hi} and close >= high`))[0]);
}

console.log("\n② 요일 효과 — 앞뒤 1년 모두에서 같은가\n");
for (const [d, l] of [[1, "월"], [2, "화"], [3, "수"], [4, "목"], [5, "금"]]) {
  const a = (await stats(sql`dow = ${d}`, sql`trade_day < ${HALF}`))[0];
  const b = (await stats(sql`dow = ${d}`, sql`trade_day >= ${HALF}`))[0];
  console.log(`  ${l}요일  전반 중앙값 ${(Number(a.med) * 100).toFixed(3).padStart(7)}% 승률 ${(Number(a.win) * 100).toFixed(1).padStart(5)}%` +
    `   후반 중앙값 ${(Number(b.med) * 100).toFixed(3).padStart(7)}% 승률 ${(Number(b.win) * 100).toFixed(1).padStart(5)}%`);
}

console.log("\n③ 목·금을 빼면 전체가 얼마나 나아지나\n");
row("전체", (await stats(sql`true`))[0]);
row("월·화·수만", (await stats(sql`dow in (1,2,3)`))[0]);
row("목·금만", (await stats(sql`dow in (4,5)`))[0]);

await closeDb();
