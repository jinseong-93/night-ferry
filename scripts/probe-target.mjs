// "매도 타점"을 걸면 시초가 매도보다 나은가. 실행: npm run probe:target
//
// 광고에서 파는 "얼마까지 오를지 예상해 매도 타점을 잡아준다"를 그대로 재봅니다.
// 실제 2차 선별까지 통과한 후보로만 셉니다 (probe-volume 과 같은 모집단).
//
// 규칙: 매수가(전일 종가) 대비 +X% 에 지정가 매도를 걸고 하루 기다린다.
//       당일 고가가 목표에 닿으면 그 가격에 체결, 못 닿으면 종가에 판다.
//
// **낙관적인 가정입니다.** 고가가 목표를 스치기만 해도 체결됐다고 봅니다.
// 실제로는 호가가 지나가며 미체결될 수 있습니다. 그런데도 결과가 나쁘면
// 아이디어 자체가 안 되는 것입니다.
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
const median = (a) => { if (!a.length) return 0; const s=[...a].sort((x,y)=>x-y); const m=s.length>>1; return s.length%2?s[m]:(s[m-1]+s[m])/2; };

// 후보를 한 번만 걸러 모읍니다. 청산 규칙은 이 목록 위에서 바꿔 끼웁니다.
const trades = [];
const past = new Map();
for (let i = 0; i < days.length - 1; i++) {
  const day = days[i], next = days[i + 1];
  const inputs = toScreenInputs(barsByDay.get(day) ?? [],
    prevDayMap(barsByDay, i > 0 ? days[i - 1] : undefined), metaByCode,
    { disclosures: disclosures.get(day), past });
  const passed = new Set(screenDay(inputs, DEFAULT_PARAMS).filter((r) => r.passed).map((r) => r.code));
  const nb = new Map((barsByDay.get(next) ?? []).map((b) => [b.code, b]));

  for (const inp of inputs) {
    const b = nb.get(inp.code);
    if (!b || b.open <= 0) continue;
    const net = settle({ buyPrice: inp.close, sellPrice: b.open, qty: 1, market: inp.market }, DEFAULT_COST).netReturn;
    if (passed.has(inp.code)) {
      trades.push({ buy: inp.close, open: b.open, high: b.high, low: b.low, close: b.close, market: inp.market });
    }
    if (!passesBase(inp, DEFAULT_PARAMS)) continue;
    const l = past.get(inp.code);
    if (l) l.push(net); else past.set(inp.code, [net]);
  }
}

const net = (t, sellPrice) =>
  settle({ buyPrice: t.buy, sellPrice, qty: 1, market: t.market }, DEFAULT_COST).netReturn;

const stat = (rets, extra = "") => {
  const n = rets.length;
  const tail = [...rets].sort((a, b) => b - a).slice(Math.ceil(n * 0.1));
  return `평균 ${(rets.reduce((a,b)=>a+b,0)/n*100).toFixed(3)}%  중앙값 ${(median(rets)*100).toFixed(3)}%  ` +
    `승률 ${(rets.filter(r=>r>0).length/n*100).toFixed(1)}%  꼬리제외 ${(tail.reduce((a,b)=>a+b,0)/tail.length*100).toFixed(3)}%${extra}`;
};

console.log(`후보 ${trades.length}건 (${days[0]} ~ ${days[days.length-1]})\n`);
console.log(`시초가 매도 (지금)        ${stat(trades.map((t) => net(t, t.open)))}`);
console.log(`종가까지 보유             ${stat(trades.map((t) => net(t, t.close)))}`);

console.log("\n매수가 대비 +X% 목표가를 걸고 기다린다 (못 닿으면 종가 매도)");
for (const x of [0.01, 0.02, 0.03, 0.05, 0.10]) {
  let hit = 0;
  const rets = trades.map((t) => {
    const target = t.buy * (1 + x);
    if (t.high >= target) { hit++; return net(t, target); }
    return net(t, t.close);
  });
  console.log(`  목표 +${String((x*100).toFixed(0)).padStart(2)}%               ${stat(rets, `  목표도달 ${(hit/trades.length*100).toFixed(1)}%`)}`);
}

console.log("\n상한선 — 예측이 완벽하다면");
console.log(`  당일 고가에 매도         ${stat(trades.map((t) => net(t, t.high)))}`);
console.log(`  시가·고가 중 높은 쪽     ${stat(trades.map((t) => net(t, Math.max(t.open, t.high))))}`);

console.log("\n참고 — 다음 날 고가·저가가 매수가 대비 어디까지 갔나");
const hi = trades.map((t) => t.high/t.buy - 1), lo = trades.map((t) => t.low/t.buy - 1);
console.log(`  고가 중앙값 ${(median(hi)*100).toFixed(2)}%   저가 중앙값 ${(median(lo)*100).toFixed(2)}%`);
console.log(`  시가가 당일 고가였던 비율 ${(trades.filter((t) => t.open >= t.high).length/trades.length*100).toFixed(1)}%`);
console.log("\n절반은 시초가, 절반은 목표가 (실제로 나눠 걸 수 있는 방식)");
for (const x of [0.01, 0.02, 0.03]) {
  const rets = trades.map((t) => {
    const target = t.buy * (1 + x);
    const second = t.high >= target ? net(t, target) : net(t, t.close);
    return (net(t, t.open) + second) / 2;
  });
  console.log(`  목표 +${String((x*100).toFixed(0)).padStart(2)}%               ${stat(rets)}`);
}

console.log("\n예측 가능한가 — 시초가 갭으로 목표 도달을 맞출 수 있나");
const buckets = [[-99,-2],[-2,-0.5],[-0.5,0.5],[0.5,2],[2,99]];
for (const [lo2, hi2] of buckets) {
  const sub = trades.filter((t) => { const g=(t.open/t.buy-1)*100; return g>=lo2 && g<hi2; });
  if (sub.length < 20) continue;
  const reach = (x) => (sub.filter((t) => t.high >= t.buy*(1+x)).length/sub.length*100).toFixed(0);
  const openRet = sub.map((t) => net(t, t.open));
  console.log(`  갭 ${String(lo2===-99?"≤-2":lo2).padStart(4)}~${String(hi2===99?"2+":hi2).padEnd(4)}% ${String(sub.length).padStart(3)}건  ` +
    `+1%도달 ${reach(0.01).padStart(3)}%  +2% ${reach(0.02).padStart(3)}%  +3% ${reach(0.03).padStart(3)}%  ` +
    `시초가매도 중앙값 ${(median(openRet)*100).toFixed(2)}%`);
}
await closeDb();
