// 테마 스윙 08:00 분석. 자료 수집 → 평가액 정지 확인 → LLM → 제안 검증 → 저장 → 텔레그램.
//
// 상태 기반·멱등입니다(안전 규칙 4). 거래일이 아니거나 오늘 분석이 이미 있으면 아무것도 하지 않습니다.
// 정지 중이거나 현금이 모자라도 추천은 보냅니다. 그날은 매수 버튼을 붙이지 않아 승인될 수 없습니다.
// 여기서는 주문을 내지 않습니다. 매수는 버튼 승인 뒤 매수 사이클이 냅니다.
import { getSwingConfig } from "@/lib/config";
import { KisBroker } from "@/lib/broker/kis";
import { writeLog } from "@/lib/db";
import { kstMinutes } from "@/lib/market";
import { isTradingDay, nextTradingDay, type Calendar } from "@/modules/calendar/tradingDay";
import { sendMessage } from "@/modules/notifier/telegram";
import { fetchDayQuote } from "@/modules/screener/kisAdapter";
import { runBrief, type Brief, type BriefInput } from "@/modules/swing/analyze";
import { fetchMarketNews, fetchMovers, fetchUsIndices, loadFacts, loadGoodDisclosures, loadUpcomingEvents } from "@/modules/swing/inputs";
import { briefMessage } from "@/modules/swing/messages";
import { planPicks, type Dropped, type PlannedPick } from "@/modules/swing/plan";
import { shouldPause, SWING_RULES } from "@/modules/swing/rules";
import {
  bannedSymbols, boughtTodayCount, briefStatus, markBriefSent, openPositions, saveBrief, setSwingPaused, swingPaused,
} from "@/modules/swing/store";

/** 매수 구간(09:00~10:00)이 거의 끝나면 추천을 보내지 않습니다. 버튼을 눌러도 살 시간이 없습니다. */
const LAST_BRIEF_MIN = 9 * 60 + 50;

/** 매수일부터 오늘까지 몇 거래일째인지(매수일 = 1). 달력을 모르면 null. */
function heldDays(boughtDay: string, today: string, cal: Calendar): number | null {
  let d = boughtDay;
  let n = 1;
  while (d < today) {
    const next = nextTradingDay(d, cal);
    if (next === null) return null;
    d = next;
    n++;
  }
  return n;
}

async function attempt<T>(label: string, fallback: T, f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    await writeLog("swing_brief", "error", `${label} 실패: ${e instanceof Error ? e.message : String(e)}`);
    return fallback;
  }
}

/**
 * 자료 수집 → LLM → 제안 검증. 저장·발송은 하지 않습니다(미리보기 스크립트도 이 함수를 씁니다).
 * planCash 는 주수를 계산할 현금입니다. 매수하지 않는 날은 자리 금액 기준 참고 주수를 내려고 시작 자금을 넘깁니다.
 */
export async function analyzeDay(opts: { today: string; calendar: Calendar; open: Awaited<ReturnType<typeof openPositions>>; planCash: number }): Promise<{
  input: BriefInput; brief: Brief | null; picks: PlannedPick[]; dropped: Dropped[];
}> {
  const { today, calendar: cal, open } = opts;
  const holdings: BriefInput["holdings"][number][] = [];
  for (const p of open) {
    if (p.buyPrice === null || p.boughtDay === null) continue;
    const q = await attempt(`보유 시세 ${p.symbol}`, null, () => fetchDayQuote(p.symbol));
    holdings.push({ name: p.name, symbol: p.symbol, theme: p.theme, buyPrice: p.buyPrice, currentPrice: q?.close || null, heldDays: heldDays(p.boughtDay, today, cal) ?? 0 });
  }

  const news = await attempt("뉴스", [], () => fetchMarketNews(today));
  const input: BriefInput = {
    today,
    us: await attempt("미국 지수", [], () => fetchUsIndices(today)),
    news,
    disclosures: await attempt("공시", [], () => loadGoodDisclosures(today)),
    movers: await attempt("거래대금 상위", [], () => fetchMovers()),
    holdings,
    events: await attempt("일정", [], () => loadUpcomingEvents(today)),
  };

  const brief: Brief | null = await attempt("LLM 분석", null, () => runBrief(input));
  let picks: PlannedPick[] = [];
  let dropped: Dropped[] = [];
  if (brief) {
    const symbols = brief.themes.flatMap((t) => t.picks.map((p) => p.symbol));
    const facts = await attempt("종목 정보", new Map(), () => loadFacts(symbols, today));
    ({ picks, dropped } = planPicks({
      brief, news, facts, open,
      boughtToday: await boughtTodayCount(today),
      banned: await bannedSymbols(today, cal),
      cash: opts.planCash,
    }));
  }
  return { input, brief, picks, dropped };
}

/**
 * 매수하지 않는 날인지와 그 이유. 정지 중이거나 현금이 최소 금액보다 적으면 추천만 보냅니다.
 * 평가액 정지(−10%)는 입금 전 빈 계좌에는 걸지 않습니다 — 보유가 없고 현금도 최소 금액보다 적으면 손실이 아니라 아직 돈을 넣지 않은 것입니다.
 */
async function decideNoBuy(cash: number, equity: number, openCount: number): Promise<string | null> {
  const R = SWING_RULES;
  const paused = await swingPaused();
  if (paused.paused) return `테마 스윙 정지 중: ${paused.reason ?? ""} (다시 시작하려면 /swing_resume)`;
  const unfunded = openCount === 0 && cash < R.minCashToBuy;
  if (!unfunded && shouldPause(equity)) {
    const why = `평가액 ${equity.toLocaleString()}원이 정지선 ${R.pauseBelow.toLocaleString()}원 아래`;
    await setSwingPaused(true, why);
    await sendMessage(`🛑 테마 스윙 신규 매수를 멈췄습니다\n\n${why}\n보유 종목의 손절·시간 청산은 계속되고, 추천은 매수 버튼 없이 계속 옵니다.\n다시 시작하려면 /swing_resume`);
    return why;
  }
  if (cash < R.minCashToBuy) return `주문가능현금 ${cash.toLocaleString()}원이 최소 ${R.minCashToBuy.toLocaleString()}원보다 적습니다`;
  return null;
}

export async function runSwingBrief(opts: { today: string; calendar: Calendar; now?: Date }): Promise<{ ran: boolean; why: string }> {
  const { today, calendar: cal } = opts;
  if (!isTradingDay(today, cal)) return { ran: false, why: `${today} 은 거래일이 아니거나 달력에 없습니다` };
  if (kstMinutes(opts.now) >= LAST_BRIEF_MIN) return { ran: false, why: "매수 구간이 곧 끝나 오늘 추천을 보내지 않습니다" };
  const status = await briefStatus(today);
  if (status) return { ran: false, why: `오늘 분석이 이미 있습니다 (${status})` };

  const broker = new KisBroker(getSwingConfig);
  const balance = await broker.getBalance();
  const equity = balance.cash + balance.holdings.reduce((a, h) => a + h.qty * h.currentPrice, 0);
  const open = await openPositions();
  const noBuy = await decideNoBuy(balance.cash, equity, open.length);

  const { input, brief, picks, dropped } = await analyzeDay({
    today, calendar: cal, open, planCash: noBuy ? SWING_RULES.startCapital : balance.cash,
  });

  const ids = await saveBrief(today, { input, output: brief, dropped, picks, status: brief ? "drafted" : "failed" });
  if (ids === null) return { ran: false, why: "다른 실행이 먼저 저장했습니다" };

  const hhmm = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(opts.now ?? new Date());
  const { text, buttons } = briefMessage({ brief, picks, pickIds: ids, dropped, cash: balance.cash, openCount: open.length, hhmm, noBuy });
  const messageId = await sendMessage(text, { buttons });
  await markBriefSent(today, messageId);
  return { ran: true, why: `추천 ${picks.length}건 · 뺀 제안 ${dropped.length}건${noBuy ? ` · 추천만(${noBuy})` : ""}` };
}
