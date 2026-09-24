// 한·미 경제 일정 수집·저장·조회. 다른 모듈을 알지 않습니다.
//
// 지금 있는 것은 거래일 판정뿐입니다. 경제 이벤트(market_events, 서머타임,
// affected_krx_day 계산)는 다음 작업으로 남아 있습니다.
export { addDays, fromCompact, toCompact } from "@/modules/calendar/date";
export { fetchCalendar, saveCalendar, syncCalendar, type CalendarDay } from "@/modules/calendar/holidays";
export { loadCalendar } from "@/modules/calendar/store";
export {
  dayStatus,
  isTradingDay,
  nextTradingDay,
  prevTradingDay,
  type Calendar,
  type DayStatus,
} from "@/modules/calendar/tradingDay";
