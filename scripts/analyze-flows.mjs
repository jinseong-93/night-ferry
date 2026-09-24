// 수급 주체에 따라 다음 날 성과가 갈리는지 봅니다.
// D1 의 "외국인 또는 기관 순매수" 조건이 값어치를 하는지 검증합니다.
import { closeDb } from "../src/lib/db.ts";
import { settle } from "../src/modules/backtest/cost.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { classifyReason } from "../src/modules/briefing/reason.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { loadFlows } from "../src/modules/screener/flows.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { screenDay } from "../src/modules/screener/rules.ts";

const p3 = (v) => `${(v * 100).toFixed(3)}%`;

function bucketStats(map) {
  const out = [];
  for (const [k, b] of map) {
    const sorted = [...b.rets].sort((a, c) => a - c);
    out.push({
      key: k,
      n: b.n,
      avg: b.sum / b.n,
      med: sorted[Math.floor(sorted.length / 2)],
      win: b.wins / b.n,
    });
  }
  return out;
}
function add(map, key, net) {
  let b = map.get(key);
  if (!b) { b = { n: 0, sum: 0, wins: 0, rets: [] }; map.set(key, b); }
  b.n++; b.sum += net; b.rets.push(net); if (net > 0) b.wins++;
}
function print(title, map, order) {
  console.log(`\n${title}`);
  console.log("  구분                건수    평균순익     중앙값     승률");
  console.log("  " + "-".repeat(54));
  const stats = bucketStats(map);
  const sorted = order ? order.map((k) => stats.find((s) => s.key === k)).filter(Boolean) : stats.sort((a, b) => b.avg - a.avg);
  for (const s of sorted) {
    console.log(`  ${s.key.padEnd(18)}${String(s.n).padStart(5)}  ${p3(s.avg).padStart(10)}  ${p3(s.med).padStart(10)}  ${(s.win * 100).toFixed(1).padStart(6)}%`);
  }
}

try {
  const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
  const meta = await loadStockMeta();
  const flows = await loadFlows(days[0], days[days.length - 1]);
  const disc = await loadDisclosureTitles(days[0], days[days.length - 1]);

  const covered = new Set();
  for (const [, m] of flows) for (const c of m.keys()) covered.add(c);
  console.log(`수급 데이터: ${covered.size}종목 / ${flows.size}일`);

  // 수급 조건은 끄고 나머지 D1 으로 후보를 뽑은 뒤, 수급으로 나눠 봅니다.
  const params = { ...DEFAULT_PARAMS, requireNetBuying: false };

  const bySubject = new Map();
  const byCombo = new Map();
  let skipped = 0;

  for (let i = 1; i < days.length - 1; i++) {
    const day = days[i], next = days[i + 1];
    const bars = barsByDay.get(day) ?? [];
    const dayFlow = flows.get(day);
    if (!dayFlow) continue;

    const inputs = toScreenInputs(bars, prevDayMap(barsByDay, days[i - 1]), meta, dayFlow);
    const passed = screenDay(inputs, params).filter((r) => r.passed);
    if (passed.length === 0) continue;

    const nextBars = new Map((barsByDay.get(next) ?? []).map((b) => [b.code, b]));
    const dayDisc = disc.get(day) ?? new Map();

    for (const r of passed) {
      const bar = bars.find((b) => b.code === r.code);
      const nb = nextBars.get(r.code);
      const f = dayFlow.get(r.code);
      if (!bar || !nb || nb.open <= 0) continue;
      if (!f) { skipped++; continue; }

      const net = settle({ buyPrice: bar.close, sellPrice: nb.open, qty: 1, market: bar.market }).netReturn;
      const fb = f.foreignAmt > 0, ib = f.instAmt > 0;
      const subject = fb && ib ? "외국인+기관" : fb ? "외국인만" : ib ? "기관만" : "둘 다 순매도";
      add(bySubject, subject, net);

      const kind = classifyReason(dayDisc.get(r.code) ?? []).kind;
      const netBuy = fb || ib;
      add(byCombo, `${netBuy ? "순매수" : "순매도"} / ${kind}`, net);
    }
  }

  console.log(`수급 데이터 없어 제외한 후보: ${skipped.toLocaleString()}건`);
  print("수급 주체별 다음 날 성과 (D1 통과, 수급조건 제외, 1주 기준, 비용 차감)",
    bySubject, ["외국인+기관", "외국인만", "기관만", "둘 다 순매도"]);

  // D1 조건 판정
  const s = bucketStats(bySubject);
  const buy = s.filter((x) => x.key !== "둘 다 순매도");
  const sell = s.find((x) => x.key === "둘 다 순매도");
  const buyN = buy.reduce((a, x) => a + x.n, 0);
  const buyAvg = buy.reduce((a, x) => a + x.avg * x.n, 0) / buyN;
  console.log("\n" + "=".repeat(58));
  console.log(`순매수 ${buyN}건 평균 ${p3(buyAvg)}  vs  순매도 ${sell?.n ?? 0}건 평균 ${p3(sell?.avg ?? 0)}`);
  if (sell && buyAvg > sell.avg + 0.0005) console.log("→ 수급 조건이 기여합니다. D1 에 유지하세요.");
  else if (sell && buyAvg < sell.avg - 0.0005) console.log("→ 순매도 쪽이 낫습니다. 가설과 반대입니다.");
  else console.log("→ 유의한 차이가 없습니다. D1 에서 빼면 후보가 늘어납니다.");
  console.log("=".repeat(58));

  print("수급 × 공시 사유 (두 신호가 겹치는가)", byCombo);
} finally {
  await closeDb();
}
