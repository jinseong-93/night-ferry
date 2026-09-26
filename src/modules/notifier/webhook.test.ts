import { beforeEach, describe, expect, it } from "vitest";
import { isOwner, verifySecret, type Update } from "@/modules/notifier/webhook";

beforeEach(() => {
  process.env.TELEGRAM_CHAT_ID = "7736382929";
  process.env.TELEGRAM_WEBHOOK_SECRET = "s3cr3t";
});

describe("verifySecret — 첫 번째 방어선", () => {
  it("일치하면 통과", () => {
    expect(verifySecret("s3cr3t")).toBe(true);
  });

  it("틀리면 막는다", () => {
    expect(verifySecret("wrong")).toBe(false);
  });

  it("헤더가 없으면 막는다", () => {
    expect(verifySecret(null)).toBe(false);
  });

  it("시크릿을 설정 안 했으면 전부 막는다", () => {
    // 열어두는 것보다 막는 쪽입니다. 설정 누락이 보안 구멍이 되면 안 됩니다.
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    expect(verifySecret("아무거나")).toBe(false);
    expect(verifySecret(null)).toBe(false);
  });
});

describe("isOwner — 두 번째 방어선", () => {
  const msg = (id: number): Update => ({ message: { chat: { id }, text: "안녕" } });
  const cb = (id: number): Update => ({
    callback_query: { id: "1", data: "ap:all", message: { chat: { id }, message_id: 9 } },
  });

  it("본인 메시지는 통과", () => {
    expect(isOwner(msg(7736382929))).toBe(true);
  });

  it("남의 메시지는 막는다", () => {
    // 봇은 누구나 찾아서 말을 걸 수 있습니다.
    expect(isOwner(msg(99999))).toBe(false);
  });

  it("버튼 응답도 본인 것만 통과", () => {
    expect(isOwner(cb(7736382929))).toBe(true);
    expect(isOwner(cb(99999))).toBe(false);
  });

  it("chat 정보가 없으면 막는다", () => {
    expect(isOwner({})).toBe(false);
    expect(isOwner({ message: {} })).toBe(false);
  });

  it("숫자와 문자열 chat_id 를 같게 본다", () => {
    // 텔레그램은 숫자로, 환경변수는 문자열로 옵니다.
    expect(isOwner(msg(7736382929))).toBe(true);
  });
});
