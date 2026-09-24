// 공시 유무·성격에 따라 다음 날 수익이 갈리는지 봅니다.
// 브리프 3.4 의 "이유 불명 종목 제외" 가설을 검증합니다.
import { closeDb } from "../src/lib/db.ts";
import { settle } from "../src/modules/backtest/cost.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { classifyReason } from "../src/modules/briefing/reason.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { screenDay } from "../src/modules/screener/rules.ts";

const pct = (v) => `${(v * 100).toFixed(3)}%`;

try {
  const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
  const meta = await loadStockMeta();
  const discByDay = await loadDisclosureTitles(days[0], days[days.length - 1]);

  // 공시 수집이 끝난 구간만 씁니다.
  const covered = days.filter((d) => discByDay.has(d));
  console.log(`거래일 ${days.length}일 중 공시 수집 완료 ${covered.length}일`);
  console.log(`분석 구간: ${covered[0]} ~ ${covered[covered.length - 1]}\n`);

  // 사유 종류별 통계
  const buckets = new Map(); // kind -> {n, sumNet, wins, rets[]}
  const add = (kind, net) => {
    let b = buckets.get(kind);
    if (!b) { b = { n: 0, sum: 0, wins: 0, rets: [] }; buckets.set(kind, b); }
    b.n++; b.sum += net; b.rets.push(net); if (net > 0) b.wins++;
  };

  for (let i = 0; i < days.length - 1; i++) {
    const day = days[i], next = days[i + 1];
    if (!discByDay.has(day)) continue;

    const bars = barsByDay.get(day) ?? [];
    const inputs = toScreenInputs(bars, prevDayMap(barsByDay, days[i - 1]), meta);
    const passed = screenDay(inputs, DEFAULT_PARAMS).filter((r) => r.passed);
    if (passed.length === 0) continue;

    const nextBars = new Map((barsByDay.get(next) ?? []).map((b) => [b.code, b]));
    const dayDisc = discByDay.get(day) ?? new Map();

    for (const r of passed) {
      const bar = bars.find((b) => b.code === r.code);
      const nb = nextBars.get(r.code);
      if (!bar || !nb || nb.open <= 0) continue;
      const res = settle({ buyPrice: bar.close, sellPrice: nb.open, qty: 1, market: bar.market });
      const kind = classifyReason(dayDisc.get(r.code) ?? []).kind;
      add(kind, res.netReturn);
    }
  }

  console.log("사유 종류별 다음 날 성과 (D1 통과 종목, 1주 기준, 비용 차감)\n");
  console.log("  사유      건수    평균순익     중앙값     승률");
  console.log("  " + "-".repeat(48));
  const order = ["호재", "중립", "없음", "악재"];
  for (const kind of order) {
    const b = buckets.get(kind);
    if (!b) continue;
    const sorted = [...b.rets].sort((a, c) => a - c);
    const med = sorted[Math.floor(sorted.length / 2)];
    console.log(
      `  ${kind.padEnd(8)}${String(b.n).padStart(5)}  ${pct(b.sum / b.n).padStart(10)}  ${pct(med).padStart(10)}  ${((b.wins / b.n) * 100).toFixed(1).padStart(6)}%`,
    );
  }

  const all = [...buckets.values()].reduce((a, b) => ({ n: a.n + b.n, sum: a.sum + b.sum }), { n: 0, sum: 0 });
  console.log("  " + "-".repeat(48));
  console.log(`  전체    ${String(all.n).padStart(5)}  ${pct(all.sum / all.n).padStart(10)}`);

  // 가설 판정
  const good = buckets.get("호재"), none = buckets.get("없음"), bad = buckets.get("악재");
  console.log("\n" + "=".repeat(56));
  if (good && none) {
    const gm = good.sum / good.n, nm = none.sum / none.n;
    console.log(`호재 공시 ${pct(gm)}  vs  공시 없음 ${pct(nm)}   차이 ${pct(gm - nm)}`);
    if (gm > nm + 0.001) console.log("→ 사유가 있는 종목이 낫습니다. 2차 필터가 값어치를 합니다.");
    else if (gm < nm - 0.001) console.log("→ 오히려 공시 없는 쪽이 낫습니다. 가설과 반대입니다.");
    else console.log("→ 유의한 차이가 없습니다. 공시 유무로는 갈리지 않습니다.");
  }
  if (bad) console.log(`악재 공시 ${pct(bad.sum / bad.n)} — 제외 조건이 맞는지 확인`);
  console.log("=".repeat(56));
} finally {
  await closeDb();
}
