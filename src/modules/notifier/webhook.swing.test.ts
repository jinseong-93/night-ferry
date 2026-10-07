// 테마 스윙 버튼·명령이 본인 확인을 먼저 거치고, 주입된 처리 함수로만 가는지.
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: string[] = [];
vi.mock("@/modules/notifier/telegram", () => ({
  ownerChatId: () => process.env["TELEGRAM_CHAT_ID"],
  answerCallback: vi.fn(async () => {}),
  sendMessage: vi.fn(async (t: string) => { sent.push(t); return 1; }),
  editMessage: vi.fn(async () => {}),
}));
vi.mock("@/lib/db", () => ({ db: () => { throw new Error("DB 를 부르면 안 됩니다"); } }));

beforeEach(() => {
  sent.length = 0;
  process.env["TELEGRAM_CHAT_ID"] = "7736382929";
});

const swing = () => ({
  callback: vi.fn(async () => ({ answer: "매수 승인", reply: "✅ 승인" })),
  command: vi.fn(async (c: string) => (c === "/swing" ? "상태" : null)),
});
const cb = (chat: number, data: string) => ({ callback_query: { id: "1", data, message: { chat: { id: chat }, message_id: 9 } } });

describe("테마 스윙 웹훅", () => {
  it("남의 버튼은 처리 함수까지 가지 않는다", async () => {
    const { handleUpdate } = await import("@/modules/notifier/webhook");
    const h = swing();
    const r = await handleUpdate(cb(99999, "sw:buy:1"), { today: "2026-10-08", swing: h });
    expect(r.handled).toBe(false);
    expect(h.callback).not.toHaveBeenCalled();
  });

  it("본인 sw: 버튼은 처리 함수로 넘기고 답을 대화에 남긴다", async () => {
    const { handleUpdate } = await import("@/modules/notifier/webhook");
    const h = swing();
    const r = await handleUpdate(cb(7736382929, "sw:buy:1"), { today: "2026-10-08", swing: h });
    expect(h.callback).toHaveBeenCalledWith("sw:buy:1", "2026-10-08");
    expect(r).toEqual({ handled: true, action: "swing:매수 승인" });
    expect(sent).toEqual(["✅ 승인"]);
  });

  it("처리 함수가 없으면 sw: 버튼을 무시한다 (D1 승인으로 새지 않음)", async () => {
    const { handleUpdate } = await import("@/modules/notifier/webhook");
    const r = await handleUpdate(cb(7736382929, "sw:buy:1"), { today: "2026-10-08" });
    expect(r.handled).toBe(false);
  });

  it("/swing 명령은 처리 함수로, 모르는 /swing_x 는 무시", async () => {
    const { handleUpdate } = await import("@/modules/notifier/webhook");
    const h = swing();
    const msg = (text: string) => ({ message: { chat: { id: 7736382929 }, text } });
    expect((await handleUpdate(msg("/swing"), { today: "d", swing: h })).handled).toBe(true);
    expect(sent).toEqual(["상태"]);
    expect((await handleUpdate(msg("/swing_x"), { today: "d", swing: h })).handled).toBe(false);
  });
});
