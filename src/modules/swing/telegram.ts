// 테마 스윙의 텔레그램 버튼·명령 처리. notifier 웹훅이 sw: 버튼과 /swing 명령을 여기로 넘깁니다.
//
// 본인 확인(secret token·chat_id)은 notifier 가 먼저 합니다. 여기까지 왔으면 본인입니다.
// 버튼은 상태만 바꿉니다. 주문은 매수 사이클이 상태를 보고 냅니다(웹훅이 주문하지 않음).
import { pickDecidedText } from "@/modules/swing/messages";
import { openPositions, requestSell, respondPick, setSwingPaused, swingPaused } from "@/modules/swing/store";

/** 버튼 처리. 콜백에 띄울 짧은 문구와, 대화에 남길 문구(없으면 null)를 돌려줍니다. */
export async function handleSwingCallback(data: string, today: string): Promise<{ answer: string; reply: string | null }> {
  // 목표가 알림의 [지금 팔기]. 보유 중일 때만 청산 요청으로 바뀌고, 매도는 다음 5분 회차가 냅니다.
  const sell = /^sw:sell:(\d+)$/.exec(data);
  if (sell) {
    const r = await requestSell(Number(sell[1]), "target");
    if (!r) return { answer: "이미 처리됐거나 보유 중이 아닙니다", reply: null };
    return { answer: "매도 요청", reply: `📤 ${r.name} (${r.symbol}) 매도를 요청했습니다. 5분 안에 시장가로 팝니다.` };
  }
  const m = /^sw:(buy|skip):(\d+)$/.exec(data);
  if (!m) return { answer: "알 수 없는 버튼", reply: null };
  const kind = m[1] === "buy" ? "approved" : "skipped";
  const pick = await respondPick(Number(m[2]), today, kind);
  // 오늘 추천이 아니거나 이미 응답했으면 바뀌지 않습니다. 두 번 눌러도 한 번만 반영됩니다.
  if (!pick) return { answer: "이미 처리됐거나 오늘 추천이 아닙니다", reply: null };
  return { answer: kind === "approved" ? "매수 승인" : "건너뜀", reply: pickDecidedText(pick, kind) };
}

/** /swing 으로 시작하는 명령. 처리하지 않는 명령이면 null. */
export async function handleSwingCommand(cmd: string): Promise<string | null> {
  if (cmd === "/swing_resume") {
    await setSwingPaused(false, null);
    return "▶️ 테마 스윙 신규 매수를 다시 켰습니다.";
  }
  if (cmd === "/swing_pause") {
    await setSwingPaused(true, "본인이 /swing_pause 로 멈춤");
    return "⏸ 테마 스윙 신규 매수를 멈췄습니다. 보유 종목의 손절·시간 청산은 계속됩니다.";
  }
  if (cmd === "/swing") {
    const s = await swingPaused();
    const open = await openPositions();
    const lines = [`테마 스윙: ${s.paused ? `정지 (${s.reason ?? ""})` : "켜짐"}`, `보유 ${open.length}종목`];
    for (const p of open) lines.push(`- ${p.name} (${p.symbol}) ${p.status} ${p.qty}주${p.buyPrice ? ` @ ${p.buyPrice.toLocaleString()}원` : ""}`);
    return lines.join("\n");
  }
  return null;
}
