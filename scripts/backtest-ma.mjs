// 이평선 눌림목 매매(20·60일선 이탈 후 회복 매수)를 일봉으로 백테스트합니다.
// 실행: npm run backtest:ma [-- 시작일 종료일]          국내(연구 DB daily_prices)
//       npm run backtest:ma -- --us [시작일 종료일]     미국 S&P500(연구 DB us_daily_prices, npm run us:collect 로 채움)
//
// 손절폭(3·4·5%) × 손절 방식(and·or·pct) × 익절 기준(하루 +8%·+10%·이격도 15%)을 한꺼번에 비교하고,
// 시장 필터(국내: 60일선 위 종목 비율 50% 이상 / 미국: S&P500 지수가 60일선 위)와 신호 변형을 따로 봅니다.
// 숫자는 앞 구간(~2022)으로 고르고, 뒤 구간(2023~)에서도 버티는지 봐야 합니다. 뒤 구간을 보고 고르면 과최적화입니다.
//
// 종목마다 따로 시뮬레이션합니다(자금·자리 제한 없음). 동시에 몇 종목을 들고 있었는지는 따로 보여 줍니다.
// 국내는 수수료·거래세(cost.ts), 미국은 수수료 편도 0.25% 를 뺍니다(환전 비용·양도세는 빼지 않음). 슬리피지는 "10bp" 열로 봅니다.
import { closeDb, db } from "../src/lib/db.ts";
import { settle } from "../src/modules/backtest/cost.ts";
import { MA_DEFAULTS, simulateMaBounce } from "../src/modules/backtest/maBounce.ts";
import { loadBars } from "../src/modules/backtest/store.ts";
import { PRICE_SCALE } from "../src/modules/backtest/usPrices.ts";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const SPLIT = "2023-01-01";
const STOPS = [0.03, 0.04, 0.05];
const MODES = ["and", "or", "pct"];
const TAKES = [
  { kind: "day", pct: 0.08, label: "하루 +8%" },
  { kind: "day", pct: 0.1, label: "하루 +10%" },
  { kind: "gap", pct: 0.15, label: "이격 15%" },
];
const REASON = { take: "익절", stop: "손절", time: "기한", end: "데이터 끝" };
/** 미국 수수료 편도. 본인 계좌 실제 값을 모르는 출발값입니다(context-notes 2026-11-06) */
const US_COMMISSION = 0.0025;
const USD_KRW = 1355;
/** 미국 20일 평균 거래대금 하한(달러). 2,000만 달러 ≈ 271억원 */
const US_MIN_TRADE_VALUE = 20_000_000;

const args = process.argv.slice(2);
const US = args.includes("--us");
const [fromArg, toArg] = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));

/** 거래 → 비용 차감 수익률 */
function withReturn(t) {
  if (US) return { ...t, netReturn: (t.sellPrice * (1 - US_COMMISSION)) / (t.buyPrice * (1 + US_COMMISSION)) - 1 };
  const qty = Math.max(1, Math.floor(1_000_000 / t.buyPrice));
  return { ...t, netReturn: settle({ buyPrice: t.buyPrice, sellPrice: t.sellPrice, qty, market: t.market }).netReturn };
}

function run(byCode, params) {
  const out = [];
  for (const bars of byCode.values()) for (const t of simulateMaBounce(bars, params)) out.push(withReturn(t));
  // 데이터 끝까지 들고 있던 거래는 결과가 확정되지 않아 뺍니다.
  return out.filter((t) => t.reason !== "end");
}

const avgHold = (ts) => (ts.length ? ts.reduce((a, t) => a + t.holdDays, 0) / ts.length : NaN);

/** 날짜별 동시 보유 종목 수의 평균·최대. 실전에서 자리가 몇 개 필요한지 가늠합니다. */
function concurrency(trades, days) {
  const idx = new Map(days.map((d, i) => [d, i]));
  const diff = Array.from({ length: days.length + 1 }, () => 0);
  for (const t of trades) {
    const a = idx.get(t.buyDay), b = idx.get(t.sellDay);
    if (a === undefined || b === undefined) continue;
    diff[a]++;
    diff[b + 1]--;
  }
  let cur = 0, max = 0, sum = 0;
  for (let i = 0; i < days.length; i++) { cur += diff[i]; max = Math.max(max, cur); sum += cur; }
  return { avg: sum / days.length, max };
}

/** 미국 일봉을 국내와 같은 Bar 모양으로. 가격은 달러(소수), 거래대금은 달러 */
async function loadUsBars(fromDay, toDay) {
  const rows = await db()`
    select symbol, to_char(trade_day,'YYYY-MM-DD') as d, open, high, low, close, volume, trade_value
    from us_daily_prices where trade_day between ${fromDay} and ${toDay} order by symbol, trade_day`;
  const byCode = new Map();
  const daySet = new Set();
  for (const r of rows) {
    const b = { code: r.symbol, market: "US", tradeDay: r.d, open: Number(r.open) / PRICE_SCALE, high: Number(r.high) / PRICE_SCALE,
      low: Number(r.low) / PRICE_SCALE, close: Number(r.close) / PRICE_SCALE, volume: Number(r.volume), tradeValue: Number(r.trade_value) };
    daySet.add(r.d);
    const list = byCode.get(r.symbol);
    if (list) list.push(b);
    else byCode.set(r.symbol, [b]);
  }
  return { days: [...daySet].sort(), byCode };
}

/** 시장 폭: 날짜별로 60일선 위에 있는 종목 비율 */
function breadthByDay(byCode, n = 60) {
  const up = new Map(), all = new Map();
  for (const bars of byCode.values()) {
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      if (i < n - 1) continue;
      const d = bars[i].tradeDay;
      all.set(d, (all.get(d) ?? 0) + 1);
      if (bars[i].close > sum / n) up.set(d, (up.get(d) ?? 0) + 1);
    }
  }
  return new Map([...all].map(([d, c]) => [d, (up.get(d) ?? 0) / c]));
}

/** 지수 종가가 60일선 위인 날 */
async function indexAboveMa(code, n = 60) {
  const rows = await db()`select to_char(trade_day,'YYYY-MM-DD') as d, close from us_index_daily where index_code = ${code} order by trade_day`;
  const ok = new Set();
  let sum = 0;
  rows.forEach((r, i) => {
    sum += Number(r.close);
    if (i >= n) sum -= Number(rows[i - n].close);
    if (i >= n - 1 && Number(r.close) > sum / n) ok.add(r.d);
  });
  return { ok, days: rows.length };
}

/** 한 줄 요약: 거래·승률·평균·평균−2SE·보유일·앞/뒤 구간 평균 */
function line(label, ts) {
  const all = stats(ts), early = stats(ts.filter((t) => t.buyDay < SPLIT)), late = stats(ts.filter((t) => t.buyDay >= SPLIT));
  return "  " + label.padEnd(24) + String(all.n).padStart(7) + pct(all.win).padStart(9) + pct(all.avg).padStart(9) +
    pct(all.avg - 2 * all.se).padStart(10) + avgHold(ts).toFixed(1).padStart(7) + pct(early.avg).padStart(12) + pct(late.avg).padStart(12);
}
const LINE_HEAD = "  " + "".padEnd(24) + "거래".padStart(7) + "승률".padStart(9) + "평균".padStart(9) + "평균−2SE".padStart(10) +
  "보유일".padStart(7) + "~2022 평균".padStart(12) + "2023~ 평균".padStart(12);

try {
  let days, byCode;
  if (US) {
    ({ days, byCode } = await loadUsBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31"));
  } else {
    const loaded = await loadBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31");
    days = loaded.days;
    byCode = new Map();
    for (const d of days) for (const b of loaded.barsByDay.get(d)) {
      const list = byCode.get(b.code);
      if (list) list.push(b);
      else byCode.set(b.code, [b]);
    }
  }
  if (days.length < 200) {
    console.error(US ? "미국 일봉이 부족합니다. npm run us:collect 로 연구 DB 를 채우세요." : "일봉 데이터가 부족합니다. npm run prices:collect 로 연구 DB 를 채우세요.");
    process.exit(1);
  }

  // 시장 필터
  const breadth = breadthByDay(byCode);
  const breadthOk = (d) => (breadth.get(d) ?? 0) >= 0.5;
  let marketOk = breadthOk;
  let marketLabel = "60일선 위 종목 비율 50% 이상";
  if (US) {
    const spx = await indexAboveMa("SPX");
    if (spx.days >= 60) {
      marketOk = (d) => spx.ok.has(d);
      marketLabel = "S&P500 지수가 60일선 위";
    } else {
      console.log("SPX 지수 일봉이 없어 시장 폭(60일선 위 종목 비율)으로 대신합니다.");
    }
  }
  const okDays = days.filter((d) => marketOk(d)).length;

  const P = US ? { ...MA_DEFAULTS, minAvgTradeValue: US_MIN_TRADE_VALUE } : MA_DEFAULTS;
  const tvLabel = US ? `${P.minAvgTradeValue / 1e6}백만 달러(약 ${Math.round((P.minAvgTradeValue * USD_KRW) / 1e8)}억원)` : `${P.minAvgTradeValue / 1e8}억`;
  console.log("=".repeat(96));
  console.log(`이평선 눌림목 — ${US ? "미국 S&P500" : "국내"} · 20·60일선 아래로 빠졌다가 회복한 다음 날 시가 매수`);
  console.log("=".repeat(96));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일) · 종목 ${byCode.size}개 · 앞/뒤 구간 경계 ${SPLIT}`);
  console.log(`신호  ${P.long}일선이 ${P.trendLookback}일 전보다 높음 · 직전 ${P.dipLookback}일 안에 ${P.short}일선 아래 마감한 날 있음`);
  console.log(`      어제는 두 선 중 하나라도 아래, 오늘 종가가 두 선 모두 위 · 거래량 ≥ 직전 ${P.short}일 평균 · ${P.short}일 평균 거래대금 ≥ ${tvLabel}`);
  console.log(`청산  익절(그날 종가) → 손절(다음 날 시가) → ${P.maxHold}거래일 기한(그날 종가). 판정은 전부 종가`);
  console.log(`      손절 and = ${P.short}일선 아래 마감이면서 −N% 이하 / or = 둘 중 하나 / pct = 선과 상관없이 −N% 이하`);
  console.log(`비용  ${US ? `수수료 편도 ${US_COMMISSION * 100}% (환전·양도세 제외)` : "수수료 + 거래세"}`);
  console.log(`시장 필터  ${marketLabel} — 전체 ${days.length}일 중 ${okDays}일(${pct(okDays / days.length)}) 해당\n`);

  // 1) 조합 비교
  console.log("[1] 조합 비교 (시장 필터 없음) — 앞 구간 평균으로 고르고, 뒤 구간에서도 플러스인지 보세요");
  console.log(LINE_HEAD);
  for (const tk of TAKES) for (const sp of STOPS) for (const mode of MODES) {
    const ts = run(byCode, { ...P, stopPct: sp, stopMode: mode, take: { kind: tk.kind, pct: tk.pct } });
    console.log(line(`${tk.label} · −${(sp * 100).toFixed(0)}% · ${mode}`, ts));
  }

  // 2) 시장 필터와 신호 변형 — 손절은 선과 상관없는 −4%(pct), 익절 하루 +8%
  const base = { ...P, stopMode: "pct" };
  console.log(`\n[2] 시장 필터와 신호 변형 — 익절 하루 +${P.take.pct * 100}% · 손절 −${P.stopPct * 100}% pct 고정`);
  console.log(LINE_HEAD);
  for (const [label, v] of [
    ["기본", {}],
    ["시장 필터", { marketOk }],
    ["60일선까지 이탈", { dipLine: "long" }],
    ["60일선 이탈 + 시장 필터", { dipLine: "long", marketOk }],
    ["거래량 1.5배 + 시장 필터", { volMult: 1.5, marketOk }],
    ["기한 60일 + 시장 필터", { maxHold: 60, marketOk }],
    ["손절 and(원래 규칙)", { stopMode: "and" }],
    ["손절 and + 시장 필터", { stopMode: "and", marketOk }],
  ]) console.log(line(label, run(byCode, { ...base, ...v })));

  // 3) 시장 필터 켠 기본 조합 상세
  const best = run(byCode, { ...base, marketOk });
  console.log(`\n[3] 시장 필터 + 손절 −${P.stopPct * 100}% pct 상세`);
  console.log(HEADER);
  console.log(row("전체", stats(best)));
  console.log(row(`~${Number(SPLIT.slice(0, 4)) - 1}`, stats(best.filter((t) => t.buyDay < SPLIT))));
  console.log(row(`${SPLIT.slice(0, 4)}~`, stats(best.filter((t) => t.buyDay >= SPLIT))));
  for (const y of [...new Set(best.map((t) => t.buyDay.slice(0, 4)))].sort()) {
    console.log(row(`  ${y}`, stats(best.filter((t) => t.buyDay.startsWith(y)))));
  }
  console.log("\n  청산 이유별");
  for (const r of ["take", "stop", "time"]) {
    const ts = best.filter((t) => t.reason === r);
    console.log(`    ${REASON[r].padEnd(4)} ${String(ts.length).padStart(6)}건 (${pct(ts.length / best.length).padStart(7)}) · 평균 ${pct(stats(ts).avg).padStart(8)} · 보유 ${avgHold(ts).toFixed(1)}일`);
  }
  const cc = concurrency(best, days);
  console.log(`\n  동시 보유 종목 수 — 평균 ${cc.avg.toFixed(1)} · 최대 ${cc.max} (자리 제한 없이 신호를 전부 샀을 때)`);

  console.log("\n읽는 법 — 평균은 비용을 뺀 거래당 수익률입니다. 평균−2SE 가 0 보다 커야 우연이 아니라는 최소 근거입니다.");
  console.log("손절은 종가로 판정하고 다음 날 시가에 팝니다. 장중에 더 빠진 경우나 갭 하락은 그대로 손실에 들어갑니다.");
  if (US) console.log("미국은 지금 S&P500 구성 종목만 봐서(생존 편향) 결과가 실제보다 좋게 나올 수 있습니다.");
} finally {
  await closeDb();
}
