// 2차 정성 필터(공시 사유)를 적용한 백테스트.
// 1차만 적용한 결과와 비교해 중앙값·꼬리 의존이 개선되는지 봅니다.
import { closeDb } from "../src/lib/db.ts";
import { runBacktest, reasonSelector, screenerSelector } from "../src/modules/backtest/engine.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { DEFAULT_PARAMS } from "../src/modules/screener/params.ts";

const pct = (v) => `${(v * 100).toFixed(2)}%`;
const p3 = (v) => `${(v * 100).toFixed(3)}%`;

try {
  const { days, barsByDay } = await loadBars("2000-01-01", "2099-12-31");
  const meta = await loadStockMeta();
  const disc = await loadDisclosureTitles(days[0], days[days.length - 1]);
  const CAPITAL = 1_000_000;
  const SLOTS = 3;

  // 1차 통과 종목을 넉넉히 받아 2차에서 자릅니다.
  const wide = (n = 30) =>
    screenerSelector({ params: DEFAULT_PARAMS, metaByCode: meta, barsByDay, days, maxPicks: n });

  const variants = [
    { label: "1차만 (기준)", sel: screenerSelector({ params: DEFAULT_PARAMS, metaByCode: meta, barsByDay, days, maxPicks: SLOTS }) },
    { label: "+ 악재 제외", sel: reasonSelector({ base: wide(), disclosures: disc, exclude: ["악재"], maxPicks: SLOTS }) },
    { label: "+ 악재·중립 제외", sel: reasonSelector({ base: wide(), disclosures: disc, exclude: ["악재", "중립"], maxPicks: SLOTS }) },
    { label: "+ 호재 우선", sel: reasonSelector({ base: wide(), disclosures: disc, exclude: ["악재"], prefer: ["호재"], maxPicks: SLOTS }) },
    { label: "호재만", sel: reasonSelector({ base: wide(100), disclosures: disc, exclude: ["악재", "중립", "없음"], maxPicks: SLOTS }) },
  ];

  console.log("=".repeat(78));
  console.log("2차 정성 필터(공시 사유) 적용 백테스트 — 슬리피지 10bp");
  console.log("=".repeat(78));
  console.log("전략".padEnd(20) + "누적".padStart(10) + "거래".padStart(7) + "승률".padStart(8) + "평균".padStart(9) + "중앙값".padStart(10) + "상위5%제외".padStart(12));
  console.log("-".repeat(78));

  for (const v of variants) {
    const r = runBacktest({ days, barsByDay, select: v.sel, initialCapital: CAPITAL, positionSlots: SLOTS, sellSlippageBps: 10 });
    if (r.tradeCount === 0) { console.log(v.label.padEnd(20) + "거래 없음".padStart(10)); continue; }
    const sorted = [...r.trades].sort((a, b) => b.netPnl - a.netPnl);
    const med = [...r.trades].sort((a, b) => a.netReturn - b.netReturn)[Math.floor(r.tradeCount / 2)].netReturn;
    const cut5 = sorted.slice(Math.round(r.tradeCount * 0.05)).reduce((a, t) => a + t.netPnl, 0);
    console.log(
      v.label.padEnd(20) +
        pct(r.totalReturn).padStart(10) +
        String(r.tradeCount).padStart(7) +
        pct(r.winRate).padStart(8) +
        p3(r.avgNetReturn).padStart(9) +
        p3(med).padStart(10) +
        `${Math.round(cut5 / 10000)}만`.padStart(12),
    );
  }
  console.log("-".repeat(78));
  console.log("중앙값이 양수이고 '상위5%제외' 가 플러스면 꼬리 의존에서 벗어난 것입니다.");
} finally {
  await closeDb();
}
