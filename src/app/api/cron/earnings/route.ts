// 미국 추적 기업의 실적 발표일 갱신. D6.
//
// 한 번에 몇 개씩만 돌려가며 채웁니다(상태 기반). 25개를 한 번에 조회하면
// 웹 검색이 얕아지고 실행이 길어집니다. 매일 돌리면 사나흘에 한 바퀴입니다.
//
// 장 시간과 무관하므로 아무 때나 돌려도 됩니다. 스크리닝 창을 피해 잡으세요.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import {
  fetchEarningsDates, loadCalendar, saveEarningsDate, saveEvents,
  stalestCompanies, toEarningsEvents, TRACKED_COMPANIES,
} from "@/modules/calendar";
import { errorMessage, sendMessage } from "@/modules/notifier";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 한 번에 조회할 기업 수.
 *
 * 실측으로 3개에 84초 걸립니다. maxDuration 300초 안에 들어와야 하므로
 * 5개로 잡았습니다. 25개를 닷새에 한 바퀴 돕니다 — 실적일은 자주 바뀌지 않아
 * 이 주기로 충분합니다.
 */
const BATCH = 5;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  const today = kstDate();

  try {
    const tickers = await stalestCompanies(BATCH);
    if (tickers.length === 0) {
      return NextResponse.json({ ok: true, skipped: "추적 기업이 없습니다" });
    }

    const results = await fetchEarningsDates(tickers, today);

    // 조회한 기업은 전부 updated_at 을 올립니다. 못 찾은 기업이 계속
    // 맨 앞에 남아 같은 것만 반복 조회하는 것을 막습니다.
    const found = new Map(results.map((r) => [r.ticker, r.date]));
    for (const t of tickers) {
      const d = found.get(t);
      await saveEarningsDate(t, d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    }

    // 이벤트로도 넣습니다. 중요도 2 라 전면 쉼이 아니라 섹터 경고입니다.
    const events = toEarningsEvents(results, TRACKED_COMPANIES, today);
    const cal = await loadCalendar(today, kstDate(new Date(Date.now() + 180 * 86_400_000)));
    const saved = await saveEvents(events, cal);

    const msg = `기업 ${tickers.length}개 조회, 날짜 확인 ${events.length}건, 이벤트 ${saved}건 저장`;
    await writeLog("cron_earnings", "done", msg);
    return NextResponse.json({ ok: true, checked: tickers, found: events.length, saved });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    await writeLog("cron_earnings", "error", detail);
    await sendMessage(errorMessage("실적 일정 갱신", detail)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: detail }, { status: 500 });
  }
}
