// 두 번째 바구니 B(업종 동반 상승 종가매매)를 백테스트합니다. 실행: npm run backtest:theme
//
// 규칙과 통과 기준은 결과를 보기 전에 정했습니다(context-notes 2026-10-05).
//   B1 주도주 — 동반 상승 업종에서 본인도 +2% ~ +22%
//   B2 후발주 — 동반 상승 업종에서 아직 0% ~ +2% 미만 (순환매 가설)
// 업종 단계(대·중·소)는 수익을 보지 않고 구조로 고릅니다. 매도·비용·자리 수(2)는 D1 과 같습니다.
import { closeDb } from "../src/lib/db.ts";
import { runBacktest, screenerSelector } from "../src/modules/backtest/engine.ts";
import { loadBars, loadSectors, loadStockMeta } from "../src/modules/backtest/store.ts";
import { chooseSectorLevel, THEME_RULES, themePicks } from "../src/modules/backtest/theme.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { prevDayMap } from "../src/modules/screener/backtestAdapter.ts";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const CAPITAL = 1_000_000;
const SLOTS = 2;
const SPLIT = "2024-09-24";
const NAMES = { l: "대분류", m: "중분류", s: "소분류" };

try {
  const [fromArg, toArg] = process.argv.slice(2);
  const { days, barsByDay } = await loadBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31");
  if (days.length < 2) {
    console.error("일봉 데이터가 부족합니다.");
    process.exit(1);
  }
  const metaByCode = await loadStockMeta();
  const sectorOf = await loadSectors();
  if (![...sectorOf.values()].some((s) => s.l || s.m || s.s)) {
    console.error("업종 코드가 비어 있습니다. npm run stocks:sync → npm run db:init:research → npm run research:sync 순서로 채우세요.");
    process.exit(1);
  }
  const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);

  console.log("=".repeat(80));
  console.log("두 번째 바구니 B — 업종 동반 상승 종가매매 (종가 매수 → 다음 거래일 시가 매도, 2종목)");
  console.log("=".repeat(80));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일)`);

  // 일봉이 있는 일반 주식 기준으로 업종 구조를 봅니다.
  const codes = new Set();
  for (const bars of barsByDay.values()) for (const b of bars) codes.add(b.code);
  const { level, stats: lv } = chooseSectorLevel(sectorOf, codes);
  console.log(`\n업종 단계 (수익을 보지 않고 구조로 선택 — 업종 ${THEME_RULES.minGroups}개↑ · 업종당 중앙값 ${THEME_RULES.minMedianSize}종목↑ 중 가장 잘게)`);
  for (const s of lv) {
    console.log(`  ${NAMES[s.level]}  업종 ${String(s.groups).padStart(4)}개 · 업종당 중앙값 ${String(s.medianSize).padStart(4)}종목 · 분류된 종목 ${s.covered}${s.level === level ? "   ← 사용" : ""}`);
  }
  console.log(`\n규칙 동반 상승 = 업종 안(거래대금 10억↑)에서 +3%↑ 종목이 3개↑ 그리고 20%↑`);
  console.log(`     후보 = 시총 1000억↑ · 거래대금 100억↑ · 하드 제외 · B1 +2~22% / B2 0~+2% 미만\n`);

  const d1 = runBacktest({
    days, barsByDay, initialCapital: CAPITAL, positionSlots: SLOTS,
    select: screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, maxPicks: SLOTS }),
  });
  const d1Keys = new Set(d1.trades.map((t) => `${t.buyDay}|${t.code}`));
  const dayIndex = new Map(days.map((d, i) => [d, i]));

  for (const [label, variant] of [["B1 주도주", "leader"], ["B2 후발주", "laggard"]]) {
    let hotDays = 0;
    const r = runBacktest({
      days, barsByDay, initialCapital: CAPITAL, positionSlots: SLOTS,
      select: (bars, day) => {
        const i = dayIndex.get(day);
        const prev = prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined);
        const picks = themePicks(bars, prev, metaByCode, sectorOf, level, variant).slice(0, SLOTS);
        if (picks.length > 0) hotDays++;
        return picks;
      },
    });
    const overlap = r.trades.filter((t) => d1Keys.has(`${t.buyDay}|${t.code}`)).length;

    console.log("-".repeat(80));
    console.log(`${label}   누적 ${pct(r.totalReturn)} · MDD ${pct(r.maxDrawdown)} · 산 날 ${hotDays}일 · D1 과 겹침 ${overlap}/${r.tradeCount}건 (${pct(overlap / r.tradeCount)})`);
    console.log(HEADER);
    console.log(row("전체", stats(r.trades)));
    console.log(row("~2024-09-23", stats(r.trades.filter((t) => t.buyDay < SPLIT))));
    console.log(row("2024-09-24~", stats(r.trades.filter((t) => t.buyDay >= SPLIT))));
    const years = [...new Set(r.trades.map((t) => t.buyDay.slice(0, 4)))].sort();
    for (const y of years) console.log(row(`  ${y}`, stats(r.trades.filter((t) => t.buyDay.startsWith(y)))));
  }

  console.log("-".repeat(80));
  console.log("참고 D1 확정조건 2종목");
  console.log(HEADER);
  console.log(row("전체", stats(d1.trades)));
  console.log(row("~2024-09-23", stats(d1.trades.filter((t) => t.buyDay < SPLIT))));
  console.log(row("2024-09-24~", stats(d1.trades.filter((t) => t.buyDay >= SPLIT))));

  console.log("\n통과 기준 (결과 보기 전에 정함)");
  console.log("  1. 두 구간 모두 10bp 근사가 플러스   2. 두 구간 모두 평균−2SE > 0");
  console.log("  3. D1 과 겹침 50% 미만               4. 합계(총수익)도 같이 봅니다");
} finally {
  await closeDb();
}
