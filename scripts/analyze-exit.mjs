// D2 청산 규칙 검증. 언제 파는 것이 나은지 분봉으로 비교합니다.
//
// 일봉으로는 "갭 +a% 익절 / -b% 손절 / 아니면 시간 청산" 세 경우가 전부
// "시가에 판다"로 붕괴합니다. 분봉이 있어야 시점을 구분할 수 있습니다.
import { asJson, closeDb, db } from "../src/lib/db.ts";
import { DEFAULT_COST, settle } from "../src/modules/backtest/cost.ts";
import { loadMinuteBars } from "../src/modules/backtest/minuteBars.ts";

const p3 = (v) => `${(v * 100).toFixed(3)}%`;

try {
  const sql = db();
  const cached = await sql`select value from strategy_params where key = 'minute_targets'`;
  const targets = asJson(cached[0]?.value)?.list ?? [];
  const mins = await loadMinuteBars();

  // 각 거래에 대해 여러 청산 시점의 가격을 구합니다.
  const priceAt = (byMin, hhmm) => byMin.get(hhmm)?.close ?? null;
  const firstAfter = (byMin, from) => {
    const keys = [...byMin.keys()].filter(k => k >= from).sort();
    return keys.length ? byMin.get(keys[0]) : null;
  };

  const trades = [];
  for (const t of targets) {
    const byMin = mins.get(`${t.code}|${t.sellDay}`);
    if (!byMin || byMin.size === 0) continue;
    const open = firstAfter(byMin, "0900");
    if (!open || open.open <= 0) continue;
    const gap = (open.open - t.buyPrice) / t.buyPrice;
    trades.push({
      ...t, gap,
      openPrice: open.open,
      p0901: priceAt(byMin, "0901"),
      p0903: priceAt(byMin, "0903"),
      p0905: priceAt(byMin, "0905"),
      p0910: priceAt(byMin, "0910"),
      p0920: priceAt(byMin, "0920"),
      p0930: priceAt(byMin, "0930"),
    });
  }

  console.log(`분석 대상 ${trades.length}건 (분봉 있는 것만)\n`);

  const evalAt = (label, priceFn) => {
    const rets = [];
    for (const t of trades) {
      const sell = priceFn(t);
      if (!sell || sell <= 0) continue;
      rets.push(settle({ buyPrice: t.buyPrice, sellPrice: sell, qty: 1, market: t.market }, DEFAULT_COST).netReturn);
    }
    if (!rets.length) { console.log(`  ${label.padEnd(28)} 없음`); return null; }
    const s = [...rets].sort((a, b) => a - b);
    const avg = rets.reduce((a, b) => a + b, 0) / rets.length;
    const med = s[Math.floor(s.length / 2)];
    const win = rets.filter(x => x > 0).length / rets.length;
    console.log(`  ${label.padEnd(28)}${String(rets.length).padStart(5)}  ${p3(avg).padStart(9)}  ${p3(med).padStart(9)}  ${(win * 100).toFixed(1).padStart(6)}%`);
    return { avg, med, win, n: rets.length };
  };

  console.log("■ 고정 시점 청산\n");
  console.log("  청산 시점                    건수     순수익     중앙값     승률");
  console.log("  " + "-".repeat(64));
  evalAt("09:00 시가 (현재 가정)", t => t.openPrice);
  evalAt("09:01", t => t.p0901);
  evalAt("09:03", t => t.p0903);
  evalAt("09:05", t => t.p0905);
  evalAt("09:10 (D2 시간청산)", t => t.p0910);
  evalAt("09:20", t => t.p0920);
  evalAt("09:30", t => t.p0930);

  console.log("\n■ D2 조건부 청산 — 갭 +a% 익절 / -b% 손절 / 아니면 09:10\n");
  console.log("  a / b                        건수     순수익     중앙값     승률");
  console.log("  " + "-".repeat(64));
  for (const [a, b] of [[0.02,0.02],[0.03,0.03],[0.05,0.05],[0.02,0.03],[0.03,0.02],[0.05,0.03]]) {
    evalAt(`+${(a*100).toFixed(0)}% / -${(b*100).toFixed(0)}%`, t => {
      if (t.gap >= a) return t.openPrice;   // 갭상승 → 즉시 익절
      if (t.gap <= -b) return t.openPrice;  // 갭하락 → 즉시 손절
      return t.p0910 ?? t.openPrice;        // 아니면 시간 청산
    });
  }

  console.log("\n■ 갭 구간별 — 어떤 갭일 때 기다리는 게 나은가\n");
  console.log("  갭 구간          건수   09:00 시가   09:10 대기     차이");
  console.log("  " + "-".repeat(60));
  const bands = [[-1,-0.03,"-3%↓"],[-0.03,-0.01,"-3~-1%"],[-0.01,0.01,"-1~+1%"],
                 [0.01,0.03,"+1~3%"],[0.03,0.05,"+3~5%"],[0.05,1,"+5%↑"]];
  for (const [lo, hi, label] of bands) {
    const sub = trades.filter(t => t.gap >= lo && t.gap < hi && t.p0910);
    if (sub.length < 5) continue;
    const r0 = sub.map(t => settle({buyPrice:t.buyPrice,sellPrice:t.openPrice,qty:1,market:t.market}).netReturn);
    const r1 = sub.map(t => settle({buyPrice:t.buyPrice,sellPrice:t.p0910,qty:1,market:t.market}).netReturn);
    const m = a => a.reduce((x,y)=>x+y,0)/a.length;
    const d = m(r1) - m(r0);
    console.log(`  ${label.padEnd(14)}${String(sub.length).padStart(5)}  ${p3(m(r0)).padStart(10)}  ${p3(m(r1)).padStart(10)}  ${p3(d).padStart(9)} ${d>0?"기다림 유리":"즉시 유리"}`);
  }
} finally { await closeDb(); }
