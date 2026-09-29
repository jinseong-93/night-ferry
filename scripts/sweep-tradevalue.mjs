// 거래대금 하한을 쓸어 봅니다. D1 확정 때는 300억 vs 100억만 비교했고
// 그보다 낮은 값은 시험한 적이 없습니다.
//
// 포트폴리오 시뮬레이션이 아니라 **후보별 다음 날 순수익**을 직접 봅니다.
// 자리 배분이 끼면 값이 흔들려 조건 자체의 효과가 흐려집니다.
import { closeDb } from "../src/lib/db.ts";
import { DEFAULT_COST, settle } from "../src/modules/backtest/cost.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { passesBase, screenDay } from "../src/modules/screener/rules.ts";

const THRESHOLDS = [20, 30, 50, 70, 100, 150, 200, 300].map((억) => 억 * 100_000_000);

const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
const metaByCode = await loadStockMeta();
const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);
console.log(`${days.length}거래일 (${days[0]} ~ ${days.at(-1)})\n`);

const median = (a) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const halves = [];
console.log("하한      후보/일   총건수   승률    중앙값    평균     상위10%제외");
console.log("─".repeat(68));

for (const minTradeValue of THRESHOLDS) {
  const params = { ...DEFAULT_PARAMS, minTradeValue };
  const past = new Map();
  const rets = [];
  const half = days[Math.floor(days.length / 2)];
  const firstHalf = [];
  const secondHalf = [];

  for (let i = 0; i < days.length - 1; i++) {
    const day = days[i];
    const nextDay = days[i + 1];
    const prev = prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined);
    const inputs = toScreenInputs(barsByDay.get(day) ?? [], prev, metaByCode, {
      disclosures: disclosures.get(day),
      past,
    });
    const results = screenDay(inputs, params);
    const passed = new Set(results.filter((r) => r.passed).map((r) => r.code));
    const nextBars = new Map((barsByDay.get(nextDay) ?? []).map((b) => [b.code, b]));

    for (const inp of inputs) {
      const nb = nextBars.get(inp.code);
      if (!nb || nb.open <= 0) continue;
      const r = settle(
        { buyPrice: inp.close, sellPrice: nb.open, qty: 1, market: inp.market },
        DEFAULT_COST,
      );
      if (passed.has(inp.code)) {
        rets.push(r.netReturn);
        (day < half ? firstHalf : secondHalf).push(r.netReturn);
      }
      // 판정이 끝난 뒤에 이력을 쌓습니다. 기준 조건 통과분만.
      if (!passesBase(inp, params)) continue;
      const list = past.get(inp.code);
      if (list) list.push(r.netReturn);
      else past.set(inp.code, [r.netReturn]);
    }
  }

  const n = rets.length;
  const win = rets.filter((r) => r > 0).length / (n || 1);
  const avg = rets.reduce((a, b) => a + b, 0) / (n || 1);
  const sorted = [...rets].sort((a, b) => b - a);
  const tail = sorted.slice(Math.ceil(n * 0.1));
  const tailAvg = tail.reduce((a, b) => a + b, 0) / (tail.length || 1);

  const stat = (a) =>
    `${(a.filter((r) => r > 0).length / (a.length || 1) * 100).toFixed(1)}% / ${(median(a) * 100).toFixed(3)}%`;
  halves.push(
    `${String(Math.round(minTradeValue / 1e8)).padStart(4)}억  ` +
      `전반 ${String(firstHalf.length).padStart(4)}건 ${stat(firstHalf).padStart(16)}   ` +
      `후반 ${String(secondHalf.length).padStart(4)}건 ${stat(secondHalf).padStart(16)}`,
  );

  console.log(
    `${String(Math.round(minTradeValue / 1e8)).padStart(4)}억` +
      `${(n / (days.length - 1)).toFixed(2).padStart(9)}` +
      `${String(n).padStart(9)}` +
      `${(win * 100).toFixed(1).padStart(8)}%` +
      `${(median(rets) * 100).toFixed(3).padStart(9)}%` +
      `${(avg * 100).toFixed(3).padStart(8)}%` +
      `${(tailAvg * 100).toFixed(3).padStart(11)}%`,
  );
}

console.log("\n앞뒤 1년으로 나눠 보기 (승률 / 중앙값)");
console.log("─".repeat(68));
for (const h of halves) console.log(h);

await closeDb();
