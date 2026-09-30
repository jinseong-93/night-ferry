// 요일 필터가 우리 후보(D1)에도 먹히는가. 실행: npm run probe:weekday
//
// 밤사이 지도는 기준 모집단(거래대금 100억↑·시총 1000억↑)에서 나온 것입니다.
// D1 은 그 위에 2차 선별을 더 걸므로, 요일 효과가 이미 흡수됐을 수도 있습니다.
// 실제 후보에 적용해 봐야 압니다.
import { closeDb, db } from "../src/lib/db.ts";

const sql = db();
const HALF = "2025-09-24";

const stats = (dowSql, period = sql`true`) => sql`
  with f as (
    select o.net_return net, o.krx_day
    from next_day_outcome o
    where o.net_return is not null and ${dowSql} and ${period}),
  r as (select net, percent_rank() over (order by net desc) pr from f)
  select count(*) n, avg(net) avg,
         percentile_cont(0.5) within group (order by net) med,
         avg(case when net > 0 then 1 else 0 end) win,
         (select avg(net) from r where pr >= 0.1) tail,
         count(distinct krx_day) days
  from f`;

const row = (label, r, totalDays) => {
  const n = Number(r.n);
  if (n < 100) return console.log(`  ${label.padEnd(22)} ${n.toLocaleString().padStart(6)}건  (표본 부족)`);
  console.log(`  ${label.padEnd(22)} ${n.toLocaleString().padStart(6)}건  ` +
    `${(n / (totalDays ?? Number(r.days))).toFixed(2)}건/일  ` +
    `중앙값 ${(Number(r.med) * 100).toFixed(3).padStart(7)}%  ` +
    `승률 ${(Number(r.win) * 100).toFixed(1).padStart(5)}%  ` +
    `꼬리제외 ${(Number(r.tail) * 100).toFixed(3).padStart(7)}%`);
};

const DOW = sql`extract(dow from krx_day)`;

// 분모는 "그 요일이 며칠 있었나" 입니다. 후보가 0건인 날도 세야 합니다.
const dayCount = async (dows) => {
  const [r] = await sql`select count(*) n from krx_calendar
                        where is_open and extract(dow from krx_day) = any(${dows})
                          and krx_day between '2024-09-24' and '2026-09-23'`;
  return Number(r.n);
};

console.log("D1 후보에 요일 필터를 적용하면\n");
const allDays = await dayCount([1,2,3,4,5]);
const mwDays = await dayCount([1,2,3]);
const tfDays = await dayCount([4,5]);

row("전체", (await stats(sql`true`))[0], allDays);
row("월·화·수만", (await stats(sql`${DOW} in (1,2,3)`))[0], mwDays);
row("목·금만", (await stats(sql`${DOW} in (4,5)`))[0], tfDays);
console.log("");
for (const [d, l] of [[1,"월"],[2,"화"],[3,"수"],[4,"목"],[5,"금"]]) {
  row(`${l}요일`, (await stats(sql`${DOW} = ${d}`))[0], await dayCount([d]));
}

console.log("\n앞뒤 1년으로 나눠 (중앙값 / 승률)\n");
for (const [label, w] of [["전체", sql`true`], ["월·화·수", sql`${DOW} in (1,2,3)`], ["목·금", sql`${DOW} in (4,5)`]]) {
  const a = (await stats(w, sql`krx_day < ${HALF}`))[0];
  const b = (await stats(w, sql`krx_day >= ${HALF}`))[0];
  console.log(`  ${label.padEnd(10)} 전반 ${Number(a.n).toString().padStart(4)}건 ` +
    `${(Number(a.med)*100).toFixed(3).padStart(7)}% / ${(Number(a.win)*100).toFixed(1).padStart(5)}%` +
    `    후반 ${Number(b.n).toString().padStart(4)}건 ` +
    `${(Number(b.med)*100).toFixed(3).padStart(7)}% / ${(Number(b.win)*100).toFixed(1).padStart(5)}%`);
}

await closeDb();
