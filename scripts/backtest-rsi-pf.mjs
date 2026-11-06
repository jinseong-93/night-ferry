// RSI(2) 단기 역추세를 실제 계좌처럼 굴려 봅니다 — 자금·자리 제한, 신호가 많은 날은 RSI 낮은 순으로 삽니다.
// 실행: npm run backtest:rsi:pf [-- 시작일 종료일] [--capital=500000]
//       npm run backtest:rsi:pf -- --us [--capital=10000] [--fee=0.0007]
//
// 종목별 백테스트(backtest:rsi)는 신호를 전부 산다고 가정해 동시 보유가 수십~수백 종목이었습니다.
// 여기서는 자리 3·5·10개, 고르는 순서, 꼬리 손실 대책을 같은 계좌로 비교하고, 같은 기간 시장 보유와 나란히 봅니다.
// 기본 조합은 2026-11-06 backtest:rsi 의 [3] 에서 국내·미국 모두 앞 구간 1위였던 "RSI<5 · RSI>70 청산 · 종가 매수"입니다.
// 미국은 수수료 편도 0.25%·0.07% 두 경우를 같이 봅니다(본인 계좌 실제 값 미확인). 미국 기본 자금은 1만 달러입니다 —
// 50만원(약 370달러)으로는 자리당 금액보다 비싼 종목이 대부분이라 의미 있는 비교가 안 됩니다.
import { closeDb } from "../src/lib/db.ts";
import { buyCost, sellCost } from "../src/modules/backtest/cost.ts";
import { curveStats, simulatePortfolio } from "../src/modules/backtest/portfolio.ts";
import { RSI_DEFAULTS, rsiCandidates } from "../src/modules/backtest/rsiReversion.ts";
import { SPLIT, US_MIN_TRADE_VALUE, loadByCode, marketDailyReturns, marketFilter, parseArgs, seeded } from "./research-common.mjs";
import { pct } from "./report-stats.mjs";

const argv = process.argv.slice(2);
const { us: US, from, to } = parseArgs(argv);
const capArg = argv.find((a) => a.startsWith("--capital="));
const CAPITAL = capArg ? Number(capArg.slice(10)) : US ? 10_000 : 500_000;
const feeArg = argv.find((a) => a.startsWith("--fee="));
const FEES = feeArg ? [Number(feeArg.slice(6))] : [0.0025, 0.0007];
const money = (v) => (US ? `$${Math.round(v).toLocaleString()}` : `${Math.round(v).toLocaleString()}원`);

/** 국내는 cost.ts(수수료·거래세), 미국은 편도 수수료율 */
function costs(fee) {
  return US
    ? { buyCost: (a) => a * fee, sellCost: (a) => a * fee }
    : { buyCost: (a) => buyCost(a), sellCost: (a, c) => sellCost(a, c.market) };
}

/** 구간 수익률을 연율로. 평가액 곡선에서 [a, b) 날짜만 잘라 봅니다 */
function periodCagr(equity, fromDay, toDay) {
  const seg = equity.filter((e) => e.day >= fromDay && e.day < toDay);
  if (seg.length < 2) return NaN;
  const years = (Date.parse(seg[seg.length - 1].day) - Date.parse(seg[0].day)) / (365.25 * 86_400_000);
  return years > 0 ? (seg[seg.length - 1].value / seg[0].value) ** (1 / years) - 1 : NaN;
}

const HEAD = "  " + "".padEnd(30) + "최종".padStart(14) + "연복리".padStart(9) + "최대낙폭".padStart(9) + "거래".padStart(7) +
  "승률".padStart(8) + "거래평균".padStart(9) + "평균보유".padStart(8) + "못산후보".padStart(9) + "~2022".padStart(9) + "2023~".padStart(9);

function rowOf(label, r) {
  const s = curveStats(r.equity, CAPITAL);
  const n = r.trades.length;
  const win = n ? r.trades.filter((t) => t.netPnl > 0).length / n : NaN;
  const avg = n ? r.trades.reduce((a, t) => a + t.netReturn, 0) / n : NaN;
  const held = r.equity.reduce((a, e) => a + e.held, 0) / Math.max(1, r.equity.length);
  return "  " + label.padEnd(30) + money(s.final).padStart(14) + pct(s.cagr).padStart(9) + pct(s.mdd).padStart(9) +
    String(n).padStart(7) + pct(win).padStart(8) + pct(avg).padStart(9) + held.toFixed(1).padStart(8) + String(r.skipped).padStart(9) +
    pct(periodCagr(r.equity, "0000", SPLIT)).padStart(9) + pct(periodCagr(r.equity, SPLIT, "9999")).padStart(9);
}

try {
  const { days, byCode } = await loadByCode(US, from, to);
  if (days.length < 300) {
    console.error(US ? "미국 일봉이 부족합니다. npm run us:collect 로 연구 DB 를 채우세요." : "일봉 데이터가 부족합니다.");
    process.exit(1);
  }
  const closes = new Map([...byCode].map(([code, bars]) => [code, new Map(bars.map((b) => [b.tradeDay, b.close]))]));
  const closeOf = (code, day) => closes.get(code)?.get(day);
  const market = await marketFilter(US, byCode, 200);
  const mret = await marketDailyReturns(US, byCode);

  const BASE = { ...RSI_DEFAULTS, entryBelow: 5, exit: "rsi", entry: "close", ...(US ? { minAvgTradeValue: US_MIN_TRADE_VALUE } : {}) };
  const candidatesOf = (params) => {
    const out = [];
    for (const bars of byCode.values()) out.push(...rsiCandidates(bars, params));
    return out;
  };
  const run = (cands, slots, fee) => simulatePortfolio(days, cands, closeOf, { capital: CAPITAL, slots, ...costs(fee) });

  console.log("=".repeat(122));
  console.log(`RSI(2) 단기 역추세 — 실제 계좌처럼 (${US ? "미국 S&P500" : "국내"}) · 시작 자금 ${money(CAPITAL)}`);
  console.log("=".repeat(122));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} · 종목 ${byCode.size}개 · 앞/뒤 구간 경계 ${SPLIT}`);
  console.log("기본  종가 > 200일선 · RSI(2) < 5 → 그날 종가 매수 → RSI > 70 인 날 종가 매도 · 10거래일 기한 · 손절 없음");
  console.log("      신호가 자리보다 많은 날은 RSI 낮은 순. 자리당 금액 = 평가액 ÷ 자리 수, 정수 주. 한 종목 한 자리");
  console.log(`비용  ${US ? `수수료 편도 ${FEES.map((f) => `${+(f * 100).toFixed(3)}%`).join(" / ")} (환전·양도세 제외)` : "수수료 + 거래세"}\n`);

  // 시장 보유
  let v = CAPITAL;
  const mEquity = days.filter((d) => mret.ret.has(d)).map((d) => ({ day: d, value: (v *= 1 + mret.ret.get(d)) }));
  const ms = curveStats(mEquity, CAPITAL);
  console.log(`[0] ${mret.label} 보유 — 최종 ${money(ms.final)} · 연복리 ${pct(ms.cagr)} · 최대낙폭 ${pct(ms.mdd)} · ~2022 ${pct(periodCagr(mEquity, "0000", SPLIT))} · 2023~ ${pct(periodCagr(mEquity, SPLIT, "9999"))}`);
  if (!US) console.log("    (국내 기준선은 전날 거래대금 10억↑ 종목 동일가중 근사입니다. 지수가 아니라 참고용)");

  const base = candidatesOf(BASE);
  for (const fee of FEES) {
    console.log(`\n[1] 자리 수 ${US ? `· 수수료 편도 ${+(fee * 100).toFixed(3)}%` : ""}`);
    console.log(HEAD);
    for (const slots of [3, 5, 10]) console.log(rowOf(`자리 ${slots}개`, run(base, slots, fee)));
    if (!US) break;
  }
  const fee0 = FEES[FEES.length - 1];

  console.log(`\n[2] 고르는 순서와 꼬리 손실 대책 — 자리 5개${US ? ` · 수수료 편도 ${+(fee0 * 100).toFixed(3)}%` : ""}`);
  console.log(HEAD);
  const rand = seeded(42);
  const variants = [
    ["기본 (RSI 낮은 순)", base],
    ["무작위 순서", base.map((c) => ({ ...c, score: rand() }))],
    ["시장 필터 (200일선)", candidatesOf({ ...BASE, marketOk: market.ok })],
    ["기한 5일", candidatesOf({ ...BASE, maxHold: 5 })],
    ["손절 −10%", candidatesOf({ ...BASE, stopPct: 0.1 })],
    ["손절 −15%", candidatesOf({ ...BASE, stopPct: 0.15 })],
    ["다음 날 시가 매수", candidatesOf({ ...BASE, entry: "nextOpen" })],
    ["RSI<10 · 5일선 청산 (처음 출발값)", candidatesOf({ ...BASE, entryBelow: 10, exit: "sma" })],
  ];
  const results = new Map();
  for (const [label, cands] of variants) {
    const r = run(cands, 5, fee0);
    results.set(label, r);
    console.log(rowOf(label, r));
  }

  // 연도별 — 기본 vs 시장
  const r = results.get("기본 (RSI 낮은 순)");
  const yearRet = (eq, y) => {
    const prev = eq.filter((e) => e.day < `${y}`);
    const cur = eq.filter((e) => e.day.startsWith(y));
    if (cur.length === 0) return NaN;
    const start = prev.length ? prev[prev.length - 1].value : CAPITAL;
    return cur[cur.length - 1].value / start - 1;
  };
  const years = [...new Set(days.map((d) => d.slice(0, 4)))];
  console.log(`\n[3] 연도별 — 기본 · 자리 5개 vs ${mret.label} 보유`);
  console.log("  " + "".padEnd(8) + years.map((y) => y.padStart(9)).join(""));
  console.log("  " + "전략".padEnd(8) + years.map((y) => pct(yearRet(r.equity, y)).padStart(9)).join(""));
  console.log("  " + "시장".padEnd(8) + years.map((y) => pct(yearRet(mEquity, y)).padStart(9)).join(""));
  const worst = [...r.trades].sort((a, b) => a.netReturn - b.netReturn).slice(0, 5);
  console.log(`\n  가장 크게 잃은 거래 5건 — ${worst.map((t) => `${t.code} ${t.buyDay} ${pct(t.netReturn)}`).join(" · ")}`);

  console.log("\n읽는 법 — 연복리·최대낙폭이 시장 보유보다 나은지가 핵심입니다. 못산후보는 자리·현금이 없어 놓친 신호 수입니다.");
  console.log("앞 구간(~2022)과 뒤 구간(2023~) 연복리가 둘 다 괜찮아야 합니다. 데이터는 지금 상장·편입 종목만이라 실제보다 좋게 나올 수 있습니다.");
} finally {
  await closeDb();
}
