// 테마 스윙 08:00 추천을 지금 자료로 미리 봅니다(저장·발송·주문 없음). 실행: npm run swing:preview
//
// 실제 분석 함수(analyzeDay)를 그대로 부르고, 텔레그램에 갈 문안을 화면에 찍습니다.
// LLM 을 한 번 부르므로 Anthropic 비용이 실제 추천 한 번만큼 듭니다.
// 장중·장 마감 뒤에 돌리면 08:00 과 자료가 다릅니다 — 오늘 기사와 오늘 거래대금이 들어갑니다.
import { closeDb } from "../src/lib/db.ts";
import { kstDate } from "../src/lib/market.ts";
import { addDays, loadCalendar } from "../src/modules/calendar/index.ts";
import { analyzeDay } from "../src/modules/swing/brief.ts";
import { briefMessage } from "../src/modules/swing/messages.ts";
import { SWING_RULES } from "../src/modules/swing/rules.ts";
import { openPositions } from "../src/modules/swing/store.ts";

const today = process.argv[2] ?? kstDate();
try {
  const cal = await loadCalendar(addDays(today, -7), addDays(today, 21));
  const open = await openPositions();
  console.log(`${today} 자료로 분석합니다. 1~2분 걸립니다.\n`);
  const { brief, picks, dropped } = await analyzeDay({ today, calendar: cal, open, planCash: SWING_RULES.startCapital });
  const { text } = briefMessage({
    brief, picks, pickIds: picks.map(() => 0), dropped, cash: SWING_RULES.startCapital, openCount: open.length, hhmm: "미리보기",
    noBuy: "미리보기입니다. 주수는 시작 자금 50만원 기준입니다",
  });
  console.log(text);
  if (dropped.length > 0) {
    console.log("\n[뺀 제안]");
    for (const d of dropped) console.log(`- ${d.symbol}: ${d.why}`);
  }
} finally {
  await closeDb();
}
