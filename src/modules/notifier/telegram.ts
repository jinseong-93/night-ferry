// 텔레그램 API 저수준 클라이언트.
//
// 보내기와 받기를 여기서만 합니다. 판단은 하지 않습니다.
const API = "https://api.telegram.org";

export class TelegramError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(`텔레그램 ${code}: ${message}`);
    this.name = "TelegramError";
    this.code = code;
  }
}

function token(): string {
  const t = process.env["TELEGRAM_BOT_TOKEN"];
  if (!t) throw new Error("TELEGRAM_BOT_TOKEN 환경변수가 설정되지 않았습니다.");
  return t;
}

/** 본인 chat_id. 이 값과 다른 요청은 전부 무시합니다. */
export function ownerChatId(): string {
  const c = process.env["TELEGRAM_CHAT_ID"];
  if (!c) throw new Error("TELEGRAM_CHAT_ID 환경변수가 설정되지 않았습니다.");
  return c;
}

async function call<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${API}/bot${token()}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: T;
    description?: string;
    error_code?: number;
  };
  if (!data.ok) {
    throw new TelegramError(data.description ?? "알 수 없는 오류", data.error_code ?? res.status);
  }
  return data.result as T;
}

/** 인라인 버튼 한 줄. text 는 보이는 글자, data 는 눌렀을 때 우리가 받는 값입니다. */
export type Button = { text: string; data: string };

export type SendOptions = {
  /** 버튼을 줄 단위로 넣습니다. */
  buttons?: Button[][];
  /** 본인 외 다른 chat 에 보낼 때만 씁니다. 평소엔 쓰지 마세요. */
  chatId?: string;
};

export async function sendMessage(text: string, opts: SendOptions = {}): Promise<number> {
  const body: Record<string, unknown> = {
    chat_id: opts.chatId ?? ownerChatId(),
    text,
    // 마크다운을 쓰지 않습니다. 종목명에 특수문자가 있으면 파싱이 깨집니다.
    disable_web_page_preview: true,
  };
  if (opts.buttons) {
    body.reply_markup = {
      inline_keyboard: opts.buttons.map((row) =>
        row.map((b) => ({ text: b.text, callback_data: b.data })),
      ),
    };
  }
  const r = await call<{ message_id: number }>("sendMessage", body);
  return r.message_id;
}

/** 버튼을 눌렀을 때 텔레그램이 기다리는 응답. 안 보내면 버튼이 계속 로딩 상태가 됩니다. */
export async function answerCallback(callbackQueryId: string, text?: string): Promise<void> {
  await call("answerCallbackQuery", { callback_query_id: callbackQueryId, text });
}

/**
 * 이미 보낸 메시지의 버튼만 지웁니다. 본문(후보·이유)은 그대로 남깁니다.
 * 승인 뒤 두 번 누르는 것을 막을 때 씁니다. 예전에는 본문까지 바꿔서 후보 내용이 사라졌습니다(2026-10-20).
 */
export async function clearButtons(messageId: number, opts: { chatId?: string } = {}): Promise<void> {
  await call("editMessageReplyMarkup", {
    chat_id: opts.chatId ?? ownerChatId(),
    message_id: messageId,
    reply_markup: { inline_keyboard: [] },
  });
}

/** 웹훅을 겁니다. 배포 후 한 번만 하면 됩니다. */
export async function setWebhook(url: string, secret: string): Promise<void> {
  await call("setWebhook", {
    url,
    secret_token: secret,
    // 우리가 쓰는 것만 받습니다.
    allowed_updates: ["message", "callback_query"],
  });
}

export async function deleteWebhook(): Promise<void> {
  await call("deleteWebhook", {});
}

export type WebhookInfo = { url: string; pending_update_count: number; last_error_message?: string };
export async function getWebhookInfo(): Promise<WebhookInfo> {
  return call<WebhookInfo>("getWebhookInfo", {});
}
