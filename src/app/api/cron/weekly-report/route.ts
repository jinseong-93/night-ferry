// 매주 금요일 — 주간 실전 점검 리포트(D1 실거래·슬리피지·규칙 채점·테마 스윙·멈추는 기준). 조회만 합니다.
import { after, NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { addDays } from "@/modules/calendar";
import { errorMessage, sendMessage } from "@/modules/notifier";
import { firstScoredDay, loadD1Trades, loadScoredCandidates, loadSwingClosed, loadSwingShadows } from "@/modules/report/data";
import { weeklyMessage } from "@/modules/report/weekly";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;
  // 건너뛴 테마 추천마다 일봉을 받아 30초를 넘길 수 있어 먼저 접수로 답합니다(docs/troubleshooting/2026-10-07-cron-30초-타임아웃.md).
  after(() => run().then(() => undefined));
  return NextResponse.json({ ok: true, accepted: true }, { status: 202 });
}

async function run(): Promise<void> {
  const today = kstDate();
  const weekStart = addDays(today, -6);
  try {
    const d1All = await loadD1Trades();
    const scoreSince = (await firstScoredDay()) ?? today;
    const swingClosed = await loadSwingClosed();
    const text = weeklyMessage({
      weekLabel: `${weekStart.slice(5)}~${today.slice(5)}`,
      d1All,
      d1Week: d1All.filter((t) => t.buyDay >= weekStart),
      scores: await loadScoredCandidates(scoreSince),
      scoreSince,
      swingClosed,
      swingWeek: swingClosed.filter((c) => c.soldDay >= weekStart),
      shadows: await loadSwingShadows(today),
    });
    await sendMessage(text);
    await writeLog("weekly_report", "done", `D1 ${d1All.length}건 · 테마 ${swingClosed.length}건`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("weekly_report", "error", msg);
    await sendMessage(errorMessage("주간 리포트", msg)).catch(() => undefined);
  }
}
