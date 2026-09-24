// 뉴스·공시 수집과 사유 분석. LLM 출력은 데이터일 뿐 주문에 연결하지 않습니다.
//
// 지금 있는 것: DART 공시 수집과 제목 기반 사유 분류(LLM 없음).
// 없는 것: 네이버 뉴스 수집, LLM 사유 분석. docs/DECISIONS.md D7.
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
