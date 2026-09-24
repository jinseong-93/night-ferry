// 한국 시간(KST) 기준 날짜와 작업 구간 판정.
//
// 주의: 이 파일은 휴장일을 모릅니다. 시계와 요일만 봅니다.
// 휴장일 판정은 calendar 모듈이 제공하고, 호출부에서 조합합니다.
//
//   const today = kstDate();
//   const cal = await loadCalendar(today, addDays(today, 30));
//   if (currentWindow() !== "buy") return;
//   if (!isTradingDay(today, cal)) return;
//   const sellDay = nextTradingDay(today, cal);
//   if (sellDay === null) return;   // 달력을 모르면 사지 않습니다

/** 우리가 실제로 행동하는 구간. 서로 겹치지 않습니다. */
export type Window = "exit" | "screening" | "filtering" | "buy" | "none";

/**
 * 구간 경계 (KST, 분 단위).
 *
 * 2026-09-14 KRX 제도 변경으로 시간외 단일가(16:00~18:00)는 폐지됐지만,
 * 장후 시간외 종가매매(15:40~16:00)는 유지됩니다. 확인 근거는
 * docs/troubleshooting/2026-09-24-종가구간-주문코드.md 참고.
 */
const WINDOWS: ReadonlyArray<{ name: Exclude<Window, "none">; from: number; to: number }> = [
  { name: "exit", from: 9 * 60 + 5, to: 9 * 60 + 10 },       // 09:05~09:10 청산
  { name: "screening", from: 15 * 60, to: 15 * 60 + 30 },     // 15:00~15:30 1차 스크리닝
  { name: "filtering", from: 15 * 60 + 30, to: 15 * 60 + 40 },// 15:30~15:40 2차 필터·발송
  { name: "buy", from: 15 * 60 + 40, to: 16 * 60 },           // 15:40~16:00 매수
];

function kstParts(d: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    weekday: get("weekday"),
  };
}

/** KST 기준 날짜를 YYYY-MM-DD 로 돌려줍니다. */
export function kstDate(d: Date = new Date()): string {
  return kstParts(d).date;
}

/** KST 기준 자정부터 흐른 분. */
export function kstMinutes(d: Date = new Date()): number {
  const { hour, minute } = kstParts(d);
  return hour * 60 + minute;
}

/** KST 기준 주말인지. 휴장일은 판단하지 않습니다. */
export function isWeekend(d: Date = new Date()): boolean {
  const { weekday } = kstParts(d);
  return weekday === "Sat" || weekday === "Sun";
}

/**
 * 지금이 어느 작업 구간인지. 주말이면 항상 "none" 입니다.
 * 시작 시각은 포함하고 끝 시각은 포함하지 않습니다.
 */
export function currentWindow(d: Date = new Date()): Window {
  if (isWeekend(d)) return "none";
  const mins = kstMinutes(d);
  return WINDOWS.find((w) => mins >= w.from && mins < w.to)?.name ?? "none";
}
