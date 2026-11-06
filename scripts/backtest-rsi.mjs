// 단기 역추세(RSI(2)) 매매를 일봉으로 백테스트합니다. 장기 상승 중인 종목이 며칠 급하게 빠지면 사서 반등에 팝니다.
// 실행: npm run backtest:rsi [-- 시작일 종료일]          국내
//       npm run backtest:rsi -- --us [시작일 종료일]     미국 S&P500
//
// 규칙(출발값): 종가 > 200일선 · RSI(2) < 10 → 그날 종가 매수 → 종가가 5일선 위로 올라온 날 종가 매도, 10거래일 기한.
// [0] 시장 기준선 [1] 진입 문턱 × 청산 방식 × 매수 시점 [2] 변형(시장 필터·손절·기한·선 길이)
// [3] 앞 구간(~2022)에서 가장 좋았던 조합을 무작위 진입(같은 종목·장기선 위인 아무 날)과 비교합니다.
// 이평선 눌림목과 성격이 정반대(짧게 들고 되돌림을 먹음)라 나란히 보면 어느 쪽이 맞는 시장인지 보입니다.
import { closeDb } from "../src/lib/db.ts";
import { RSI_DEFAULTS, randomRsiTrades, simulateRsiReversion } from "../src/modules/backtest/rsiReversion.ts";
import {
  LINE_HEAD, SPLIT, US_COMMISSION, US_MIN_TRADE_VALUE, avgHold, concurrency, line, loadByCode, marketDailyReturns,
  marketFilter, parseArgs, printMarket, runWithBaseline, withReturn,
} from "./research-common.mjs";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const REASON = { take: "반등 청산", stop: "손절", time: "기한", end: "데이터 끝" };
const { us: US, from, to } = parseArgs(process.argv.slice(2));

function run(byCode, params) {
  const out = [];
  for (const bars of byCode.values()) for (const t of simulateRsiReversion(bars, params)) if (t.reason !== "end") out.push(withReturn(US, t));
  return out;
}

try {
  const { days, byCode } = await loadByCode(US, from, to);
  if (days.length < 300) {
    console.error(US ? "미국 일봉이 부족합니다. npm run us:collect 로 연구 DB 를 채우세요." : "일봉 데이터가 부족합니다. npm run prices:collect 로 연구 DB 를 채우세요.");
    process.exit(1);
  }
  const market = await marketFilter(US, byCode, 200);
  const P = US ? { ...RSI_DEFAULTS, minAvgTradeValue: US_MIN_TRADE_VALUE } : RSI_DEFAULTS;

  console.log("=".repeat(100));
  console.log(`단기 역추세 RSI(2) — ${US ? "미국 S&P500" : "국내"} · 장기 상승 종목의 급한 눌림을 사서 반등에 판다`);
  console.log("=".repeat(100));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일) · 종목 ${byCode.size}개 · 앞/뒤 구간 경계 ${SPLIT}`);
  console.log(`신호  종가 > ${P.trendLen}일선 · RSI(${P.rsiLen}) < 문턱 · 20일 평균 거래대금 ≥ ${US ? `${P.minAvgTradeValue / 1e6}백만 달러` : `${P.minAvgTradeValue / 1e8}억`}`);
  console.log(`청산  sma = 종가가 ${P.exitLen}일선 위 / rsi = RSI 가 ${P.exitRsi} 초과인 날 종가 · ${P.maxHold}거래일 기한 · 기본은 손절 없음`);
  console.log(`비용  ${US ? `수수료 편도 ${US_COMMISSION * 100}% (환전·양도세 제외)` : "수수료 + 거래세"} · 시장 필터 ${market.label}`);
  console.log("일당bp = 거래당 평균 ÷ 평균 보유일. [0] 시장 하루 평균과 비교하세요.\n");

  console.log("[0] 시장을 그냥 들고 있었다면");
  printMarket(await marketDailyReturns(US, byCode));

  console.log("\n[1] 조합 비교 (시장 필터 없음)");
  console.log(LINE_HEAD);
  let best = null;
  for (const below of [5, 10, 15]) for (const exit of ["sma", "rsi"]) for (const entry of ["close", "nextOpen"]) {
    const params = { ...P, entryBelow: below, exit, entry };
    const ts = run(byCode, params);
    const label = `RSI<${below} · ${exit === "sma" ? "5일선 위" : "RSI>70"} · ${entry === "close" ? "종가 매수" : "다음날 시가"}`;
    console.log(line(label, ts));
    const early = stats(ts.filter((t) => t.buyDay < SPLIT)).avg;
    // 거래가 없어 평균이 NaN 인 조합은 고르지 않습니다.
    if (Number.isFinite(early) && (!best || early > best.early)) best = { label, params, early };
  }

  console.log("\n[2] 변형 — 출발값(RSI<10 · 5일선 위 · 종가 매수) 기준");
  console.log(LINE_HEAD);
  for (const [label, v] of [
    ["기본", {}],
    ["시장 필터", { marketOk: market.ok }],
    ["손절 −5%", { stopPct: 0.05 }],
    ["손절 −10%", { stopPct: 0.1 }],
    ["기한 5일", { maxHold: 5 }],
    ["기한 20일", { maxHold: 20 }],
    ["장기선 100일", { trendLen: 100 }],
    ["RSI(3) < 15", { rsiLen: 3, entryBelow: 15 }],
  ]) console.log(line(label, run(byCode, { ...P, ...v })));

  if (!best) {
    console.log("\n앞 구간에 거래가 나온 조합이 없어 [3] 을 건너뜁니다.");
    process.exit(0);
  }
  console.log(`\n[3] 앞 구간(~2022) 평균이 가장 좋았던 조합 — ${best.label} (앞 구간 ${pct(best.early)})`);
  console.log("    같은 종목에서 장기선 위인 아무 날에 사서 같은 규칙으로 팔았을 때(무작위 진입, 씨앗 3개)와 비교합니다");
  console.log(LINE_HEAD);
  for (const [label, extra] of [["", {}], [" + 시장 필터", { marketOk: market.ok }]]) {
    const params = { ...best.params, ...extra };
    const { sig, rnd } = runWithBaseline(US, byCode, (bars) => simulateRsiReversion(bars, params), (bars, n, rand) => randomRsiTrades(bars, n, params, rand));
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
    if (ts.length === 0) continue;
    console.log(`    ${REASON[r].padEnd(6)} ${String(ts.length).padStart(6)}건 (${pct(ts.length / sel.length).padStart(7)}) · 평균 ${pct(stats(ts).avg).padStart(8)} · 보유 ${avgHold(ts).toFixed(1)}일`);
  }
  const cc = concurrency(sel, days);
  console.log(`\n  동시 보유 종목 수 — 평균 ${cc.avg.toFixed(1)} · 최대 ${cc.max} (자리 제한 없이 신호를 전부 샀을 때)`);

  console.log("\n읽는 법 — 평균은 비용을 뺀 거래당 수익률, 평균−2SE 가 0 보다 커야 우연이 아니라는 최소 근거입니다.");
  console.log("기본 규칙에는 손절이 없습니다. 하락장에서 크게 물릴 수 있어 연도별·손절 변형을 꼭 같이 보세요.");
  if (US) console.log("미국은 지금 S&P500 구성 종목만 봐서(생존 편향) 절대 수익률은 부풀려집니다. 신호 vs 무작위 비교를 보세요.");
} finally {
  await closeDb();
}
