// 이평선 눌림목 매매(20·60일선 이탈 후 회복 매수)를 국내 일봉으로 백테스트합니다. 실행: npm run backtest:ma [-- 시작일 종료일]
//
// 미국 주식에 쓰기 전에 국내 데이터로 규칙부터 시험합니다(context-notes 2026-11-06).
// 손절폭(3·4·5%) × 손절 방식(and·or) × 익절 기준(하루 +8%·+10%·이격도 15%)을 한꺼번에 비교합니다.
// 숫자는 앞 구간(~2022)으로 고르고, 뒤 구간(2023~)에서도 버티는지 봐야 합니다. 뒤 구간을 보고 고르면 과최적화입니다.
//
// 종목마다 따로 시뮬레이션합니다(자금·자리 제한 없음). 동시에 몇 종목을 들고 있었는지는 따로 보여 줍니다.
// 매수 금액은 거래마다 약 100만원으로 두고 수수료·거래세를 뺍니다. 슬리피지는 "10bp" 열(0.10% 뺀 근사)로 봅니다.
import { closeDb } from "../src/lib/db.ts";
import { settle } from "../src/modules/backtest/cost.ts";
import { MA_DEFAULTS, simulateMaBounce } from "../src/modules/backtest/maBounce.ts";
import { loadBars } from "../src/modules/backtest/store.ts";
import { HEADER, pct, row, stats } from "./report-stats.mjs";

const SPLIT = "2023-01-01";
const STOPS = [0.03, 0.04, 0.05];
const MODES = ["and", "or"];
const TAKES = [
  { kind: "day", pct: 0.08, label: "하루 +8%" },
  { kind: "day", pct: 0.1, label: "하루 +10%" },
  { kind: "gap", pct: 0.15, label: "이격 15%" },
];
const REASON = { take: "익절", stop: "손절", time: "기한", end: "데이터 끝" };

/** 거래 → 비용 차감 수익률. 금액은 약 100만원어치. */
function withReturn(t) {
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

try {
  const [fromArg, toArg] = process.argv.slice(2);
  const { days, barsByDay } = await loadBars(fromArg ?? "2000-01-01", toArg ?? "2099-12-31");
  if (days.length < 200) {
    console.error("일봉 데이터가 부족합니다. npm run prices:collect 로 연구 DB 를 채우세요.");
    process.exit(1);
  }
  const byCode = new Map();
  for (const d of days) for (const b of barsByDay.get(d)) {
    const list = byCode.get(b.code);
    if (list) list.push(b);
    else byCode.set(b.code, [b]);
  }

  const P = MA_DEFAULTS;
  console.log("=".repeat(96));
  console.log("이평선 눌림목 — 20·60일선 아래로 빠졌다가 회복한 다음 날 시가 매수");
  console.log("=".repeat(96));
  console.log(`기간 ${days[0]} ~ ${days[days.length - 1]} (${days.length} 거래일) · 종목 ${byCode.size}개 · 앞/뒤 구간 경계 ${SPLIT}`);
  console.log(`신호  ${P.long}일선이 ${P.trendLookback}일 전보다 높음 · 직전 ${P.dipLookback}일 안에 ${P.short}일선 아래 마감한 날 있음`);
  console.log(`      어제는 두 선 중 하나라도 아래, 오늘 종가가 두 선 모두 위 · 거래량 ≥ 직전 ${P.short}일 평균 · ${P.short}일 평균 거래대금 ≥ ${P.minAvgTradeValue / 1e8}억`);
  console.log(`청산  익절(그날 종가) → 손절(다음 날 시가) → ${P.maxHold}거래일 기한(그날 종가). 판정은 전부 종가`);
  console.log(`      손절 and = ${P.short}일선 아래 마감이면서 매수가 −N% 이하 / or = 둘 중 하나만 돼도\n`);

  // 1) 조합 비교
  console.log("[1] 조합 비교 — 앞 구간 평균으로 고르고, 뒤 구간에서도 플러스인지 보세요");
  console.log("  " + "익절".padEnd(10) + "손절".padEnd(8) + "방식".padEnd(5) + "거래".padStart(7) + "승률".padStart(9) + "평균".padStart(9) +
    "평균−2SE".padStart(10) + "보유일".padStart(7) + "~2022 평균".padStart(12) + "2023~ 평균".padStart(12));
  for (const tk of TAKES) for (const sp of STOPS) for (const mode of MODES) {
    const ts = run(byCode, { ...P, stopPct: sp, stopMode: mode, take: { kind: tk.kind, pct: tk.pct } });
    const all = stats(ts), early = stats(ts.filter((t) => t.buyDay < SPLIT)), late = stats(ts.filter((t) => t.buyDay >= SPLIT));
    console.log("  " + tk.label.padEnd(10) + `−${(sp * 100).toFixed(0)}%`.padEnd(8) + mode.padEnd(5) +
      String(all.n).padStart(7) + pct(all.win).padStart(9) + pct(all.avg).padStart(9) + pct(all.avg - 2 * all.se).padStart(10) +
      avgHold(ts).toFixed(1).padStart(7) + pct(early.avg).padStart(12) + pct(late.avg).padStart(12));
  }

  // 2) 기본 조합 상세
  const base = run(byCode, P);
  console.log(`\n[2] 기본 조합 상세 — 익절 하루 +${P.take.pct * 100}% · 손절 −${P.stopPct * 100}% ${P.stopMode}`);
  console.log(HEADER);
  console.log(row("전체", stats(base)));
  console.log(row(`~${SPLIT.slice(0, 4) - 1}`, stats(base.filter((t) => t.buyDay < SPLIT))));
  console.log(row(`${SPLIT.slice(0, 4)}~`, stats(base.filter((t) => t.buyDay >= SPLIT))));
  for (const y of [...new Set(base.map((t) => t.buyDay.slice(0, 4)))].sort()) {
    console.log(row(`  ${y}`, stats(base.filter((t) => t.buyDay.startsWith(y)))));
  }
  console.log("\n  청산 이유별");
  for (const r of ["take", "stop", "time"]) {
    const ts = base.filter((t) => t.reason === r);
    console.log(`    ${REASON[r].padEnd(4)} ${String(ts.length).padStart(6)}건 (${pct(ts.length / base.length).padStart(7)}) · 평균 ${pct(stats(ts).avg).padStart(8)} · 보유 ${avgHold(ts).toFixed(1)}일`);
  }
  const cc = concurrency(base, days);
  console.log(`\n  동시 보유 종목 수 — 평균 ${cc.avg.toFixed(1)} · 최대 ${cc.max} (자리 제한 없이 신호를 전부 샀을 때)`);

  // 3) 신호 조건을 바꾼 변형 (청산은 기본 조합)
  console.log("\n[3] 신호 변형 — 청산은 기본 조합 그대로");
  console.log(HEADER);
  for (const [label, v] of [
    ["기본", {}],
    ["60일선까지 이탈", { dipLine: "long" }],
    ["거래량 1.5배", { volMult: 1.5 }],
    ["거래량 2배", { volMult: 2 }],
    ["거래대금 100억", { minAvgTradeValue: 10_000_000_000 }],
    ["기한 20일", { maxHold: 20 }],
    ["기한 60일", { maxHold: 60 }],
  ]) console.log(row(label, stats(run(byCode, { ...P, ...v }))));

  console.log("\n읽는 법 — 평균은 수수료·거래세를 뺀 거래당 수익률, 10bp 는 슬리피지 0.10% 를 더 뺀 값입니다.");
  console.log("평균−2SE 가 0 보다 커야 우연이 아니라는 최소 근거입니다. 손절은 종가로 판정하므로 장중에 더 빠진 경우는 반영되지 않습니다.");
} finally {
  await closeDb();
}
