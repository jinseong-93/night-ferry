// 규칙으로 계산되는 일정. 매년 입력할 필요 없이 코드가 만듭니다.
import { addDays } from "@/modules/calendar/date";

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as const;
export type WeekdayName = keyof typeof WEEKDAY;

/** 그 달의 n번째 특정 요일. 예: 2026년 9월 둘째 목요일. */
export function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: WeekdayName,
  n: number,
): string {
  if (n < 1) throw new Error(`n 은 1 이상이어야 합니다: ${n}`);
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const firstDow = new Date(`${first}T00:00:00Z`).getUTCDay();
  const target = WEEKDAY[weekday];
  const offset = (target - firstDow + 7) % 7 + (n - 1) * 7;
  const result = addDays(first, offset);
  if (Number(result.slice(5, 7)) !== month) {
    throw new Error(`${year}-${month} 에는 ${n}번째 ${weekday} 가 없습니다`);
  }
  return result;
}

/** 국내 지수옵션 만기일 — 둘째 목요일. */
export function krOptionExpiry(year: number, month: number): string {
  return nthWeekdayOfMonth(year, month, "Thu", 2);
}

/** 국내 동시만기(네 마녀의 날) — 3·6·9·12월 둘째 목요일. */
export function isKrQuadWitching(year: number, month: number): boolean {
  return [3, 6, 9, 12].includes(month);
}

/** 미국 옵션 만기일 — 셋째 금요일. */
export function usOptionExpiry(year: number, month: number): string {
  return nthWeekdayOfMonth(year, month, "Fri", 3);
}
