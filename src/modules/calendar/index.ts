// 한·미 경제 일정 수집·저장·조회. 다른 모듈을 알지 않습니다.
//
// 있는 것: 거래일 판정, 타임존 변환, 경제 이벤트 판정, 만기일 규칙, 2026년 시드,
//          이벤트 커버리지 게이트, 미국 실적 배치(D6 추적 기업 25개).
// 없는 것: 2027년 이후 매크로 일정 시드. 커버리지 게이트가 그때 매수를 멈춥니다.
//          국내 실적 예정일 — 대부분 미리 공시되지 않아 실효성이 낮습니다.
export { addDays, fromCompact, toCompact } from "@/modules/calendar/date";
export {
  affectedKrxDay,
  decidePause,
  holdingWindow,
  isInHoldingWindow,
  sectorWarnings,
  type Importance,
  type MarketEvent,
  type PauseDecision,
} from "@/modules/calendar/events";
export {
  isKrQuadWitching,
  krOptionExpiry,
  nthWeekdayOfMonth,
  quadWitchingEvents,
  usOptionExpiry,
} from "@/modules/calendar/expiry";
export { fetchCalendar, saveCalendar, syncCalendar, type CalendarDay } from "@/modules/calendar/holidays";
export { SEED_2026, seedEvents } from "@/modules/calendar/seed2026";
export { loadCalendar, loadEvents, saveEarningsDate, saveEvents, saveTrackedCompanies, stalestCompanies } from "@/modules/calendar/store";
export { loadEventCoverage, saveEventCoverage } from "@/modules/calendar/coverage";
export { fetchEarningsDates, toEarningsEvents, type EarningsResult } from "@/modules/calendar/earnings";
export { TRACKED_COMPANIES, type TrackedCompany } from "@/modules/calendar/trackedCompanies";
export {
  etToInstant,
  instantToKst,
  isUsDst,
  kstToInstant,
  zonedTimeToInstant,
} from "@/modules/calendar/timezone";
export {
  dayStatus,
  isTradingDay,
  nextTradingDay,
  prevTradingDay,
  type Calendar,
  type DayStatus,
} from "@/modules/calendar/tradingDay";
