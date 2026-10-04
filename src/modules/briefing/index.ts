// 뉴스·공시 수집과 사유 분석.
//
// **LLM 출력은 데이터일 뿐입니다.** 주문 여부는 trading 모듈의 규칙이 결정하고,
// 사유는 텔레그램 메시지에 실려 본인이 판단합니다(CLAUDE.md 안전 규칙 1).
// 기사 본문이 프롬프트에 들어가므로 프롬프트 인젝션을 전제합니다.
export {
  DartError,
  doneDays,
  fetchDisclosures,
  loadDisclosureTitles,
  markDay,
  saveDisclosures,
  type Disclosure,
} from "@/modules/briefing/dart";
export { classifyReason, type ReasonKind, type ReasonResult } from "@/modules/briefing/reason";
export {
  analyzeReason, buildPrompt, RationaleSchema, REASON_KINDS,
  type AnalyzeInput, type Rationale,
} from "@/modules/briefing/analyze";
export { clean, fetchNews, NaverError, toKstDay, type NewsItem } from "@/modules/briefing/naver";
export { loadSelections, saveNews, saveSelections, type Selection } from "@/modules/briefing/store";
