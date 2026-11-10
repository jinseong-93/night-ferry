// 평일 아침(KST) — 미국 관찰 탭 배치. S&P500 을 훑어 이평선 눌림목 모양인 종목을 저장합니다. 주문은 없습니다.
//
// 한 번에 못 끝내면 진행 위치를 남기고, 다음 호출이 이어 갑니다(스케줄러에 15분 간격으로 두 번 등록).
// 같은 기준일이 끝났으면 아무것도 하지 않아 여러 번 불려도 안전합니다.
import { after, NextResponse, type NextRequest } from "next/server";
import { requireCronSecret } from "@/app/api/cron/_auth";
import { writeLog } from "@/lib/db";
import { errorMessage, sendMessage } from "@/modules/notifier";
import { runUsScan } from "@/modules/usScan/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;
  // cron-job.org 는 30초 안에 답이 없으면 실패로 적어서, 먼저 "접수"로 답하고 본문은 응답 뒤에 돌립니다.
  const started = Date.now();
  after(() => run(started + 240_000));
  return NextResponse.json({ ok: true, accepted: true }, { status: 202 });
}

async function run(deadline: number): Promise<void> {
  try {
    const r = await runUsScan(deadline);
    await writeLog("us_scan", r.status, `${r.usDay ?? "-"} · 조회 ${r.scanned} · 관찰 ${r.hits} · 실패 ${r.failed}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("us_scan", "error", msg).catch(() => undefined);
    await sendMessage(errorMessage("미국 관찰 스캔", msg)).catch(() => undefined);
  }
}
