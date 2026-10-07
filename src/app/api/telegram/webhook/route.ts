// 텔레그램 웹훅. 버튼 클릭과 명령이 여기로 들어옵니다.
//
// ⚠️ 이 엔드포인트는 인터넷에 열려 있습니다. 보안은 handleUpdate 가 아니라
//    여기서 먼저 막아야 합니다. secret token 이 없으면 본문을 읽지도 않습니다.
import { NextResponse, type NextRequest } from "next/server";
import { KisBroker } from "@/lib/broker/kis";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import { balanceMessage, handleUpdate, verifySecret, type Update } from "@/modules/notifier";
import { handleSwingCallback, handleSwingCommand } from "@/modules/swing/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  // 1차 방어: 텔레그램이 보낸 것이 맞는가
  if (!verifySecret(req.headers.get("x-telegram-bot-api-secret-token"))) {
    // 무엇이 틀렸는지 알려주지 않습니다.
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let update: Update;
  try {
    update = (await req.json()) as Update;
  } catch {
    return NextResponse.json({ ok: true }); // 재전송을 막기 위해 200
  }

  try {
    // 2차 방어(chat_id)는 handleUpdate 안에서 합니다.
    const r = await handleUpdate(update, {
      today: kstDate(),
      onBalance: async () => {
        const b = await new KisBroker().getBalance();
        return balanceMessage(b.cash, b.holdings);
      },
      swing: { callback: handleSwingCallback, command: handleSwingCommand },
    });
    if (!r.handled) await writeLog("telegram", "skipped", r.why);
    else await writeLog("telegram", "done", r.action);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeLog("telegram", "error", msg);
  }

  // 텔레그램은 200 이 아니면 계속 재전송합니다. 처리 실패해도 200 을 줍니다.
  return NextResponse.json({ ok: true });
}
