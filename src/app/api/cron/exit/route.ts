// 08:30~09:00 — 어제 산 것을 시초가에 전량 매도합니다 (D2 확정).
//
// 09:00 이후에 돌리면 이미 늦습니다. 동시호가 접수 시간에 넣어야
// 시초가로 체결됩니다. 스케줄러를 08:40 정도에 맞추세요.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { KisBroker } from "@/lib/broker/kis";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { loadCalendar } from "@/modules/calendar";
import { errorMessage, orderResultMessage, sendMessage } from "@/modules/notifier";
import { runExitCycle } from "@/modules/trading";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  const today = kstDate();

  try {
    // 직전 거래일을 거슬러 찾으므로 과거 쪽으로 넉넉히 읽습니다(연휴 대비).
    const cal = await loadCalendar(kstDate(new Date(Date.now() - 21 * 86_400_000)), today);
    const r = await runExitCycle({ broker: new KisBroker(), calendar: cal });

    if (!r.ran) {
      await writeLog("cron_exit", "skipped", r.why ?? "");
      return NextResponse.json({ ok: true, skipped: r.why });
    }

    await sendMessage(orderResultMessage("🌅 시초가 매도", r.outcomes));
    return NextResponse.json({ ok: true, outcomes: r.outcomes });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("cron_exit", "error", msg);
    await sendMessage(errorMessage("매도", msg)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
