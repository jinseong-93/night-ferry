// 텔레그램 웹훅 처리.
//
// ⚠️ 보안이 이 파일의 전부입니다. 봇은 누구나 찾아서 말을 걸 수 있습니다.
//    두 겹으로 막습니다.
//      1. secret token — 텔레그램이 헤더에 실어 보냅니다. 없으면 우리 서버를
//         직접 때린 것이므로 거부합니다
//      2. chat_id — 본인이 아니면 전부 무시합니다
//
//    둘 중 하나만 있어도 뚫립니다. 웹훅 주소가 노출되면 1번이, 봇을 찾으면
//    2번이 필요합니다.
import { db } from "@/lib/db";
import { approve, loadApproval, reject, type Approval } from "@/modules/notifier/approval";
import { decidedMessage } from "@/modules/notifier/messages";
import { answerCallback, clearButtons, ownerChatId, sendMessage } from "@/modules/notifier/telegram";

export type Update = {
  message?: { chat?: { id?: number }; text?: string };
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat?: { id?: number }; message_id?: number };
  };
};

/**
 * 테마 스윙 처리 함수. notifier 가 swing 모듈을 직접 부르지 않도록 라우트가 넣어 줍니다(의존 방향).
 * 넣지 않으면 sw: 버튼과 /swing 명령은 무시됩니다.
 */
export type SwingHandlers = {
  callback: (data: string, today: string) => Promise<{ answer: string; reply: string | null }>;
  command: (cmd: string) => Promise<string | null>;
};

export type HandleResult =
  | { handled: false; why: string }
  | { handled: true; action: string };

const ignored = (why: string): HandleResult => ({ handled: false, why });

/** 시크릿 토큰 검증. 텔레그램이 X-Telegram-Bot-Api-Secret-Token 헤더로 보냅니다. */
export function verifySecret(headerValue: string | null): boolean {
  const expected = process.env["TELEGRAM_WEBHOOK_SECRET"];
  // 시크릿을 설정 안 했으면 통과시키지 않습니다. 열어두는 것보다 막는 쪽입니다.
  if (!expected) return false;
  return headerValue === expected;
}

function chatIdOf(u: Update): string | null {
  const id = u.message?.chat?.id ?? u.callback_query?.message?.chat?.id;
  return id === undefined ? null : String(id);
}

/** 본인 대화인가. */
export function isOwner(u: Update): boolean {
  const id = chatIdOf(u);
  return id !== null && id === ownerChatId();
}

async function setBotEnabled(enabled: boolean): Promise<void> {
  const sql = db();
  await sql`
    insert into bot_settings (id, enabled) values (1, ${enabled})
    on conflict (id) do update set enabled = excluded.enabled, updated_at = now()
  `;
}

async function botEnabled(): Promise<boolean> {
  const sql = db();
  const rows = await sql<{ enabled: boolean }[]>`select enabled from bot_settings where id = 1`;
  return rows[0]?.enabled ?? false;
}

/**
 * 업데이트 하나를 처리합니다.
 *
 * 호출부(API 라우트)가 verifySecret 을 먼저 통과시켜야 합니다.
 * 여기서는 chat_id 를 다시 확인합니다.
 */
export async function handleUpdate(
  u: Update,
  deps: { today: string; onBalance?: () => Promise<string>; swing?: SwingHandlers },
): Promise<HandleResult> {
  if (!isOwner(u)) return ignored("본인 chat_id 가 아닙니다");

  if (u.callback_query?.data?.startsWith("sw:")) {
    if (!deps.swing) {
      await answerCallback(u.callback_query.id);
      return ignored("테마 스윙 처리 함수 없음");
    }
    const r = await deps.swing.callback(u.callback_query.data, deps.today);
    await answerCallback(u.callback_query.id, r.answer);
    if (r.reply) await sendMessage(r.reply);
    return { handled: true, action: `swing:${r.answer}` };
  }
  if (u.callback_query) return handleCallback(u.callback_query, deps.today);
  if (u.message?.text) return handleCommand(u.message.text.trim(), deps);
  return ignored("처리 대상이 아닌 업데이트");
}

async function handleCallback(
  cb: NonNullable<Update["callback_query"]>,
  today: string,
): Promise<HandleResult> {
  const data = cb.data ?? "";
  if (!data.startsWith("ap:")) {
    await answerCallback(cb.id);
    return ignored(`알 수 없는 버튼: ${data}`);
  }

  let result: Approval | null = null;
  let kind: "approved" | "rejected" = "approved";

  if (data === "ap:all") {
    result = await approve(today);
  } else if (data === "ap:none") {
    result = await reject(today);
    kind = "rejected";
  } else if (data.startsWith("ap:one:")) {
    result = await approve(today, [data.slice("ap:one:".length)]);
  }

  if (!result) {
    // 이미 눌렀거나 대상이 없습니다. 버튼을 두 번 눌러도 한 번만 반영됩니다.
    await answerCallback(cb.id, "이미 처리된 건입니다");
    return ignored("이미 결정됨");
  }

  const picked = new Set(result.approved ?? []);
  const chosen = result.candidates.filter((c) => picked.has(c.symbol));

  await answerCallback(cb.id, kind === "rejected" ? "오늘 쉽니다" : "승인했습니다");
  if (cb.message?.message_id) {
    // 원래 메시지(후보·이유)는 남기고 버튼만 지웁니다. 두 번 눌러도 approve 가 한 번만 반영하므로
    // 버튼 지우기가 실패해도 결과 메시지는 보냅니다.
    await clearButtons(cb.message.message_id).catch((e) => console.error("버튼 지우기 실패", e));
  }
  await sendMessage(decidedMessage(kind, chosen));
  return { handled: true, action: `${kind}:${chosen.length}` };
}

async function handleCommand(
  text: string,
  deps: { onBalance?: () => Promise<string>; swing?: SwingHandlers },
): Promise<HandleResult> {
  const cmd = text.split(/\s+/)[0]?.toLowerCase() ?? "";

  if (cmd.startsWith("/swing") && deps.swing) {
    const reply = await deps.swing.command(cmd);
    if (reply === null) return ignored(`알 수 없는 명령: ${cmd}`);
    await sendMessage(reply);
    return { handled: true, action: cmd.slice(1) };
  }

  switch (cmd) {
    case "/start":
      await setBotEnabled(true);
      await sendMessage("✅ 자동매매를 켰습니다.");
      return { handled: true, action: "start" };

    case "/stop":
      await setBotEnabled(false);
      await sendMessage("🛑 자동매매를 껐습니다.\n\n이미 보유 중인 종목은 다음 날 청산됩니다.");
      return { handled: true, action: "stop" };

    case "/status": {
      const on = await botEnabled();
      await sendMessage(`자동매매: ${on ? "켜짐" : "꺼짐"}`);
      return { handled: true, action: "status" };
    }

    case "/balance": {
      if (!deps.onBalance) {
        await sendMessage("잔고 조회를 사용할 수 없습니다.");
        return ignored("onBalance 미제공");
      }
      try {
        await sendMessage(await deps.onBalance());
      } catch (e) {
        await sendMessage(`❗ 잔고 조회 실패\n\n${e instanceof Error ? e.message : String(e)}`);
      }
      return { handled: true, action: "balance" };
    }

    case "/help":
      await sendMessage(
        ["밤배 명령", "", "/start   자동매매 켜기", "/stop    자동매매 끄기",
         "/status  현재 상태", "/balance 잔고 조회", "",
         "/swing         테마 스윙 상태", "/swing_pause   테마 스윙 신규 매수 멈춤", "/swing_resume  다시 켜기"].join("\n"),
      );
      return { handled: true, action: "help" };

    default:
      return ignored(`알 수 없는 명령: ${cmd}`);
  }
}

/** 후보 메시지를 보내고 message_id 를 돌려줍니다. */
export { loadApproval };
