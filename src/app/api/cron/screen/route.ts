// 15:00~15:30 — 후보를 뽑아 텔레그램으로 보냅니다.
//
// 주문은 내지 않습니다. 이 라우트가 하는 일은 "물어보기"까지입니다.
// 실제 매수는 승인 버튼을 누른 뒤 /api/cron/buy 가 합니다.
import { after, NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { KisBroker } from "@/lib/broker/kis";
import { fetchMaster } from "@/modules/backtest/stockMaster";
import { saveStocks } from "@/modules/backtest/store";
import { getConfig } from "@/lib/config";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import {
  analyzeReason, fetchDisclosures, fetchNews, loadDisclosureTitles,
  saveDisclosures, saveNews, saveSelections, type Rationale,
} from "@/modules/briefing";
import { decidePause, loadCalendar, loadEventCoverage, loadEvents, nextTradingDay, prevTradingDay, isTradingDay, syncCalendar } from "@/modules/calendar";
import { candidateMessage, createApproval, errorMessage, noCandidateMessage, pausedMessage, sendMessage, setMessageId } from "@/modules/notifier";
import { fetchDayQuote, runLiveScreen, waitForSettledClose } from "@/modules/screener";
import { fillOpens, recordScreenDay } from "@/modules/screener/outcomes";
import { allocPerSlot, reconcileFills, SLOTS } from "@/modules/trading";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // 상세 조회가 종목당 0.25초씩 듭니다.

/**
 * 종목 마스터 하한. 2026-10 기준 두 시장 합계 3,944건입니다(ETF·우선주 포함).
 * 이보다 크게 적으면 파일이 깨졌거나 잘린 것으로 보고 저장하지 않습니다.
 */
const MIN_MASTER_ROWS = 3_000;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;
  // cron-job.org 는 30초 안에 응답이 없으면 실패로 적고, 실패가 쌓이면 작업을 끌 수 있습니다.
  // 이 작업은 30초를 넘기므로 먼저 "접수"로 답하고 본문은 응답 뒤에 돌립니다(maxDuration 까지).
  // 결과와 에러는 run_logs·텔레그램으로 남습니다. 두 번 불려도 본문이 상태 기반이라 안전합니다.
  after(() => run().then(() => undefined));
  return NextResponse.json({ ok: true, accepted: true }, { status: 202 });
}

async function run(): Promise<NextResponse> {

  const today = kstDate();

  try {
    // 달력을 먼저 맞춥니다. 1일 1회 제한은 syncCalendar 안에서 지킵니다.
    await syncCalendar(today).catch(() => undefined);

    const cal = await loadCalendar(today, today);
    if (!isTradingDay(today, cal)) {
      await writeLog("cron_screen", "skipped", `${today} 는 거래일이 아닙니다`);
      return NextResponse.json({ ok: true, skipped: "휴장일" });
    }

    // 직전 거래일 이력의 시가를 오늘 값으로 채웁니다.
    //
    // D4 쉼 판정보다 **먼저** 합니다. 쉬는 날에 건너뛰면 그 행들은
    // 영영 시가가 안 채워져 이력에서 조용히 빠집니다.
    const back = await loadCalendar(kstDate(new Date(Date.now() - 21 * 86_400_000)), today);
    const prevDay = prevTradingDay(today, back);
    if (prevDay) {
      const f = await fillOpens(
        prevDay,
        () => "KOSDAQ", // 세율은 양 시장이 같습니다(각 0.20%). 순수익 계산에 차이가 없습니다.
        async (code) => (await fetchDayQuote(code)).open,
      );
      await writeLog("cron_screen", "done", `${prevDay} 이력 시가 ${f.filled}/${f.pending}건 채움`);
    }

    // 체결가를 받아 주문 기록에 채웁니다.
    //
    // **D4 쉼 판정보다 먼저 합니다.** 쉬는 날에 건너뛰면 그날 아침 매도의
    // 체결가가 영영 안 채워집니다. 시가 채우기를 앞에 둔 것과 같은 이유입니다.
    //
    // 주문 시점에는 체결가를 모릅니다. 시간외 종가는 종가로, 시초가 매도는
    // 09:00 단일가로 체결되는데 둘 다 주문 때는 미정입니다.
    // 오늘 아침 매도와 어제 매수가 여기서 채워집니다.
    try {
      const from = kstDate(new Date(Date.now() - 7 * 86_400_000));
      const fills = await new KisBroker().getFills(from, today);
      const n = await reconcileFills(fills);
      if (n > 0) await writeLog("cron_screen", "done", `체결가 ${n}건 반영`);
    } catch (e) {
      await writeLog("cron_screen", "error", `체결 조회 실패: ${e instanceof Error ? e.message : String(e)}`);
    }

    // D4 — 밤사이 중요도 '상' 이벤트에 걸리면 아예 쉽니다.
    const wide = await loadCalendar(today, kstDate(new Date(Date.now() + 14 * 86_400_000)));
    const sellDay = nextTradingDay(today, wide);
    const events = await loadEvents(today, sellDay ?? today);
    // 이벤트를 어디까지 채웠는지 함께 봅니다. 표가 비어 있는 것과
    // "그날 이벤트가 없다"는 다릅니다.
    const coverage = await loadEventCoverage();
    const pause = decidePause(today, sellDay, events, coverage);
    if (pause.pause) {
      await sendMessage(pausedMessage(pause.reason));
      await writeLog("cron_screen", "skipped", pause.reason);
      return NextResponse.json({ ok: true, skipped: pause.reason });
    }

    // 종가가 API 에 반영될 때까지 기다립니다.
    //
    // 종가는 15:30 에 확정되지만 KIS 가 즉시 주지 않습니다. 2026-09-30 에
    // 15:32 조회값이 47,650, 실제 종가는 48,200 이었습니다(1.15% 차이).
    // 그 값으로 상승률·종가위치를 판정하면 후보 선정이 틀어집니다.
    //
    // "몇 분 뒤에 반영된다"를 알아내 시각을 옮기는 대신 값이 멈출 때까지
    // 기다립니다. 반영 시각이 날마다 달라도 알아서 맞습니다.
    const settle = await waitForSettledClose({ maxWaitSec: 100, intervalSec: 20 });
    await writeLog(
      "cron_screen",
      settle.settled ? "done" : "error",
      `종가 반영 ${settle.settled ? "확인" : "미확인"} (대기 ${settle.waitedSec}초)` +
        ` ${Object.entries(settle.prices).map(([c, p]) => `${c}=${p}`).join(" ")}`,
    );

    // 당일 공시를 먼저 받습니다. 악재 규칙이 이걸 씁니다.
    //
    // 실패하면 그날은 쉽니다. 공시를 모르는 채로 사면 유상증자·CB 같은
    // 악재가 붙은 종목을 그대로 사게 됩니다. 하루 거르는 편이 쌉니다.
    //
    // ⚠️ 15:32 시점에는 장 마감 후 제출분(16~18시)이 아직 없습니다.
    //    백테스트는 그날 공시 전부를 보고 걸렀으므로 그만큼 유리했습니다.
    //    이건 없앨 수 없는 차이입니다 — 살 때 알 수 없는 정보입니다.
    let disclosures: ReadonlyMap<string, readonly string[]>;
    try {
      const list = await fetchDisclosures(today);
      await saveDisclosures(list);
      const byDay = await loadDisclosureTitles(today, today);
      disclosures = byDay.get(today) ?? new Map();
      await writeLog("cron_screen", "done", `공시 ${list.length}건 수집`);
    } catch (e) {
      const why = `공시 수집 실패: ${e instanceof Error ? e.message : String(e)}`;
      await sendMessage(pausedMessage(why));
      await writeLog("cron_screen", "skipped", why);
      return NextResponse.json({ ok: true, skipped: why });
    }

    // 종목 마스터를 판정 직전에 갱신합니다. 하드 제외(관리종목·단기과열 등)가 여기 플래그를 읽습니다.
    //
    // 예전에는 수동(npm run stocks:sync)이라, 그 뒤 새로 지정된 종목은 플래그가 꺼진 채
    // 제외되지 않았습니다. volume-rank 의 제외 파라미터에 단기과열은 없습니다.
    //
    // 실패해도 기존 마스터로 진행합니다. 수동 갱신 시절보다 나빠지지는 않습니다.
    // 받은 건수가 너무 적으면 저장하지 않습니다. 깨진 파일로 플래그를 덮어쓰는 것보다
    // 하루 묵은 마스터가 낫습니다.
    try {
      const started = Date.now();
      const rows = (await Promise.all([fetchMaster("KOSPI"), fetchMaster("KOSDAQ")])).flat();
      if (rows.length < MIN_MASTER_ROWS) throw new Error(`마스터가 ${rows.length}건뿐입니다 (최소 ${MIN_MASTER_ROWS})`);
      await saveStocks(rows);
      await writeLog("cron_screen", "done", `종목 마스터 ${rows.length}건 갱신 (${Date.now() - started}ms)`);
    } catch (e) {
      await writeLog("cron_screen", "error", `종목 마스터 갱신 실패, 기존 마스터로 진행: ${e instanceof Error ? e.message : String(e)}`);
    }

    const r = await runLiveScreen({ krxDay: today, disclosures });

    // 오늘 기본 조건 통과분을 이력에 올려둡니다. 시가는 내일 채웁니다.
    await recordScreenDay(today, r.basePassers);

    if (r.passed.length === 0) {
      await sendMessage(noCandidateMessage(`${r.fetched}종목 중 1차 ${r.detailed}건, 최종 0건`, r.nearMisses));
      await writeLog("cron_screen", "done", `후보 0건 (조회 ${r.fetched}, 상세 ${r.detailed})`);
      return NextResponse.json({ ok: true, fetched: r.fetched, detailed: r.detailed, passed: 0 });
    }

    // 4단계 — 뉴스를 모아 LLM 으로 상승 사유를 정리합니다.
    //
    // 통과 종목에만 돌립니다(D7). 하루 1~2건이라 비용은 무시할 수준입니다.
    // **자동 제외 게이트로 쓰지 않습니다.** 브리프 3.4 의 "이유 불명 제외"는
    // D1 확정 조건에 들어 있지 않습니다 — 백테스트로 검증한 적이 없어서,
    // 여기서 자동 제외하면 검증 안 된 조건을 몰래 추가하는 셈입니다.
    // 사유는 메시지에 실어 본인이 판단합니다.
    const rationales = new Map<string, Rationale>();
    for (const c of r.passed) {
      try {
        const news = await fetchNews(c.name, today);
        // 저장 실패가 사유 분석과 후보 발송을 막지 않게 따로 받습니다.
        await saveNews(today, c.symbol, news).catch((e) =>
          writeLog("cron_screen", "error", `${c.symbol} 뉴스 저장 실패: ${e instanceof Error ? e.message : String(e)}`));
        const m = r.results.find((x) => x.code === c.symbol)?.metrics;
        rationales.set(c.symbol, await analyzeReason({
          symbol: c.symbol,
          name: c.name,
          changeRate: m?.changeRate ?? 0,
          tradeValue: m?.tradeValue ?? 0,
          volumeRatio: m?.volumeRatio ?? 0,
          disclosures: disclosures.get(c.symbol) ?? [],
          news,
        }));
      } catch (e) {
        // 사유를 못 구해도 후보는 보냅니다. LLM 장애가 매매를 막지 않습니다.
        await writeLog("cron_screen", "error", `${c.symbol} 사유 분석 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    await saveSelections(today, r.passed.map((c) => ({
      symbol: c.symbol, name: c.name, rationale: rationales.get(c.symbol) ?? null,
    })));

    const withWhy = r.passed.map((c) => {
      const a = rationales.get(c.symbol);
      if (!a) return { ...c, why: "사유 분석 없음" };
      return {
        ...c,
        why: `${a.kind} · 확신 ${a.confidence}${a.durable ? "" : " · 단발 가능성"} — ${a.summary}`,
        warn: a.negative ? a.negativeReason || "불리한 재료 있음" : undefined,
      };
    });

    // 승인 상태를 DB 에 먼저 저장합니다. 메시지가 먼저 가면 버튼을 눌렀을 때
    // 받을 상태가 없습니다.
    await createApproval(today, withWhy);

    const c = getConfig();

    // 메시지의 수량은 **실제로 살 수량과 같아야 합니다.**
    // 예전에는 MAX_ORDER_KRW 를 그냥 넣어서, 예수금보다 큰 금액이 찍혔습니다.
    // 그걸 보고 수동 매수하면 계산과 다른 수량을 사게 됩니다.
    // 잔고 조회가 실패하면 후보는 보내되 수량은 0 으로 표시됩니다.
    let cash = 0;
    try {
      cash = (await new KisBroker().getBalance()).cash;
    } catch (e) {
      await writeLog("cron_screen", "error", `잔고 조회 실패: ${e instanceof Error ? e.message : String(e)}`);
    }
    const alloc = allocPerSlot({ cash, slots: SLOTS, candidates: withWhy.length, maxOrderKrw: c.maxOrderKrw });

    const { text, buttons } = candidateMessage({
      candidates: withWhy,
      allocPerSlot: alloc,
      cash,
      events: events.filter((e) => e.importance >= 2).map((e) => e.name),
    });
    const messageId = await sendMessage(text, { buttons });
    await setMessageId(today, messageId);

    await writeLog("cron_screen", "done", `후보 ${r.passed.length}건 발송 (message_id=${messageId})`);
    return NextResponse.json({ ok: true, fetched: r.fetched, detailed: r.detailed, passed: r.passed.length });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("cron_screen", "error", msg);
    await sendMessage(errorMessage("스크리닝", msg)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
