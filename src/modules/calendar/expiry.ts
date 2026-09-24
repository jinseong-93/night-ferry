// 규칙으로 계산되는 일정. 매년 입력할 필요 없이 코드가 만듭니다.
import { addDays } from "@/modules/calendar/date";
import type { MarketEvent } from "@/modules/calendar/events";
import { kstToInstant } from "@/modules/calendar/timezone";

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

/**
 * 동시만기일을 경제 이벤트로 만듭니다. D4의 "동시만기일 전날도 쉼"을 구현합니다.
 *
 * 시각을 만기일 09:00 KST 로 두는 것이 핵심입니다.
 * 보유 구간은 [매수일 15:40, 청산일 09:10) 이므로, 청산일이 만기일이면
 * 09:00 이 구간 안에 들어와 decidePause 가 자동으로 잡습니다.
 * 즉 "만기일 전날 매수"가 걸러집니다. 별도 규칙을 만들 필요가 없습니다.
 */
export function quadWitchingEvents(year: number): MarketEvent[] {
  return [3, 6, 9, 12].map((month) => {
    const day = krOptionExpiry(year, month);
    return {
      name: `국내 선물옵션 동시만기 (${month}월)`,
      country: "KR" as const,
      category: "만기",
      importance: 3 as const,
      at: kstToInstant(day, 9, 0),
      sourceUrl: "https://regulation.krx.co.kr",
    };
  });
}
