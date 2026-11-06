// 타임존 변환. 미국 동부 시간은 서머타임(EDT/EST)에 따라 UTC 오프셋이 바뀌므로
// 고정 오프셋을 쓰지 않고 IANA 타임존 데이터베이스에 맡깁니다.
//
// 2026년 미국 서머타임: 03-08 시작, 11-01 종료.
// 하드코딩하지 마세요. 아래 함수들이 알아서 처리합니다.

export const ET = "America/New_York";
export const KST = "Asia/Seoul";

/** 어떤 순간에 해당 타임존이 UTC보다 얼마나 앞선지 (밀리초). */
function tzOffsetMs(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);

  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asIfUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return asIfUtc - at.getTime();
}

/**
 * 특정 타임존의 벽시계 시각을 실제 순간(UTC)으로 바꿉니다.
 *
 * 오프셋은 그 순간이 정해져야 알 수 있는데 그 순간을 구하려면 오프셋이 필요합니다.
 * 그래서 한 번 추정하고 그 추정치로 오프셋을 다시 구해 보정합니다.
 * 서머타임 전환일 경계에서도 두 번이면 수렴합니다.
 */
export function zonedTimeToInstant(
  tz: string,
  ymd: string,
  hour: number,
  minute: number,
): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) {
    throw new Error(`날짜 형식이 YYYY-MM-DD 가 아닙니다: ${ymd}`);
  }
  const wallClock = Date.UTC(y, m - 1, d, hour, minute);

  let instant = wallClock - tzOffsetMs(tz, new Date(wallClock));
  instant = wallClock - tzOffsetMs(tz, new Date(instant));
  return new Date(instant);
}

/** 미국 동부 벽시계 시각 → 실제 순간. 서머타임이 자동 반영됩니다. */
export function etToInstant(ymd: string, hour: number, minute: number): Date {
  return zonedTimeToInstant(ET, ymd, hour, minute);
}

/** 한국 벽시계 시각 → 실제 순간. */
export function kstToInstant(ymd: string, hour: number, minute: number): Date {
  return zonedTimeToInstant(KST, ymd, hour, minute);
}

/** 어떤 순간을 한국 시간 벽시계로 봅니다. */
export function instantToKst(at: Date): { date: string; hour: number; minute: number } {
  return instantToZone(KST, at);
}

/** 어떤 순간을 미국 동부 벽시계로 봅니다. 미국 일봉의 날짜는 동부 날짜입니다. */
export function instantToEt(at: Date): { date: string; hour: number; minute: number } {
  return instantToZone(ET, at);
}

function instantToZone(tz: string, at: Date): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
  };
}

/** 미국 동부가 지금 서머타임(EDT)인지. 표시용입니다. */
export function isUsDst(at: Date): boolean {
  return tzOffsetMs(ET, at) === -4 * 60 * 60 * 1000;
}
