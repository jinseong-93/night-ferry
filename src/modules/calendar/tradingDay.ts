// 거래일 판정. 순수 함수만 두어 DB 없이 테스트할 수 있게 했습니다.
//
// 원칙: 달력에 없는 날은 "열림"으로 추측하지 않습니다.
// 종가매매는 오늘 사서 다음 거래일 아침에 팔기 때문에, 휴장일을 잘못 알면
// 하룻밤이 아니라 사흘을 들고 있게 됩니다. 모르면 거래하지 않는 쪽이 맞습니다.
import { addDays } from "@/modules/calendar/date";

/** 날짜별 개장 여부. 키는 YYYY-MM-DD, 없는 키는 "모름"입니다. */
export type Calendar = ReadonlyMap<string, boolean>;

export type DayStatus = "open" | "closed" | "unknown";

export function dayStatus(day: string, cal: Calendar): DayStatus {
  const v = cal.get(day);
  if (v === undefined) return "unknown";
  return v ? "open" : "closed";
}

/** 거래일인지. 달력에 없으면 false 입니다. */
export function isTradingDay(day: string, cal: Calendar): boolean {
  return dayStatus(day, cal) === "open";
}

/**
 * 다음 거래일. 달력 데이터가 끊기면 null 을 돌려줍니다.
 * null 은 "다음 거래일이 없다"가 아니라 "모른다"는 뜻이므로, 호출부는 매수를 건너뛰어야 합니다.
 *
 * maxLookahead 는 설·추석 연휴(최장 5~6일)와 주말이 겹치는 경우를 덮습니다.
 */
export function nextTradingDay(day: string, cal: Calendar, maxLookahead = 14): string | null {
  for (let i = 1; i <= maxLookahead; i++) {
    const d = addDays(day, i);
    const status = dayStatus(d, cal);
    if (status === "unknown") return null;
    if (status === "open") return d;
  }
  return null;
}

/** 직전 거래일. 백테스트에서 전일 지표를 찾을 때 씁니다. */
export function prevTradingDay(day: string, cal: Calendar, maxLookback = 14): string | null {
  for (let i = 1; i <= maxLookback; i++) {
    const d = addDays(day, -i);
    const status = dayStatus(d, cal);
    if (status === "unknown") return null;
    if (status === "open") return d;
  }
  return null;
}
