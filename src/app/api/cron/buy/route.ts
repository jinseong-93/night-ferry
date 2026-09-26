// 15:40~16:00 — 승인된 종목을 시간외 종가로 삽니다.
//
// 승인이 없으면 아무것도 하지 않습니다. 기본값이 "안 사는 쪽"입니다.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { KisBroker } from "@/lib/broker/kis";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { loadCalendar } from "@/modules/calendar";
import { approvedCandidates, errorMessage, loadApproval, orderResultMessage, sendMessage } from "@/modules/notifier";
import { runBuyCycle } from "@/modules/trading";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** D3 확정값. 100만원이면 종목당 50만원입니다. */
const SLOTS = 2;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  const today = kstDate();

  try {
    const approval = await loadApproval(today);
    if (!approval || approval.status !== "approved") {
      const why = approval ? `승인 상태가 ${approval.status} 입니다` : "오늘 후보가 없습니다";
      await writeLog("cron_buy", "skipped", why);
      return NextResponse.json({ ok: true, skipped: why });
    }

    const picked = await approvedCandidates(today);
    const cal = await loadCalendar(today, today);

    const r = await runBuyCycle({
      broker: new KisBroker(),
      approved: picked.map((c) => ({
        symbol: c.symbol, name: c.name, market: c.market, close: c.close, reason: c.reason,
      })),
      calendar: cal,
      slots: SLOTS,
    });

    if (!r.ran) {
      await writeLog("cron_buy", "skipped", r.why ?? "");
      return NextResponse.json({ ok: true, skipped: r.why });
    }

    const nameOf = new Map(picked.map((c) => [c.symbol, c.name]));
    await sendMessage(orderResultMessage("🛒 매수 주문", r.outcomes, (s) => nameOf.get(s)));
    return NextResponse.json({ ok: true, outcomes: r.outcomes });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("cron_buy", "error", msg);
    await sendMessage(errorMessage("매수", msg)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
