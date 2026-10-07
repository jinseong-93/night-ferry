// KIS 토큰 캐시가 계좌별로 나뉘는지. 섞이면 테마 계좌 토큰이 D1 토큰을 덮어씁니다.
import { afterEach, describe, expect, it, vi } from "vitest";

const queried: unknown[] = [];
vi.mock("@/lib/db", () => ({
  // 태그드 템플릿으로 불립니다. 넘어온 값(캐시 키)만 기록하고, 남은 기간이 넉넉한 토큰을 돌려줍니다.
  db: () => (_s: TemplateStringsArray, ...vals: unknown[]) => {
    queried.push(vals[0]);
    return Promise.resolve([{ access_token: `tok-${String(vals[0])}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() }]);
  },
}));

afterEach(() => {
  queried.length = 0;
  vi.unstubAllGlobals();
});

describe("kisRequest 토큰 캐시", () => {
  it("계좌의 tokenKey 로 캐시를 찾고, 그 계좌의 키로 부른다", async () => {
    const headers: Record<string, string>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: { headers: Record<string, string> }) => {
      headers.push(init.headers);
      return new Response(JSON.stringify({ rt_cd: "0" }), { status: 200 });
    }));
    const { kisRequest } = await import("@/lib/kis/client");
    const account = { mode: "real" as const, appKey: "swing-key", appSecret: "swing-secret", accountNo: "1", accountProduct: "01", tokenKey: "swing-real" };
    await kisRequest({ method: "GET", path: "/x", trId: "T", account });
    expect(queried).toEqual(["swing-real"]);
    expect(headers[0]!["appkey"]).toBe("swing-key");
    expect(headers[0]!["authorization"]).toBe("Bearer tok-swing-real");
  });
});
