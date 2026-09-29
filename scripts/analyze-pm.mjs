// 오후 매매 구간을 잽니다. 실행: npm run pm:analyze
//
// "몇 시에 사서 마감에 팔면 가장 나은가"를 봅니다.
// 비용(왕복 0.228%)을 뺀 순수익 기준이며, 중앙값과 승률을 함께 봅니다.
// 평균만 보면 소수의 큰 거래에 끌려갑니다.
import { closeDb, db } from "../src/lib/db.ts";
import { DEFAULT_COST, roundTripCostRate } from "../src/modules/backtest/cost.ts";

const sql = db();
const COST = roundTripCostRate("KOSPI", DEFAULT_COST);

const [cov] = await sql`
  select count(*) n, count(distinct code) c, count(distinct trade_day) d
  from minute_bars where hhmm >= '1330'`;
console.log(`오후 분봉 ${Number(cov.n).toLocaleString()}개 / ${cov.c}종목 / ${cov.d}일`);
console.log(`비용 왕복 ${(COST * 100).toFixed(3)}%\n`);

const row = (label, r) => {
  const n = Number(r.n);
  if (n === 0) return console.log(`${label.padEnd(24)} (표본 없음)`);
  console.log(`${label.padEnd(24)} ${n.toLocaleString().padStart(7)}건  ` +
    `순수익 ${((Number(r.gross) - COST) * 100).toFixed(3).padStart(7)}%  ` +
    `중앙값 ${((Number(r.med) - COST) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(Number(r.win) * 100).toFixed(1).padStart(5)}%`);
};

// 매수 시각 → 15:30 매도
console.log("=== 매수 시각별 · 15:30 매도 ===\n");
for (const t of ["1330", "1400", "1430", "1500", "1510", "1520"]) {
  const [r] = await sql`
    with b as (select code, trade_day, close from minute_bars where hhmm = ${t}),
         s as (select code, trade_day, close from minute_bars where hhmm = '1530')
    select count(*) n,
           coalesce(avg((s.close - b.close)::numeric / b.close), 0) gross,
           coalesce(percentile_cont(0.5) within group (order by (s.close - b.close)::numeric / b.close), 0) med,
           coalesce(avg(case when (s.close - b.close)::numeric / b.close > ${COST}::numeric then 1 else 0 end), 0) win
    from b join s using (code, trade_day) where b.close > 0`;
  row(`  ${t.slice(0, 2)}:${t.slice(2)} → 15:30`, r);
}

// 비교: 같은 표본의 밤사이
console.log("\n=== 같은 표본의 밤사이 (비교용) ===\n");
const [n] = await sql`
  select count(*) n, avg(net_return) gross,
         percentile_cont(0.5) within group (order by net_return) med,
         avg(case when net_return > 0 then 1 else 0 end) win
  from next_day_outcome o
  where net_return is not null
    and exists (select 1 from minute_bars m where m.code = o.symbol and m.hhmm >= '1330')`;
console.log(`${"  종가 → 다음날 시가".padEnd(24)} ${Number(n.n).toLocaleString().padStart(7)}건  ` +
  `순수익 ${(Number(n.gross) * 100).toFixed(3).padStart(7)}%  ` +
  `중앙값 ${(Number(n.med) * 100).toFixed(3).padStart(7)}%  ` +
  `승률 ${(Number(n.win) * 100).toFixed(1).padStart(5)}%`);

// 오후 상승분이 밤사이로 이어지는가
console.log("\n=== 오후에 오른 종목이 밤사이에도 오르는가 ===\n");
for (const [lo, hi, label] of [[0.01, 9, "오후 +1% 이상"], [-9, -0.01, "오후 -1% 이하"], [-0.01, 0.01, "오후 보합"]]) {
  const [r] = await sql`
    with b as (select code, trade_day, close from minute_bars where hhmm = '1400'),
         s as (select code, trade_day, close from minute_bars where hhmm = '1530'),
         pm as (select b.code, b.trade_day, (s.close - b.close)::numeric / b.close chg
                from b join s using (code, trade_day) where b.close > 0)
    select count(*) n, coalesce(avg(o.net_return), 0) gross,
           coalesce(percentile_cont(0.5) within group (order by o.net_return), 0) med,
           coalesce(avg(case when o.net_return > 0 then 1 else 0 end), 0) win
    from pm join next_day_outcome o on o.symbol = pm.code and o.krx_day = pm.trade_day
    where o.net_return is not null and pm.chg between ${lo} and ${hi}`;
  const nn = Number(r.n);
  console.log(`${("  " + label + " → 밤사이").padEnd(24)} ${nn.toLocaleString().padStart(7)}건  ` +
    `순수익 ${(Number(r.gross) * 100).toFixed(3).padStart(7)}%  ` +
    `중앙값 ${(Number(r.med) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(Number(r.win) * 100).toFixed(1).padStart(5)}%`);
}

// ── 조사에서 나온 주장 검증 ──────────────────────────────────────────
//
// "주식수익률의 일중주기성" 연구에 따르면 **마감 구간 수익률은 전날 같은
// 구간과 양(+)의 관계**이고, 개장 직후(09:00~09:10)는 음(-)의 관계입니다.
// 그게 맞다면 "어제 마감에 오른 종목을 오늘 마감에 사는" 규칙이 성립합니다.
console.log("\n=== 주장 검증: 마감 구간의 일중주기성 ===");
console.log("전날 14:00~15:30 움직임 → 당일 14:00~15:30 움직임\n");

for (const [lo, hi, label] of [
  [0.01, 9, "전날 오후 +1% 이상"],
  [0.003, 0.01, "전날 오후 +0.3~1%"],
  [-0.003, 0.003, "전날 오후 보합"],
  [-9, -0.01, "전날 오후 -1% 이하"],
]) {
  const [r] = await sql`
    with pm as (
      select b.code, b.trade_day, (s.close - b.close)::numeric / b.close chg
      from (select code, trade_day, close from minute_bars where hhmm = '1400') b
      join (select code, trade_day, close from minute_bars where hhmm = '1530') s
        using (code, trade_day)
      where b.close > 0),
    paired as (
      select a.code, a.chg prev_chg, c.chg cur_chg
      from pm a join pm c on c.code = a.code and c.trade_day > a.trade_day
      and not exists (select 1 from pm x where x.code = a.code
                        and x.trade_day > a.trade_day and x.trade_day < c.trade_day))
    select count(*) n, coalesce(avg(cur_chg), 0) gross,
           coalesce(percentile_cont(0.5) within group (order by cur_chg), 0) med,
           coalesce(avg(case when cur_chg > 0 then 1 else 0 end), 0) win
    from paired where prev_chg between ${lo} and ${hi}`;
  const nn = Number(r.n);
  console.log(`${("  " + label).padEnd(24)} ${nn.toLocaleString().padStart(7)}건  ` +
    `총수익 ${(Number(r.gross) * 100).toFixed(3).padStart(7)}%  ` +
    `순수익 ${((Number(r.gross) - COST) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(Number(r.win) * 100).toFixed(1).padStart(5)}%`);
}
console.log("\n  ※ 표본이 연속 거래일이 아닐 수 있습니다(수집한 날짜만 이어 붙임).");

await closeDb();
