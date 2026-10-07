// 평일 08:00 — 테마 스윙 분석과 추천 발송. 주문은 내지 않습니다(docs/THEME_PLAN.md).
//
// 상태 기반이라 두 번 불려도 한 번만 보냅니다. 스케줄러가 밀려도 09:50 전이면 보냅니다.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { addDays, loadCalendar } from "@/modules/calendar";
import { errorMessage, sendMessage } from "@/modules/notifier";
import { runSwingBrief } from "@/modules/swing/brief";

export const dynamic = "force-dynamic";
// LLM 호출과 종목별 일봉 조회가 있어 넉넉히 잡습니다(Hobby 최대 300초).
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  const today = kstDate();
  try {
    // 보유 거래일 계산에 과거 3주가 필요합니다.
    const cal = await loadCalendar(addDays(today, -21), addDays(today, 14));
    const r = await runSwingBrief({ today, calendar: cal });
    await writeLog("swing_brief", r.ran ? "done" : "skipped", r.why);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("swing_brief", "error", msg);
    await sendMessage(errorMessage("테마 스윙 분석", msg)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
