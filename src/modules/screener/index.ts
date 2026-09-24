// 1차 수급 스크리닝. 후보와 지표를 전부 DB에 저장합니다.
//
// 규칙은 실시간 경로와 백테스트가 함께 씁니다(rules.ts). 이게 핵심입니다.
// 규칙이 두 벌이면 백테스트가 전략을 검증하지 못합니다.
//
// 기준값은 docs/DECISIONS.md D1 이며 실제 값은 DB(strategy_params)에 둡니다.
// 아직 없는 것: KIS 실시간 어댑터(거래량순위 API), 후보 DB 저장.
export { prevDayMap, toScreenInputs, type StockMeta } from "@/modules/screener/backtestAdapter";
export { DEFAULT_PARAMS, loadParams, saveParams, type ScreenParams } from "@/modules/screener/params";
export {
  assignTradeValueRank,
  computeMetrics,
  RULE_NAMES,
  screenDay,
  screenOne,
  type ScreenOptions,
} from "@/modules/screener/rules";
export type { ScreenInput, ScreenMetrics, ScreenResult } from "@/modules/screener/types";
