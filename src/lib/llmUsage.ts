// LLM 호출 한 건의 토큰 수와 비용을 llm_usage 에 남깁니다. 비공개 화면의 사용량 표가 읽습니다.
import { db } from "@/lib/db";

/** 응답의 usage 중 쓰는 필드만. SDK 의 Usage 를 그대로 받습니다. */
type UsageLike = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number } | null;
};

/**
 * 100만 토큰당 달러 = 토큰 1개당 마이크로달러. 공식 가격표 기준(2026-10-15 확인).
 * 캐시 쓰기는 5분 캐시라 입력의 1.25배, 캐시 읽기는 0.1배입니다.
 */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5": { input: 5, output: 25 },
};
const WEB_SEARCH_MICRO_USD = 10_000; // 1,000회당 $10

export type UsageRow = {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  webSearches: number;
  costMicroUsd: number | null;
};

export function usageRow(model: string, u: UsageLike): UsageRow {
  const row = {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    webSearches: u.server_tool_use?.web_search_requests ?? 0,
  };
  const p = PRICES[model];
  const cost = p
    ? Math.round(
        row.inputTokens * p.input +
          row.outputTokens * p.output +
          row.cacheWriteTokens * p.input * 1.25 +
          row.cacheReadTokens * p.input * 0.1 +
          row.webSearches * WEB_SEARCH_MICRO_USD,
      )
    : null;
  return { ...row, costMicroUsd: cost };
}

/** 기록 실패가 본 작업(분석·주문 판단)을 죽이지 않도록 삼킵니다. */
export async function recordUsage(purpose: string, model: string, u: UsageLike): Promise<void> {
  try {
    const r = usageRow(model, u);
    await db()`
      insert into llm_usage (purpose, model, input_tokens, output_tokens, cache_write_tokens,
        cache_read_tokens, web_searches, cost_micro_usd)
      values (${purpose}, ${model}, ${r.inputTokens}, ${r.outputTokens}, ${r.cacheWriteTokens},
        ${r.cacheReadTokens}, ${r.webSearches}, ${r.costMicroUsd})
    `;
  } catch (e) {
    console.error("LLM 사용량 기록 실패", e);
  }
}
