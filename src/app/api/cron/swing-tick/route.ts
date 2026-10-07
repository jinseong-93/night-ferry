// 평일 09:00~15:25, 5분마다 — 테마 스윙 매수·체결 확인·스톱·감시·목표가 알림·시간 청산(docs/THEME_PLAN.md).
//
// 상태 기반이라 호출이 밀리거나 두 번 와도 안전합니다. 할 일이 없으면 주문 없이 끝납니다.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { addDays, loadCalendar } from "@/modules/calendar";
import { errorMessage, sendMessage } from "@/modules/notifier";
import { runSwingTick } from "@/modules/swing/cycle";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  const today = kstDate();
  try {
    // 시간 청산일(매수일 포함 5거래일)을 세려면 앞으로 2~3주가 필요합니다.
    const cal = await loadCalendar(addDays(today, -7), addDays(today, 21));
    const r = await runSwingTick({ today, calendar: cal });
    // 할 일 없는 회차는 로그를 남기지 않습니다. 하루 70여 번이라 run_logs 가 묻힙니다.
    if (r.ran) await writeLog("swing_tick", "done", r.why);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("swing_tick", "error", msg);
    await sendMessage(errorMessage("테마 스윙 장중", msg)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
