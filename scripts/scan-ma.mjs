// 미국 S&P500 에서 "20·60일선 아래로 내려갔다가 다시 올라와 선 근처에서 잠잠하게 버티는" 종목을 추립니다. 실행: npm run scan:ma
//
// 연구 DB 의 미국 일봉 마지막 날 기준입니다. 최신으로 보려면 먼저 npm run us:collect -- <한두 달 전 날짜> 로 최근 일봉을 받으세요.
// 조건(SCAN_DEFAULTS) — 60일선 상승 중 · 최근 10일 안에 20일선 아래 마감 · 지금은 20·60일선 둘 다 위
//                      · 오늘 등락 ±3% 안 · 최근 5일 등락 ±8% 안 · 20일선과의 거리 5% 이내 · 20일 평균 거래대금 2,000만 달러↑
// 매매 신호가 아닙니다. 2026-11 백테스트에서 이 모양은 무작위 진입보다 낫지 않았습니다(docs/RESEARCH_NOTES.md).
import { readFileSync } from "node:fs";
import { closeDb, db } from "../src/lib/db.ts";
import { addDays } from "../src/modules/calendar/date.ts";
import { SCAN_DEFAULTS, scanMaHold } from "../src/modules/backtest/maScan.ts";
import { lastCompleteUsDay } from "../src/modules/backtest/usPrices.ts";
import { aboveMa, loadByCode, loadIndex } from "./research-common.mjs";

/** data/us-sp500.csv 한 줄 → [티커, 이름, 섹터]. 이름에 쉼표가 있으면 따옴표로 감싸여 있습니다 */
function parseCsvLine(line) {
  const out = [];
  let cur = "", quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const pct = (v, d = 1) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(d)}%`;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).padEnd(n);

try {
  const meta = new Map(readFileSync(new URL("../data/us-sp500.csv", import.meta.url), "utf8")
    .split("\n").filter((l) => l && !l.startsWith("#")).slice(1).map((l) => {
      const [sym, name, sector] = parseCsvLine(l);
      return [sym, { name: name ?? "", sector: sector ?? "" }];
    }));

  // 60일선과 그 20일 전 값, 최근 10일 이탈을 보려면 거래일 90일쯤 필요합니다. 넉넉히 200일(달력) 받습니다.
  const [{ last }] = await db()`select to_char(max(trade_day),'YYYY-MM-DD') as last from us_daily_prices`;
  const { days, byCode } = last ? await loadByCode(true, addDays(last, -200), last) : { days: [], byCode: new Map() };
  if (days.length === 0) {
    console.error("연구 DB 에 미국 일봉이 없습니다. npm run us:collect 로 먼저 받으세요.");
    process.exit(1);
  }
  const lastDay = days[days.length - 1];
  const P = SCAN_DEFAULTS;

  console.log("=".repeat(118));
  console.log(`S&P500 이평선 눌림목 — 20일선 아래로 내려갔다가 20·60일선 위로 돌아와 잠잠한 종목 · 기준일 ${lastDay} (미국 동부)`);
  console.log("=".repeat(118));
  const expected = lastCompleteUsDay();
  if (lastDay < addDays(expected, -3)) {
    console.log(`⚠️ 일봉이 ${lastDay} 까지뿐입니다(마지막으로 끝난 미국 장 ${expected}). 최신으로 보려면 npm run us:collect -- ${addDays(expected, -60)}`);
  }
  console.log(`조건  60일선 상승 중 · 최근 ${P.dipLookback}일 안에 20일선 아래 마감 · 지금 20·60일선 둘 다 위`);
  console.log(`      오늘 ±${P.maxDayMove * 100}% 안 · 최근 5일 ±${P.maxFiveDayMove * 100}% 안 · 20일선 위 ${P.maxAboveShort * 100}% 이내 · 20일 평균 거래대금 ${P.minAvgTradeValue / 1e6}백만 달러↑`);
  const spx = await loadIndex("SPX");
  if (spx.length >= 60) {
    const ok = aboveMa(spx, 60).has(spx[spx.length - 1].d);
    console.log(`시장  S&P500 지수 ${spx[spx.length - 1].d} 종가가 60일선 ${ok ? "위" : "아래"}`);
  }

  const hits = [];
  for (const bars of byCode.values()) {
    if (bars[bars.length - 1].tradeDay !== lastDay) continue; // 마지막 날 일봉이 없는 종목(거래정지·수집 누락)은 뺍니다
    const h = scanMaHold(bars, P);
    if (h) hits.push(h);
  }
  hits.sort((a, b) => a.daysSinceRecover - b.daysSinceRecover || a.aboveShort - b.aboveShort);

  console.log(`\n${byCode.size}종목 중 ${hits.length}종목 — 회복한 지 얼마 안 된 순, 같으면 20일선에 가까운 순\n`);
  if (hits.length > 0) {
    console.log("  " + "티커".padEnd(7) + "이름".padEnd(24) + "섹터".padEnd(24) + "종가".padStart(10) + "오늘".padStart(8) + "5일".padStart(8) +
      "20일선위".padStart(9) + "60일선위".padStart(9) + "눌림최저".padStart(9) + "회복".padStart(6) + "거래대금".padStart(10));
    for (const h of hits) {
      const m = meta.get(h.code) ?? { name: "", sector: "" };
      console.log("  " + h.code.padEnd(7) + cut(m.name, 24) + cut(m.sector, 24) + `$${h.close.toFixed(2)}`.padStart(10) +
        pct(h.dayMove).padStart(8) + pct(h.fiveDayMove).padStart(8) + pct(h.aboveShort).padStart(9) + pct(h.aboveLong).padStart(9) +
        pct(h.deepestDip).padStart(9) + `${h.daysSinceRecover}일째`.padStart(6) + `$${Math.round(h.avgTradeValue / 1e6)}M`.padStart(10));
    }
  }
  console.log("\n읽는 법 — 눌림최저는 최근 이탈 때 20일선보다 가장 깊이 내려간 정도, 회복은 두 선 위로 돌아온 지 며칠째인지입니다.");
  console.log("매매 신호가 아닙니다. 이 모양은 백테스트에서 아무 날에나 산 것보다 낫지 않았습니다(docs/RESEARCH_NOTES.md). 관찰용 목록입니다.");
} finally {
  await closeDb();
}
