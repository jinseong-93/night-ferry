// 이평선 눌림목 매매(20·60일선 이탈 후 회복 매수)를 일봉으로 백테스트합니다.
// 실행: npm run backtest:ma [-- 시작일 종료일]          국내(연구 DB daily_prices)
//       npm run backtest:ma -- --us [시작일 종료일]     미국 S&P500(연구 DB us_daily_prices, npm run us:collect 로 채움)
//
// [0] 시장을 그냥 들고 있었을 때(기준선) [1] 손절폭 × 손절 방식 × 익절 조합 [2] 시장 필터·신호 변형
// [3] 앞 구간(~2022)에서 가장 좋았던 조합을 골라, 무작위 진입 기준선과 비교하고 연도별로 봅니다.
// 무작위 진입 = 같은 종목에서 아무 날이나 사서 같은 규칙으로 판 것. 이것보다 확실히 높아야 신호에 의미가 있습니다.
// 뒤 구간(2023~)을 보고 고르면 과최적화입니다. 고르는 건 코드가 앞 구간 평균으로 합니다.
//
// 종목마다 따로 시뮬레이션합니다(자금·자리 제한 없음). 비용은 research-common.mjs(국내 수수료·거래세, 미국 수수료 편도 0.25%).
import { closeDb } from "../src/lib/db.ts";
import { MA_DEFAULTS, randomMaTrades, simulateMaBounce } from "../src/modules/backtest/maBounce.ts";
import {
  LINE_HEAD, SPLIT, US_COMMISSION, US_MIN_TRADE_VALUE, USD_KRW, avgHold, concurrency, line, loadByCode, marketDailyReturns,
  marketFilter, parseArgs, printMarket, runWithBaseline, withReturn,
} from "./research-common.mjs";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const STOPS = [0.03, 0.04, 0.05];
const MODES = ["and", "or", "pct"];
const TAKES = [
  { kind: "day", pct: 0.08, label: "하루 +8%" },
  { kind: "day", pct: 0.1, label: "하루 +10%" },
  { kind: "gap", pct: 0.15, label: "이격 15%" },
];
const REASON = { take: "익절", stop: "손절", time: "기한", end: "데이터 끝" };

const { us: US, from, to } = parseArgs(process.argv.slice(2));

function run(byCode, params) {
  const out = [];
  for (const bars of byCode.values()) for (const t of simulateMaBounce(bars, params)) if (t.reason !== "end") out.push(withReturn(US, t));
  return out;
}

try {
  const { days, byCode } = await loadByCode(US, from, to);
  if (days.length < 200) {
    console.error(US ? "미국 일봉이 부족합니다. npm run us:collect 로 연구 DB 를 채우세요." : "일봉 데이터가 부족합니다. npm run prices:collect 로 연구 DB 를 채우세요.");
    process.exit(1);
  }
  const market = await marketFilter(US, byCode, 60);
  const okDays = days.filter((d) => market.ok(d)).length;

  const P = US ? { ...MA_DEFAULTS, minAvgTradeValue: US_MIN_TRADE_VALUE } : MA_DEFAULTS;
  const tvLabel = US ? `${P.minAvgTradeValue / 1e6}백만 달러(약 ${Math.round((P.minAvgTradeValue * USD_KRW) / 1e8)}억원)` : `${P.minAvgTradeValue / 1e8}억`;
  console.log("=".repeat(100));
  console.log(`이평선 눌림목 — ${US ? "미국 S&P500" : "국내"} · 20·60일선 아래로 빠졌다가 회복한 다음 날 시가 매수`);
  console.log("=".repeat(100));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일) · 종목 ${byCode.size}개 · 앞/뒤 구간 경계 ${SPLIT}`);
  console.log(`신호  ${P.long}일선이 ${P.trendLookback}일 전보다 높음 · 직전 ${P.dipLookback}일 안에 ${P.short}일선 아래 마감한 날 있음`);
  console.log(`      어제는 두 선 중 하나라도 아래, 오늘 종가가 두 선 모두 위 · 거래량 ≥ 직전 ${P.short}일 평균 · ${P.short}일 평균 거래대금 ≥ ${tvLabel}`);
  console.log(`청산  익절(그날 종가) → 손절(다음 날 시가) → ${P.maxHold}거래일 기한(그날 종가). 판정은 전부 종가`);
  console.log(`      손절 and = ${P.short}일선 아래 마감이면서 −N% 이하 / or = 둘 중 하나 / pct = 선과 상관없이 −N% 이하`);
  console.log(`비용  ${US ? `수수료 편도 ${US_COMMISSION * 100}% (환전·양도세 제외)` : "수수료 + 거래세"}`);
  console.log(`시장 필터  ${market.label} — 전체 ${days.length}일 중 ${okDays}일(${pct(okDays / days.length)}) 해당`);
  console.log("일당bp = 거래당 평균 ÷ 평균 보유일. 아래 [0] 시장 하루 평균과 비교하세요(돈이 묶인 하루당 얼마 벌었나).\n");

  console.log("[0] 시장을 그냥 들고 있었다면");
  printMarket(await marketDailyReturns(US, byCode));

  // 1) 조합 비교
  console.log("\n[1] 조합 비교 (시장 필터 없음)");
  console.log(LINE_HEAD);
  let best = null;
  for (const tk of TAKES) for (const sp of STOPS) for (const mode of MODES) {
    const params = { ...P, stopPct: sp, stopMode: mode, take: { kind: tk.kind, pct: tk.pct } };
    const ts = run(byCode, params);
    const label = `${tk.label} · −${(sp * 100).toFixed(0)}% · ${mode}`;
    console.log(line(label, ts));
    const early = stats(ts.filter((t) => t.buyDay < SPLIT)).avg;
    // 거래가 없어 평균이 NaN 인 조합은 고르지 않습니다.
    if (Number.isFinite(early) && (!best || early > best.early)) best = { label, params, early };
  }

  // 2) 시장 필터와 신호 변형
  const base = { ...P, stopMode: "pct" };
  console.log(`\n[2] 시장 필터와 신호 변형 — 익절 하루 +${P.take.pct * 100}% · 손절 −${P.stopPct * 100}% pct 고정`);
  console.log(LINE_HEAD);
  for (const [label, v] of [
    ["기본", {}],
    ["시장 필터", { marketOk: market.ok }],
    ["60일선까지 이탈", { dipLine: "long" }],
    ["60일선 이탈 + 시장 필터", { dipLine: "long", marketOk: market.ok }],
    ["기한 60일", { maxHold: 60 }],
    ["기한 60일 + 시장 필터", { maxHold: 60, marketOk: market.ok }],
    ["손절 and(원래 규칙)", { stopMode: "and" }],
  ]) console.log(line(label, run(byCode, { ...base, ...v })));

  // 3) 앞 구간에서 고른 조합 vs 무작위 진입
  if (!best) {
    console.log("\n앞 구간에 거래가 나온 조합이 없어 [3] 을 건너뜁니다.");
    process.exit(0);
  }
  console.log(`\n[3] 앞 구간(~2022) 평균이 가장 좋았던 조합 — ${best.label} (앞 구간 ${pct(best.early)})`);
  console.log("    신호 대신 같은 종목·같은 시장 필터·같은 청산으로 아무 날에나 샀을 때(무작위 진입, 씨앗 3개)와 비교합니다");
  console.log(LINE_HEAD);
  for (const [label, extra] of [["", {}], [" + 시장 필터", { marketOk: market.ok }]]) {
    const params = { ...best.params, ...extra };
    const { sig, rnd } = runWithBaseline(US, byCode, (bars) => simulateMaBounce(bars, params), (bars, n, rand) => randomMaTrades(bars, n, params, rand));
    console.log(line(`신호${label}`, sig));
    console.log(line(`무작위 진입${label}`, rnd));
    const s = stats(sig), r = stats(rnd);
    const diff = s.avg - r.avg, se = Math.sqrt(s.se ** 2 + r.se ** 2);
    const verdict = diff - 2 * se > 0 ? "신호가 확실히 낫다" : diff + 2 * se < 0 ? "신호가 오히려 못하다" : "우연과 구별 안 됨";
    console.log(`  → 신호 − 무작위 = ${pct(diff)} (±2SE ${pct(2 * se)}) · ${verdict}\n`);
  }

  const sel = run(byCode, best.params);
  console.log(`  ${best.label} 연도별`);
  console.log(HEADER);
  for (const y of [...new Set(sel.map((t) => t.buyDay.slice(0, 4)))].sort()) {
    console.log(row(`  ${y}`, stats(sel.filter((t) => t.buyDay.startsWith(y)))));
  }
  console.log("\n  청산 이유별");
  for (const r of ["take", "stop", "time"]) {
    const ts = sel.filter((t) => t.reason === r);
    console.log(`    ${REASON[r].padEnd(4)} ${String(ts.length).padStart(6)}건 (${pct(ts.length / sel.length).padStart(7)}) · 평균 ${pct(stats(ts).avg).padStart(8)} · 보유 ${avgHold(ts).toFixed(1)}일`);
  }
  const cc = concurrency(sel, days);
  console.log(`\n  동시 보유 종목 수 — 평균 ${cc.avg.toFixed(1)} · 최대 ${cc.max} (자리 제한 없이 신호를 전부 샀을 때)`);

  console.log("\n읽는 법 — 평균은 비용을 뺀 거래당 수익률입니다. 평균−2SE 가 0 보다 커야 우연이 아니라는 최소 근거입니다.");
  console.log("[3] 에서 신호가 무작위 진입보다 확실히 높지 않으면, 수익은 신호가 아니라 그 시기·그 종목을 들고 있었던 덕입니다.");
  if (US) console.log("미국은 지금 S&P500 구성 종목만 봐서(생존 편향) 절대 수익률은 부풀려집니다. 신호 vs 무작위 같은 상대 비교를 보세요.");
} finally {
  await closeDb();
}
