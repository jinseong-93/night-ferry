// 두 번째 바구니 A(호재 공시 종가매매)를 백테스트합니다. 실행: npm run backtest:event
//
// 규칙과 통과 기준은 결과를 보기 전에 정했습니다(context-notes 2026-10-05).
//   V1 당일 공시   — 상한선. 장 마감 뒤 공시가 섞여 실제보다 좋게 나옵니다(DART 는 시각을 주지 않음)
//   V2 전날 공시   — 판단용. 전 거래일 공시는 오늘 15:40 에 전부 알 수 있습니다
// 매도·비용·자리 수(2)는 D1 과 같은 엔진을 씁니다.
import { closeDb } from "../src/lib/db.ts";
import { runBacktest, screenerSelector } from "../src/modules/backtest/engine.ts";
import { eventPicks } from "../src/modules/backtest/event.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { prevDayMap } from "../src/modules/screener/backtestAdapter.ts";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const CAPITAL = 1_000_000;
const SLOTS = 2;
/** D1 을 정하기 전/후. 두 구간 모두에서 통과해야 합니다. */
const SPLIT = "2024-09-24";
try {
  const [fromArg, toArg] = process.argv.slice(2);
  const { days, barsByDay } = await loadBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31");
  if (days.length < 2) {
    console.error("일봉 데이터가 부족합니다.");
    process.exit(1);
  }
  const metaByCode = await loadStockMeta();
  const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const EMPTY = new Map();

  console.log("=".repeat(80));
  console.log("두 번째 바구니 A — 호재 공시 종가매매 (종가 매수 → 다음 거래일 시가 매도, 2종목)");
  console.log("=".repeat(80));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일)`);
  console.log("규칙 시총 1000억↑ · 거래대금 100억↑ · 상승률 0~22% · 호재 공시(악재 섞이면 제외)\n");

  // D1 이 실제로 산 (날짜, 종목). 겹침을 잴 때 씁니다.
  const d1 = runBacktest({
    days, barsByDay, initialCapital: CAPITAL, positionSlots: SLOTS,
    select: screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, maxPicks: SLOTS }),
  });
  const d1Keys = new Set(d1.trades.map((t) => `${t.buyDay}|${t.code}`));

  const variants = [
    ["V1 당일 공시 (상한선)", (day) => disclosures.get(day) ?? EMPTY],
    ["V2 전날 공시 (판단용)", (day) => {
      const i = dayIndex.get(day);
      return i > 0 ? (disclosures.get(days[i - 1]) ?? EMPTY) : EMPTY;
    }],
  ];

  for (const [label, titlesFor] of variants) {
    const r = runBacktest({
      days, barsByDay, initialCapital: CAPITAL, positionSlots: SLOTS,
      select: (bars, day) => {
        const i = dayIndex.get(day);
        const prev = prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined);
        return eventPicks(bars, prev, metaByCode, titlesFor(day)).slice(0, SLOTS);
      },
    });

    const before = r.trades.filter((t) => t.buyDay < SPLIT);
    const after = r.trades.filter((t) => t.buyDay >= SPLIT);
    const overlap = r.trades.filter((t) => d1Keys.has(`${t.buyDay}|${t.code}`)).length;

    console.log("-".repeat(80));
    console.log(`${label}   누적 ${pct(r.totalReturn)} · MDD ${pct(r.maxDrawdown)} · D1 과 겹침 ${overlap}/${r.tradeCount}건 (${pct(overlap / r.tradeCount)})`);
    console.log(HEADER);
    console.log(row("전체", stats(r.trades)));
    console.log(row("~2024-09-23", stats(before)));
    console.log(row("2024-09-24~", stats(after)));

    const years = [...new Set(r.trades.map((t) => t.buyDay.slice(0, 4)))].sort();
    for (const y of years) console.log(row(`  ${y}`, stats(r.trades.filter((t) => t.buyDay.startsWith(y)))));
  }

  console.log("-".repeat(80));
  console.log("참고 D1 확정조건 2종목");
  console.log(HEADER);
  console.log(row("전체", stats(d1.trades)));
  console.log(row("~2024-09-23", stats(d1.trades.filter((t) => t.buyDay < SPLIT))));
  console.log(row("2024-09-24~", stats(d1.trades.filter((t) => t.buyDay >= SPLIT))));

  console.log("\n통과 기준 (V2 로 판단, 결과 보기 전에 정함)");
  console.log("  1. 두 구간 모두 10bp 근사가 플러스   2. 두 구간 모두 평균−2SE > 0");
  console.log("  3. D1 과 겹침 50% 미만               4. 합계(총수익)도 같이 봅니다");
  console.log("  V1 만 좋고 V2 가 나쁘면 수익의 출처가 '15:40 에 몰랐을 정보'라 기각합니다.");
} finally {
  await closeDb();
}
