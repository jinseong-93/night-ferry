// 평일 15:40 — 테마 스윙 일일 요약(현금·보유 평가·오늘 청산). 주문은 내지 않습니다.
import { NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { getSwingConfig } from "@/lib/config";
import { KisBroker } from "@/lib/broker/kis";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { addDays, isTradingDay, loadCalendar } from "@/modules/calendar";
import { errorMessage, sendMessage } from "@/modules/notifier";
import { summaryMessage } from "@/modules/swing/messages";
import { closedOn, loadActivePositions } from "@/modules/swing/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  const today = kstDate();
  try {
    const cal = await loadCalendar(addDays(today, -1), addDays(today, 1));
    if (!isTradingDay(today, cal)) return NextResponse.json({ ok: true, skipped: "거래일 아님" });

    const balance = await new KisBroker(getSwingConfig).getBalance();
    const price = new Map(balance.holdings.map((h) => [h.symbol, h.currentPrice]));
    const open = (await loadActivePositions())
      .filter((p) => p.status !== "buying" && p.buyPrice !== null)
      .map((p) => ({ name: p.name, symbol: p.symbol, qty: p.qty, buyPrice: p.buyPrice!, price: price.get(p.symbol) ?? null, holdUntil: p.holdUntil }));
    const closedToday = await closedOn(today);
    // 보유도 청산도 없는 날은 보내지 않습니다. 매일 빈 요약이 오면 정작 중요한 알림이 묻힙니다.
    if (open.length === 0 && closedToday.length === 0) return NextResponse.json({ ok: true, skipped: "보유·청산 없음" });

    await sendMessage(summaryMessage({ cash: balance.cash, open, closedToday }));
    await writeLog("swing_summary", "done", `보유 ${open.length} · 청산 ${closedToday.length}`);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("swing_summary", "error", msg);
    await sendMessage(errorMessage("테마 스윙 요약", msg)).catch(() => undefined);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
