// LLM 사용량 비용 계산 테스트.
import { describe, expect, it } from "vitest";
import { usageRow } from "./llmUsage";

describe("usageRow", () => {
  it("입력·출력·캐시·검색을 마이크로달러로 더합니다", () => {
    const r = usageRow("claude-opus-5", {
      input_tokens: 10_000, output_tokens: 2_000,
      cache_creation_input_tokens: 1_000, cache_read_input_tokens: 1_000,
      server_tool_use: { web_search_requests: 3 },
    });
    // 50,000 + 50,000 + 6,250 + 500 + 30,000
    expect(r.costMicroUsd).toBe(136_750);
    expect(r.webSearches).toBe(3);
  });

  it("캐시·검색 필드가 null 이면 0 으로 봅니다", () => {
    const r = usageRow("claude-opus-5", {
      input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null, server_tool_use: null,
    });
    expect(r).toMatchObject({ cacheWriteTokens: 0, cacheReadTokens: 0, webSearches: 0, costMicroUsd: 30 });
  });

  it("단가를 모르는 모델은 비용을 null 로 둡니다", () => {
    expect(usageRow("claude-unknown", { input_tokens: 5, output_tokens: 5 }).costMicroUsd).toBeNull();
  });
});
