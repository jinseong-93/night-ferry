// 밤사이 수익이 어디에 있는지 지도를 그립니다. 실행: npm run map:overnight
//
// 장중은 전 구간 마이너스로 확인됐으므로(RESEARCH_NOTES), 수익이 날 수 있는
// 구간은 밤사이뿐입니다. 그 안에서 어떤 조건이 엣지를 만드는지 축별로 봅니다.
//
// 밤사이 매매는 **종가에 사므로 당일 지표를 전부 알고 삽니다.**
// 장중 매매와 달리 미래 정보 문제가 없습니다.
//
// 기준 모집단: 마스터 제외 아님 · 시총 1,000억↑ · 거래대금 100억↑
import { closeDb, db } from "../src/lib/db.ts";
import { DEFAULT_COST, roundTripCostRate } from "../src/modules/backtest/cost.ts";
import { masterExcluded } from "../src/modules/backtest/store.ts";

const sql = db();
const COST = roundTripCostRate("KOSPI", DEFAULT_COST);

// 밤사이 순수익과 판정 지표를 한 번에 만들어 임시 뷰처럼 씁니다.
const BASE = sql`
  select p.code, p.trade_day,
         (lead(p.open) over w - p.close)::numeric / p.close - ${COST}::numeric as net,
         (p.close - lag(p.close) over w)::numeric / nullif(lag(p.close) over w, 0) as chg,
         case when p.high > p.low then (p.close - p.low)::numeric / (p.high - p.low) else 0.5 end as pos,
         (p.close - p.open)::numeric / nullif(p.open, 0) as body,
         (p.high - p.low)::numeric / nullif(lag(p.close) over w, 0) as vola,
         p.volume::numeric / nullif(lag(p.volume) over w, 0) as vr,
         p.trade_value, s.market_cap,
         extract(dow from p.trade_day) as dow
  from daily_prices p join stocks s on s.code = p.code
  where not ${masterExcluded(sql)}
  window w as (partition by p.code order by p.trade_day)`;

const row = (label, r) => {
  const n = Number(r.n);
  if (n < 200) return console.log(`  ${label.padEnd(20)} ${n.toLocaleString().padStart(7)}건  (표본 부족)`);
  console.log(`  ${label.padEnd(20)} ${n.toLocaleString().padStart(7)}건  ` +
    `순수익 ${(Number(r.avg) * 100).toFixed(3).padStart(7)}%  ` +
    `중앙값 ${(Number(r.med) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(Number(r.win) * 100).toFixed(1).padStart(5)}%  ` +
    `꼬리제외 ${(Number(r.tail) * 100).toFixed(3).padStart(7)}%`);
};

// 상위 10% 를 뺀 평균까지 한 번에 구합니다.
const stats = (whereSql) => sql`
  with b as (${BASE}),
       f as (select net from b
             where net is not null and trade_value >= 1e10 and market_cap >= 1000
               and ${whereSql}),
       r as (select net, percent_rank() over (order by net desc) pr from f)
  select count(*) n, avg(net) avg,
         percentile_cont(0.5) within group (order by net) med,
         avg(case when net > 0 then 1 else 0 end) win,
         (select avg(net) from r where pr >= 0.1) tail
  from f`;

console.log(`밤사이 순수익 지도 (비용 ${(COST * 100).toFixed(3)}% 차감)\n`);

console.log("① 당일 상승률 — 우리는 +2~22% 만 본다");
for (const [lo, hi, l] of [
  [-1, -0.05, "−5% 이하"], [-0.05, -0.02, "−2~−5%"], [-0.02, 0, "0~−2%"],
  [0, 0.02, "0~+2%"], [0.02, 0.05, "+2~5%"], [0.05, 0.10, "+5~10%"],
  [0.10, 0.22, "+10~22%"], [0.22, 1, "+22% 초과"],
]) row(l, (await stats(sql`chg >= ${lo} and chg < ${hi}`))[0]);

console.log("\n② 종가 위치 (저가~고가 중)");
for (const [lo, hi, l] of [[0, 0.2, "0~20% (저가권)"], [0.2, 0.4, "20~40%"], [0.4, 0.6, "40~60%"], [0.6, 0.8, "60~80%"], [0.8, 1.01, "80~100% (고가권)"]])
  row(l, (await stats(sql`pos >= ${lo} and pos < ${hi}`))[0]);

console.log("\n③ 거래량 배수 (전일 대비)");
for (const [lo, hi, l] of [[0, 0.7, "0.7배 미만"], [0.7, 1, "0.7~1배"], [1, 1.5, "1~1.5배"], [1.5, 3, "1.5~3배"], [3, 100, "3배 이상"]])
  row(l, (await stats(sql`vr >= ${lo} and vr < ${hi}`))[0]);

console.log("\n④ 양봉 강도 (시가 대비 종가)");
for (const [lo, hi, l] of [[-1, -0.02, "−2% 이하 (음봉)"], [-0.02, 0, "0~−2%"], [0, 0.02, "0~+2%"], [0.02, 0.05, "+2~5%"], [0.05, 1, "+5% 이상"]])
  row(l, (await stats(sql`body >= ${lo} and body < ${hi}`))[0]);

console.log("\n⑤ 당일 변동폭");
for (const [lo, hi, l] of [[0, 0.03, "3% 미만"], [0.03, 0.05, "3~5%"], [0.05, 0.10, "5~10%"], [0.10, 1, "10% 이상"]])
  row(l, (await stats(sql`vola >= ${lo} and vola < ${hi}`))[0]);

console.log("\n⑥ 시가총액");
for (const [lo, hi, l] of [[1000, 3000, "1천~3천억"], [3000, 10000, "3천~1조"], [10000, 50000, "1조~5조"], [50000, 99999999, "5조 이상"]])
  row(l, (await stats(sql`market_cap >= ${lo} and market_cap < ${hi}`))[0]);

console.log("\n⑦ 요일 (1=월)");
for (const [d, l] of [[1, "월요일"], [2, "화요일"], [3, "수요일"], [4, "목요일"], [5, "금요일"]])
  row(l, (await stats(sql`dow = ${d}`))[0]);

console.log("\n⑧ 기준 모집단 전체");
row("전체", (await stats(sql`true`))[0]);

await closeDb();
