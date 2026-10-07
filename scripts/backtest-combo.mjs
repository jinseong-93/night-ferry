// D1 + B1(업종 동반 상승 주도주) 합산 백테스트. D1 을 먼저 사고 남는 자리만 B1 로 채웁니다. 실행: npm run backtest:combo
//
// 설계와 통과 기준은 결과를 보기 전에 정했습니다(context-notes 2026-10-05 "D1 + B1 합산").
import { closeDb } from "../src/lib/db.ts";
import { runBacktest, screenerSelector } from "../src/modules/backtest/engine.ts";
import { loadBars, loadSectors, loadStockMeta } from "../src/modules/backtest/store.ts";
import { chooseSectorLevel, themePicks } from "../src/modules/backtest/theme.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { prevDayMap } from "../src/modules/screener/backtestAdapter.ts";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const CAPITAL = 1_000_000;
const SLOTS = 2;
const SPLIT = "2024-09-24";
const MAX_MDD = 0.18;

/** 같은 날 거래를 하루 평균으로 묶은 평균과 표준오차. 같은 날 같은 업종 종목은 서로 독립이 아닙니다. */
function dayClustered(trades) {
  const byDay = new Map();
  for (const t of trades) byDay.set(t.buyDay, [...(byDay.get(t.buyDay) ?? []), t.netReturn]);
  const xs = [...byDay.values()].map((rs) => rs.reduce((a, r) => a + r, 0) / rs.length);
  const n = xs.length;
  const avg = xs.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - avg) ** 2, 0) / (n - 1));
  return { days: n, avg, se: sd / Math.sqrt(n) };
}

try {
  const [fromArg, toArg] = process.argv.slice(2);
  const { days, barsByDay } = await loadBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31");
  if (days.length < 2) {
    console.error("일봉 데이터가 부족합니다.");
    process.exit(1);
  }
  const metaByCode = await loadStockMeta();
  const sectorOf = await loadSectors();
  const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);
  const codes = new Set();
  for (const bars of barsByDay.values()) for (const b of bars) codes.add(b.code);
  const { level } = chooseSectorLevel(sectorOf, codes);
  const dayIndex = new Map(days.map((d, i) => [d, i]));

  // screenerSelector 는 과거 이력을 안에 쌓습니다. 실행마다 새로 만들어야 이력이 겹치지 않습니다.
  const d1Select = () => screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, maxPicks: SLOTS });
  /** 그날 B1 로 채운 종목. 합산 결과에서 채움 거래만 골라낼 때 씁니다. */
  const filled = new Set();
  const comboSelect = () => {
    const d1 = d1Select();
    return (bars, day) => {
      const picks = [...d1(bars, day)];
      if (picks.length >= SLOTS) return picks;
      const i = dayIndex.get(day);
      const prev = prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined);
      const taken = new Set(picks.map((p) => p.code));
      for (const p of themePicks(bars, prev, metaByCode, sectorOf, level, "leader")) {
        if (picks.length >= SLOTS) break;
        if (taken.has(p.code)) continue;
        picks.push(p);
        filled.add(`${day}|${p.code}`);
      }
      return picks;
    };
  };

  const run = (makeSelect, bps) => runBacktest({ days, barsByDay, initialCapital: CAPITAL, positionSlots: SLOTS, select: makeSelect(), sellSlippageBps: bps });
  const d1 = run(d1Select, 0);
  const d1s = run(d1Select, 10);
  const combo = run(comboSelect, 0);
  const combos = run(comboSelect, 10);
  const fill = combo.trades.filter((t) => filled.has(`${t.buyDay}|${t.code}`));
  const core = combo.trades.filter((t) => !filled.has(`${t.buyDay}|${t.code}`));

  console.log("=".repeat(80));
  console.log("D1 + B1 합산 — D1 먼저, 남는 자리만 B1 주도주 (종가 매수 → 다음 거래일 시가 매도, 2자리)");
  console.log("=".repeat(80));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일) · 업종 단계 ${level}\n`);
  console.log(`              누적(0bp)   MDD(0bp)  누적(10bp)  MDD(10bp)   거래`);
  for (const [label, a, b] of [["D1 단독", d1, d1s], ["D1 + B1", combo, combos]]) {
    console.log(`  ${label.padEnd(10)}${pct(a.totalReturn).padStart(11)}${pct(a.maxDrawdown).padStart(11)}${pct(b.totalReturn).padStart(12)}${pct(b.maxDrawdown).padStart(11)}${String(a.tradeCount).padStart(7)}`);
  }

  for (const [label, trades] of [["합산 전체", combo.trades], ["그중 D1 몫", core], ["그중 B1 채움", fill]]) {
    console.log("-".repeat(80));
    console.log(label);
    console.log(HEADER);
    console.log(row("전체", stats(trades)));
    console.log(row("~2024-09-23", stats(trades.filter((t) => t.buyDay < SPLIT))));
    console.log(row("2024-09-24~", stats(trades.filter((t) => t.buyDay >= SPLIT))));
  }
  const years = [...new Set(fill.map((t) => t.buyDay.slice(0, 4)))].sort();
  console.log("  B1 채움 연도별");
  for (const y of years) console.log(row(`  ${y}`, stats(fill.filter((t) => t.buyDay.startsWith(y)))));

  const c = dayClustered(fill);
  const sBefore = stats(fill.filter((t) => t.buyDay < SPLIT));
  const sAfter = stats(fill.filter((t) => t.buyDay >= SPLIT));
  const checks = [
    [`1. 채움 거래 두 구간 10bp 플러스 (${pct(sBefore.avg - 0.001)} / ${pct(sAfter.avg - 0.001)})`, sBefore.avg - 0.001 > 0 && sAfter.avg - 0.001 > 0],
    [`2. 채움 거래 날짜로 묶은 평균−2SE > 0 (${c.days}일, ${pct(c.avg)} − 2×${pct(c.se)} = ${pct(c.avg - 2 * c.se)})`, c.avg - 2 * c.se > 0],
    [`3. 합산 MDD(10bp) ${pct(MAX_MDD)} 이하 (${pct(combos.maxDrawdown)})`, combos.maxDrawdown <= MAX_MDD],
  ];
  console.log("-".repeat(80));
  console.log("통과 기준 (결과 보기 전에 정함)");
  for (const [text, ok] of checks) console.log(`  ${ok ? "통과" : "미달"}  ${text}`);
  console.log(`  참고  4. 합계 D1 단독 ${(stats(d1.trades).sum * 100).toFixed(0)} → 합산 ${(stats(combo.trades).sum * 100).toFixed(0)}`);
} finally {
  await closeDb();
}
