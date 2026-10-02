// "갭 하락으로 시작하면 하루 더 들고 있는 게 나은가". 실행: npm run probe:gap
//
// 2026-10-01 동진쎄미켐이 전일 종가 47,650 → 시가 47,200(갭 -0.9%)으로 시작해
// 종가 53,000(+12.29%)으로 끝났습니다. 시초가에 판 우리는 -1.07% 였습니다.
// 한 사례로 규칙을 바꾸면 안 되니 2년치로 봅니다.
import { closeDb, db } from "../src/lib/db.ts";
import { DEFAULT_COST, roundTripCostRate } from "../src/modules/backtest/cost.ts";

const sql = db();
const COST = roundTripCostRate("KOSPI", DEFAULT_COST);
const median = (a) => { if (!a.length) return 0; const s=[...a].sort((x,y)=>x-y); const m=s.length>>1; return s.length%2?s[m]:(s[m-1]+s[m])/2; };

// 후보(next_day_outcome) + 다음 거래일 시가·종가
const rows = await sql`
  with nd as (
    select o.symbol, o.krx_day, o.close_price::numeric buy,
           (select p.trade_day from daily_prices p
            where p.code = o.symbol and p.trade_day > o.krx_day
            order by p.trade_day limit 1) next_day
    from next_day_outcome o where o.close_price > 0)
  select nd.symbol, nd.buy, p.open::numeric op, p.close::numeric cl
  from nd join daily_prices p on p.code = nd.symbol and p.trade_day = nd.next_day
  where p.open > 0`;

console.log(`후보 ${rows.length.toLocaleString()}건\n`);

const buckets = [
  [-99, -0.03, "갭 −3% 이하"],
  [-0.03, -0.01, "갭 −1~−3%"],
  [-0.01, 0, "갭 0~−1%"],
  [0, 0.01, "갭 0~+1%"],
  [0.01, 0.03, "갭 +1~3%"],
  [0.03, 99, "갭 +3% 이상"],
];

console.log("갭 구간            건수   시초가 매도(지금)        종가까지 보유         차이");
console.log("─".repeat(84));

for (const [lo, hi, label] of buckets) {
  const sel = rows.filter((r) => {
    const gap = Number(r.op) / Number(r.buy) - 1;
    return gap >= lo && gap < hi;
  });
  if (sel.length < 100) { console.log(`${label.padEnd(16)} ${String(sel.length).padStart(6)}  (표본 부족)`); continue; }
  const atOpen = sel.map((r) => Number(r.op) / Number(r.buy) - 1 - COST);
  const toClose = sel.map((r) => Number(r.cl) / Number(r.buy) - 1 - COST);
  const f = (a) => `${(a.reduce((x,y)=>x+y,0)/a.length*100).toFixed(3)}% / ${(median(a)*100).toFixed(3)}%`;
  const dm = (median(toClose) - median(atOpen)) * 100;
  console.log(`${label.padEnd(16)} ${String(sel.length).padStart(6)}  ${f(atOpen).padStart(20)}  ${f(toClose).padStart(20)}  ${dm >= 0 ? "+" : ""}${dm.toFixed(3)}%p`);
}

console.log("\n(평균 / 중앙값). 차이는 중앙값 기준입니다.");
await closeDb();
