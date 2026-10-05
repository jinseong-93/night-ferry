// 백테스트를 돌려 결과를 출력합니다. 실행: npm run backtest [-- 시작일 종료일]
//
// 핵심 질문: 종가에 사서 다음 날 시가에 팔면, 왕복 비용을 빼고도 플러스인가?
import { closeDb } from "../src/lib/db.ts";
import { DEFAULT_COST, breakEvenReturn, roundTripCostRate } from "../src/modules/backtest/cost.ts";
import { runBacktest, screenerSelector, topByTradeValue } from "../src/modules/backtest/engine.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { loadViMap } from "../src/modules/screener/vi.ts";
import { OBV_HIGH, OBV_UP, obvSignals } from "../src/modules/backtest/obv.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";
import { RULE_NAMES } from "../src/modules/screener/rules.ts";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL 환경변수가 설정되지 않았습니다.");
  process.exit(1);
}

const pct = (v) => `${(v * 100).toFixed(2)}%`;
const won = (v) => `${Math.round(v).toLocaleString()}원`;

try {
  // 범위를 주면 그 구간만 봅니다. 과거 이력 규칙도 그 시작일부터 새로 쌓입니다.
  // 새 검증 구간(2020-01 ~ 2024-09)을 따로 볼 때 씁니다.
  const [fromArg, toArg] = process.argv.slice(2);
  const { days, barsByDay } = await loadBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31");
  if (days.length < 2) {
    console.error("일봉 데이터가 부족합니다. npm run prices:collect 를 먼저 실행하세요.");
    process.exit(1);
  }

  const codes = new Set();
  for (const bars of barsByDay.values()) for (const b of bars) codes.add(b.code);

  console.log("=".repeat(72));
  console.log("밤배 백테스트 — 종가 매수 → 다음 거래일 시가 매도");
  console.log("=".repeat(72));
  console.log(`기간   ${days[0]} ~ ${days[days.length - 1]}  (${days.length} 거래일)`);
  console.log(`종목   ${codes.size.toLocaleString()}개`);
  console.log(`비용   왕복 ${pct(roundTripCostRate("KOSPI"))}  (수수료 ${pct(DEFAULT_COST.commissionRate)} ×2 + 거래세 0.20%)`);
  console.log(`       손익분기 상승률 ${pct(breakEvenReturn("KOSPI"))} — 이만큼 올라야 본전`);

  const CAPITAL = 1_000_000;
  const variants = [
    { label: "상위 3종목", n: 3 },
    { label: "상위 5종목", n: 5 },
    { label: "상위 10종목", n: 10 },
    { label: "상위 20종목", n: 20 },
    { label: "상위 3종목 (10만원 이하)", n: 3, maxPrice: 100_000 },
    { label: "상위 5종목 (10만원 이하)", n: 5, maxPrice: 100_000 },
  ];

  console.log("\n" + "-".repeat(72));
  console.log("전략".padEnd(26) + "누적".padStart(9) + "거래".padStart(7) + "승률".padStart(8) + "평균순익".padStart(10) + "MDD".padStart(8));
  console.log("-".repeat(72));

  const results = [];
  for (const v of variants) {
    const r = runBacktest({
      days,
      barsByDay,
      select: topByTradeValue(v.n, { maxPrice: v.maxPrice }),
      initialCapital: CAPITAL,
      positionSlots: v.n,
    });
    results.push({ v, r });
    console.log(
      v.label.padEnd(26) +
        pct(r.totalReturn).padStart(9) +
        String(r.tradeCount).padStart(7) +
        pct(r.winRate).padStart(8) +
        pct(r.avgNetReturn).padStart(10) +
        pct(r.maxDrawdown).padStart(8),
    );
  }
  console.log("-".repeat(72));

  // ── D1 스크리닝 전략 ──────────────────────────────────────────────
  const metaByCode = await loadStockMeta();
  const disclosures = await loadDisclosureTitles(days[0], days[days.length - 1]);
  // npm run vi:collect 로 모은 VI. 실전 전략은 VI 를 쓰지 않으므로(2026-10-04 검증, 중립)
  // 위 결과에는 넣지 않고, 아래에 "켰다면" 비교 한 줄로만 찍습니다.
  const vi = await loadViMap(days[0], days[days.length - 1]);
  let viChecked = 0, viHit = 0;
  for (const m of vi.values()) for (const hit of m.values()) { viChecked++; if (hit) viHit++; }
  console.log("\nD1 확정 조건 (docs/DECISIONS.md D1, out-of-sample 검증 통과)");
  console.log("  " + [
    `거래대금 ${Math.round(DEFAULT_PARAMS.minTradeValue / 1e8)}억↑`,
    `시총 ${DEFAULT_PARAMS.minMarketCap}억↑`,
    `상승률 ${pct(DEFAULT_PARAMS.minChangeRate)}~${pct(DEFAULT_PARAMS.maxChangeRate)}`,
    `거래량 ${DEFAULT_PARAMS.minVolumeRatio * 100}%↑`,
  ].join(" · "));
  console.log("  " + [
    `과거이력 ${DEFAULT_PARAMS.minPastCount}회↑ 평균 ${pct(DEFAULT_PARAMS.minPastAvg)}↑`,
    `양봉 ${pct(DEFAULT_PARAMS.maxBodyRate)} 이내`,
    `종가위치 ${pct(DEFAULT_PARAMS.maxClosePosition)} 미만`,
    `변동폭 ${pct(DEFAULT_PARAMS.maxVolatility)} 미만`,
    "악재공시 없음",
  ].join(" · "));
  console.log(viChecked === 0
    ? "  ※ VI 규칙은 쓰지 않습니다. 비교하려면 npm run vi:collect 로 모으세요.\n"
    : "  ※ VI 규칙은 쓰지 않습니다(검증 결과 중립). 켰을 때 결과는 아래 비교 줄에 있습니다.\n");

  let totalCand = 0, totalPassed = 0, dayCount = 0;
  const screened = runBacktest({
    days, barsByDay,
    select: screenerSelector({
      params: DEFAULT_PARAMS,
      metaByCode, barsByDay, days, disclosures,
      maxPicks: 2,
      onDay: (_d, total, passed) => { totalCand += total; totalPassed += passed; dayCount++; },
    }),
    initialCapital: CAPITAL,
    positionSlots: 2,
  });
  results.push({ v: { label: "D1 확정조건 2종목" }, r: screened });

  console.log("-".repeat(72));
  console.log(
    "D1 확정조건 2종목".padEnd(26) +
      pct(screened.totalReturn).padStart(9) +
      String(screened.tradeCount).padStart(7) +
      pct(screened.winRate).padStart(8) +
      pct(screened.avgNetReturn).padStart(10) +
      pct(screened.maxDrawdown).padStart(8),
  );
  console.log("-".repeat(72));
  if (dayCount > 0) {
    console.log(`  하루 평균: 후보 ${Math.round(totalCand / dayCount)}개 → 통과 ${(totalPassed / dayCount).toFixed(1)}개`);
  }
  // 연도별. 기간이 길어지면 전체 평균이 한 해(예: 2022 하락장)에 끌려갈 수 있어 따로 봅니다.
  // 10bp 칸은 매도 슬리피지 0.10% 를 거래마다 뺀 근사치입니다(복리 효과 없음).
  console.log("\n  연도별 — D1 확정조건 2종목");
  console.log("  연도".padEnd(8) + "거래".padStart(6) + "승률".padStart(9) + "평균순익".padStart(10) + "10bp".padStart(9) + "중앙값".padStart(9));
  const byYear = new Map();
  for (const t of screened.trades) {
    const y = t.buyDay.slice(0, 4);
    const list = byYear.get(y);
    if (list) list.push(t.netReturn);
    else byYear.set(y, [t.netReturn]);
  }
  for (const [y, rs] of [...byYear].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...rs].sort((a, b) => a - b);
    const avg = rs.reduce((a, r) => a + r, 0) / rs.length;
    console.log(
      `  ${y}`.padEnd(8) +
        String(rs.length).padStart(6) +
        pct(rs.filter((r) => r > 0).length / rs.length).padStart(9) +
        pct(avg).padStart(10) +
        pct(avg - 0.001).padStart(9) +
        pct(sorted[Math.floor(sorted.length / 2)]).padStart(9),
    );
  }

  if (viChecked > 0) {
    const withVi = runBacktest({
      days, barsByDay,
      select: screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, vi, maxPicks: 2 }),
      initialCapital: CAPITAL,
      positionSlots: 2,
    });
    console.log(
      `  비교: VI 규칙을 켜면 ${pct(withVi.totalReturn)} · ${withVi.tradeCount}건 · 승률 ${pct(withVi.winRate)} · 평균순익 ${pct(withVi.avgNetReturn)}` +
        ` (조회 ${viChecked.toLocaleString()}건 중 정규장 VI ${viHit.toLocaleString()}건)`,
    );
  }

  // ── OBV 비교 (연구용, D1 에 없음) ──────────────────────────────────
  // D1 통과 종목 중 OBV 조건을 만족하는 것만 남겨 거래대금 순 2종목을 고릅니다.
  // 변형은 결과를 보기 전에 두 개로 정했습니다(context-notes 2026-10-05).
  // 두 구간 모두에서 나아져야 의미가 있다고 봅니다. 한쪽만 좋으면 그 구간에 맞은 것입니다.
  {
    const SPLIT = "2024-09-24"; // D1 을 정하기 전/후
    const dayIndex = new Map(days.map((d, i) => [d, i]));
    const series = new Map();
    for (const [i, d] of days.entries()) {
      for (const b of barsByDay.get(d) ?? []) {
        let x = series.get(b.code);
        if (!x) { x = { idx: [], pts: [] }; series.set(b.code, x); }
        x.idx.push(i);
        x.pts.push({ close: b.close, volume: b.volume });
      }
    }
    const obvBits = new Map();
    for (const [code, x] of series) {
      const sig = obvSignals(x.pts, 20);
      const arr = new Uint8Array(days.length);
      x.idx.forEach((di, k) => { arr[di] = sig[k]; });
      obvBits.set(code, arr);
    }
    series.clear();

    const avgOf = (ts) => (ts.length ? pct(ts.reduce((a, t) => a + t.netReturn, 0) / ts.length) : "-");
    const line = (label, r) => {
      const before = r.trades.filter((t) => t.buyDay < SPLIT);
      const after = r.trades.filter((t) => t.buyDay >= SPLIT);
      console.log(
        `  ${label.padEnd(18)}${String(r.tradeCount).padStart(6)}건  승률 ${pct(r.winRate).padStart(7)}  평균 ${pct(r.avgNetReturn).padStart(6)}` +
          `  | ~2024-09 ${String(before.length).padStart(4)}건 ${avgOf(before).padStart(6)}  · 2024-09~ ${String(after.length).padStart(4)}건 ${avgOf(after).padStart(6)}`,
      );
    };

    console.log("\nOBV 비교 — D1 확정조건 2종목에 OBV 조건을 얹었을 때 (0bp)");
    line("D1 그대로", screened);
    for (const [label, bit] of [["+ OBV 20일 상승", OBV_UP], ["+ OBV 20일 신고가", OBV_HIGH]]) {
      const all = screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, maxPicks: Number.POSITIVE_INFINITY });
      const r = runBacktest({
        days, barsByDay,
        // OBV 를 계산할 과거(20거래일)가 없는 종목은 조건 불충족으로 봅니다.
        select: (bars, day) => {
          const di = dayIndex.get(day);
          return all(bars, day).filter((pk) => ((obvBits.get(pk.code)?.[di] ?? 0) & bit) !== 0).slice(0, 2);
        },
        initialCapital: CAPITAL,
        positionSlots: 2,
      });
      line(label, r);
    }
  }

  // ── 슬리피지 민감도 ───────────────────────────────────────────────
  // 09:05~09:10 은 하루 중 변동성이 가장 큰 구간입니다. 시가에 그대로
  // 팔리지 않으므로, 마진이 얇으면 이 한 줄이 결론을 뒤집습니다.
  console.log("\n슬리피지 민감도 — D1 확정조건 2종목");
  console.log("  매도슬리피지".padEnd(16) + "누적".padStart(10) + "평균순익".padStart(11) + "판정".padStart(10));
  for (const bps of [0, 10, 20, 30, 50]) {
    const rr = runBacktest({
      days, barsByDay,
      select: screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, maxPicks: 2 }),
      initialCapital: CAPITAL,
      positionSlots: 2,
      sellSlippageBps: bps,
    });
    const verdict = rr.avgNetReturn > 0 ? "플러스" : "마이너스";
    console.log(
      `  ${String(bps).padStart(3)}bp (${(bps / 100).toFixed(2)}%)`.padEnd(16) +
        pct(rr.totalReturn).padStart(10) +
        pct(rr.avgNetReturn).padStart(11) +
        verdict.padStart(10),
    );
  }
  console.log("  ※ 시간외 종가 미체결 위험은 여전히 모델에 없습니다.");

  // ── 규칙별 기여도 ─────────────────────────────────────────────────
  // 규칙을 하나씩 꺼 보고 성과가 어떻게 변하는지 봅니다.
  // 껐을 때 나아지면 그 규칙은 값어치를 못 하고 있다는 뜻입니다.
  const runWith = (disabled) =>
    runBacktest({
      days, barsByDay,
      select: screenerSelector({ params: DEFAULT_PARAMS, metaByCode, barsByDay, days, disclosures, maxPicks: 2, disabled }),
      initialCapital: CAPITAL,
      positionSlots: 2,
      sellSlippageBps: 10,
    });

  const baseline = runWith([]);
  console.log("\n규칙별 기여도 (슬리피지 10bp 기준)");
  console.log("  전체 적용".padEnd(20) + pct(baseline.avgNetReturn).padStart(10) + String(baseline.tradeCount).padStart(7) + "건");
  console.log("  " + "-".repeat(50));
  console.log("  끈 규칙".padEnd(20) + "평균순익".padStart(10) + "거래".padStart(7) + "  판정");

  const ablation = [];
  for (const name of RULE_NAMES) {
    const r = runWith([name]);
    if (r.tradeCount === 0) continue;
    const delta = baseline.avgNetReturn - r.avgNetReturn;
    ablation.push({ name, delta, r });
  }
  // 기여도가 큰 순서로 (끄면 많이 나빠지는 규칙이 위)
  ablation.sort((a, b) => b.delta - a.delta);
  for (const a of ablation) {
    const verdict = a.delta > 0.0005 ? "기여함" : a.delta < -0.0005 ? "해로움" : "중립";
    console.log(
      `  ${a.name}`.padEnd(20) +
        pct(a.r.avgNetReturn).padStart(10) +
        String(a.r.tradeCount).padStart(7) +
        `  ${verdict}`,
    );
  }
  console.log("  ※ '해로움' 은 그 조건을 빼면 성과가 나아진다는 뜻입니다. D1 기준값 재검토 대상.");

  // 대표 전략 상세
  const best = results[0];
  const r = best.r;
  console.log(`\n[${best.v.label}] 상세`);
  console.log(`  시작 자본      ${won(r.initialCapital)}`);
  console.log(`  최종 자본      ${won(r.finalCapital)}   (${pct(r.totalReturn)})`);
  console.log(`  매매한 날      ${r.tradingDays}일 / ${days.length - 1}일`);
  console.log(`  체결 거래      ${r.tradeCount}건`);
  console.log(`  비용 총액      ${won(r.totalCost)}`);
  console.log(`  평균 총수익률   ${pct(r.avgGrossReturn)}  ← 비용 빼기 전`);
  console.log(`  평균 순수익률   ${pct(r.avgNetReturn)}  ← 비용 뺀 뒤`);
  console.log(`  비용이 먹은 몫  ${pct(r.avgGrossReturn - r.avgNetReturn)} / 거래`);

  console.log("\n" + "=".repeat(72));
  const gross = r.avgGrossReturn;
  const net = r.avgNetReturn;
  if (gross <= 0) {
    console.log("결론: 밤사이 수익 자체가 플러스가 아닙니다. 비용 이전에 전략 전제가 흔들립니다.");
  } else if (net <= 0) {
    console.log(`결론: 밤사이 수익(${pct(gross)})은 있으나 비용(${pct(gross - net)})이 이를 먹어 순손실입니다.`);
  } else {
    console.log(`결론: 비용 차감 후에도 거래당 평균 ${pct(net)} 남습니다.`);
  }
  console.log("=".repeat(72));
  console.log("\n한계: 상장폐지 종목이 빠져 생존 편향이 있고, 시간외 종가 체결 가능성과");
  console.log("      시가 매도 슬리피지를 반영하지 않았습니다. 실제 성과는 이보다 나쁩니다.");
} finally {
  await closeDb();
}
