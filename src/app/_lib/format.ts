// 화면 표기. 국내 증시 관례를 따릅니다 — 상승은 빨강, 하락은 파랑.
export const pct = (v: number, digits = 1) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`;

export const 억 = (won: number) => `${Math.round(won / 100_000_000).toLocaleString()}억`;

/** 상승·하락 색 클래스. 0 은 회색입니다. */
export const tone = (v: number) => (v > 0 ? "up" : v < 0 ? "down" : "flat");

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 2026-09-23 → 9월 23일 (수) */
export function krDay(day: string): string {
  // 날짜 문자열을 UTC 자정으로 읽습니다. 시간대 보정이 끼면 요일이 하루 밀립니다.
  const w = WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()];
  return `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 (${w})`;
}
