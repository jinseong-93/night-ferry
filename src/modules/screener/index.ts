// 1차 수급 스크리닝. 후보와 지표를 전부 DB에 저장합니다.
//
// 규칙은 실시간 경로와 백테스트가 함께 씁니다(rules.ts). 이게 핵심입니다.
// 규칙이 두 벌이면 백테스트가 전략을 검증하지 못합니다.
//
// 기준값은 docs/DECISIONS.md D1 이며 실제 값은 DB(strategy_params)에 둡니다.
// ⚠️ KIS 실시간 어댑터(kisAdapter.ts)는 미검증입니다. 작성일이 추석 휴장일이라
//    실제 응답을 확인하지 못했습니다. 거래일에 검증하세요.
export { prevDayMap, toScreenInputs, type StockMeta } from "@/modules/screener/backtestAdapter";
export { DEFAULT_PARAMS, loadParams, saveParams, type ScreenParams } from "@/modules/screener/params";
export {
  assignTradeValueRank,
  BASE_RULE_NAMES,
  computeMetrics,
  passesBase,
  RULE_NAMES,
  screenDay,
  screenOne,
  type ScreenOptions,
} from "@/modules/screener/rules";
export {
  fillOpens,
  loadPastOutcomes,
  pendingOutcomes,
  recordScreenDay,
  saveOutcomes,
  type OutcomeRow,
} from "@/modules/screener/outcomes";
export {
  runLiveScreen,
  type LiveCandidate,
  type LiveScreenResult,
} from "@/modules/screener/live";
export {
  EXCLUDE_TARGETS,
  fetchDayQuote,
  waitForSettledClose,
  fetchTradeValueRank,
  toScreenInput,
  type DayQuote,
  type SettleResult,
  type RankedStock,
} from "@/modules/screener/kisAdapter";
export {
  loadExclusionStats,
  loadFunnel,
  saveCandidates,
  type CandidateStage,
  type FunnelDay,
} from "@/modules/screener/store";
export type { ScreenInput, ScreenMetrics, ScreenResult } from "@/modules/screener/types";
