// 후보가 하루 몇 건 나오나, 조건을 풀면 얼마나 늘고 품질은 어떻게 되나.
// 실행: npm run probe:volume
//
// 거래대금은 이미 쓸어봤고 100억이 최적이었습니다(RESEARCH_NOTES).
// 여기서는 **2차 선별 조건**을 하나씩 풀어 봅니다. 탈락의 대부분이 거기서 납니다.
import { closeDb } from "../src/lib/db.ts";
import { DEFAULT_COST, settle } from "../src/modules/backtest/cost.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { prevDayMap, toScreenInputs } from "../src/modules/screener/backtestAdapter.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { passesBase, screenDay } from "../src/modules/screener/rules.ts";

const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
const metaByCode = await loadStockMeta();
const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);
const HALF = days[Math.floor(days.length / 2)];

const median = (a) => { if (!a.length) return 0; const s=[...a].sort((x,y)=>x-y); const m=s.length>>1; return s.length%2?s[m]:(s[m-1]+s[m])/2; };

/** 한 설정으로 2년을 걸어가며 후보와 성과를 모읍니다. */
function run(params) {
  const past = new Map();
  const perDay = new Map();
  const rets = [];
  const firstHalf = [], secondHalf = [];

  for (let i = 0; i < days.length - 1; i++) {
    const day = days[i], next = days[i + 1];
    const inputs = toScreenInputs(barsByDay.get(day) ?? [],
      prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined), metaByCode,
      { disclosures: disclosures.get(day), past });
    const passed = new Set(screenDay(inputs, params).filter((r) => r.passed).map((r) => r.code));
    perDay.set(day, passed.size);
    const nb = new Map((barsByDay.get(next) ?? []).map((b) => [b.code, b]));

    for (const inp of inputs) {
      const b = nb.get(inp.code);
      if (!b || b.open <= 0) continue;
      const net = settle({ buyPrice: inp.close, sellPrice: b.open, qty: 1, market: inp.market }, DEFAULT_COST).netReturn;
      if (passed.has(inp.code)) {
        rets.push(net);
        (day < HALF ? firstHalf : secondHalf).push(net);
      }
      if (!passesBase(inp, params)) continue;
      const l = past.get(inp.code);
      if (l) l.push(net); else past.set(inp.code, [net]);
    }
  }

  const counts = [...perDay.values()];
  const n = rets.length;
  const sorted = [...rets].sort((a, b) => b - a);
  const tail = sorted.slice(Math.ceil(n * 0.1));
  return {
    n, perDay: n / counts.length,
    zero: counts.filter((c) => c === 0).length / counts.length,
    two: counts.filter((c) => c >= 2).length / counts.length,
    med: median(rets),
    win: rets.filter((r) => r > 0).length / (n || 1),
    tail: tail.reduce((a, b) => a + b, 0) / (tail.length || 1),
    h1: median(firstHalf), h2: median(secondHalf),
  };
}

const show = (label, r) => console.log(
  `${label.padEnd(26)} ${r.perDay.toFixed(2)}건/일  0건인 날 ${(r.zero*100).toFixed(0)}%  2건+ ${(r.two*100).toFixed(0)}%  ` +
  `중앙값 ${(r.med*100).toFixed(3)}%  승률 ${(r.win*100).toFixed(1)}%  꼬리제외 ${(r.tail*100).toFixed(3)}%  ` +
  `[전반 ${(r.h1*100).toFixed(2)}% 후반 ${(r.h2*100).toFixed(2)}%]`);

console.log("기준 (지금 설정)");
show("현재", run(DEFAULT_PARAMS));

console.log("\n2차 선별을 하나씩 푼다");
const variants = [
  ["과거이력 3회→2회", { minPastCount: 2 }],
  ["과거이력 +0.5%→+0.3%", { minPastAvg: 0.003 }],
  ["과거이력 +0.5%→0%", { minPastAvg: 0 }],
  ["양봉 2%→3%", { maxBodyRate: 0.03 }],
  ["양봉 2%→4%", { maxBodyRate: 0.04 }],
  ["종가위치 70%→80%", { maxClosePosition: 0.8 }],
  ["변동폭 10%→13%", { maxVolatility: 0.13 }],
  ["거래량 150%→130%", { minVolumeRatio: 1.3 }],
  ["시총 1000억→500억", { minMarketCap: 500 }],
  ["상승률 하한 2%→1.5%", { minChangeRate: 0.015 }],
];
for (const [label, patch] of variants) show(label, run({ ...DEFAULT_PARAMS, ...patch }));

await closeDb();
