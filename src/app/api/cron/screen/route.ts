// 15:00~15:30 — 후보를 뽑아 텔레그램으로 보냅니다.
//
// 주문은 내지 않습니다. 이 라우트가 하는 일은 "물어보기"까지입니다.
// 실제 매수는 승인 버튼을 누른 뒤 /api/cron/buy 가 합니다.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { getConfig } from "@/lib/config";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { fetchDisclosures, loadDisclosureTitles, saveDisclosures } from "@/modules/briefing";
import { decidePause, loadCalendar, loadEvents, nextTradingDay, prevTradingDay, isTradingDay, syncCalendar } from "@/modules/calendar";
import { candidateMessage, createApproval, errorMessage, noCandidateMessage, pausedMessage, sendMessage, setMessageId } from "@/modules/notifier";
import { fetchDayQuote, runLiveScreen } from "@/modules/screener";
import { fillOpens, recordScreenDay } from "@/modules/screener/outcomes";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // 상세 조회가 종목당 0.25초씩 듭니다.

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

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

    // D4 — 밤사이 중요도 '상' 이벤트에 걸리면 아예 쉽니다.
    const wide = await loadCalendar(today, kstDate(new Date(Date.now() + 14 * 86_400_000)));
    const sellDay = nextTradingDay(today, wide);
    const events = await loadEvents(today, sellDay ?? today);
    const pause = decidePause(today, sellDay, events);
    if (pause.pause) {
      await sendMessage(pausedMessage(pause.reason));
      await writeLog("cron_screen", "skipped", pause.reason);
      return NextResponse.json({ ok: true, skipped: pause.reason });
    }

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

    const r = await runLiveScreen({ krxDay: today, disclosures });

    // 오늘 기본 조건 통과분을 이력에 올려둡니다. 시가는 내일 채웁니다.
    await recordScreenDay(today, r.basePassers);

    if (r.passed.length === 0) {
      await sendMessage(noCandidateMessage(`${r.fetched}종목 중 1차 ${r.detailed}건, 최종 0건`));
      await writeLog("cron_screen", "done", `후보 0건 (조회 ${r.fetched}, 상세 ${r.detailed})`);
      return NextResponse.json({ ok: true, fetched: r.fetched, detailed: r.detailed, passed: 0 });
    }

    // 승인 상태를 DB 에 먼저 저장합니다. 메시지가 먼저 가면 버튼을 눌렀을 때
    // 받을 상태가 없습니다.
    await createApproval(today, r.passed.map((c) => ({ ...c })));

    const c = getConfig();
    const { text, buttons } = candidateMessage({
      candidates: r.passed,
      allocPerSlot: c.maxOrderKrw,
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
