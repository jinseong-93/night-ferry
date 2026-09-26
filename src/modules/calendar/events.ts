// 경제 이벤트. 시각을 한국 거래일에 연결하고, 매매를 쉴지 판정합니다.
//
// 두 가지를 구분합니다. 섞으면 틀립니다.
//
//   affectedKrxDay  — 이 이벤트 이후 처음 열리는 거래일. 브리핑·공개 웹 표시용입니다.
//   isInHoldingWindow — 이 이벤트가 우리가 실제로 물려 있는 시간 안에 있는가.
//                       D4(중요 이벤트 날 전면 쉼) 판정은 이것을 씁니다.
//
// 왜 나누는가. 금통위는 거래일 오전 10시에 발표됩니다. "다음 시초가" 기준으로는
// 다음 거래일이 영향받는 것으로 잡히지만, 우리는 그날 09:10에 이미 팔고 나온 뒤이고
// 15:40에 살 때는 발표가 끝난 뒤입니다. 밤사이 리스크가 없습니다.
// 반대로 미국 CPI는 한국 시각 밤 21:30이라 정확히 우리가 물려 있는 동안 터집니다.
import { kstToInstant } from "@/modules/calendar/timezone";
import { dayStatus, nextTradingDay, type Calendar } from "@/modules/calendar/tradingDay";

/** 3=상, 2=중, 1=하 */
export type Importance = 1 | 2 | 3;

export type MarketEvent = {
  name: string;
  country: "US" | "KR";
  category: string;
  importance: Importance;
  /** 이벤트가 실제로 일어나는 순간. 타임존 변환이 끝난 값입니다. */
  at: Date;
  relatedSectors?: string[];
  sourceUrl?: string;
};

/** 정규장 개장 09:00, 우리가 청산을 끝내는 시각 09:10, 매수 시작 15:40. */
const MARKET_OPEN = { hour: 9, minute: 0 } as const;
const EXIT_DONE = { hour: 9, minute: 10 } as const;
const BUY_START = { hour: 15, minute: 40 } as const;

/**
 * 이 이벤트 이후 처음 열리는 거래일. 브리프 5.4의 "다음 시초가 기준"입니다.
 * 달력 데이터가 끊기면 null 입니다.
 */
export function affectedKrxDay(at: Date, cal: Calendar, fromDay?: string): string | null {
  // 이벤트가 일어난 한국 날짜부터 훑습니다.
  const startDay = fromDay ?? kstDateOf(at);

  if (dayStatus(startDay, cal) === "unknown") return null;
  // 당일 09:00 개장이 이벤트보다 뒤면 당일이 영향받습니다.
  if (dayStatus(startDay, cal) === "open") {
    const open = kstToInstant(startDay, MARKET_OPEN.hour, MARKET_OPEN.minute);
    if (open.getTime() >= at.getTime()) return startDay;
  }
  return nextTradingDay(startDay, cal);
}

function kstDateOf(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/**
 * 우리가 실제로 포지션을 들고 있는 구간.
 * buyDay 15:40 (매수 시작) ~ sellDay 09:10 (청산 완료).
 */
export function holdingWindow(buyDay: string, sellDay: string): { from: Date; to: Date } {
  return {
    from: kstToInstant(buyDay, BUY_START.hour, BUY_START.minute),
    to: kstToInstant(sellDay, EXIT_DONE.hour, EXIT_DONE.minute),
  };
}

/** 이벤트가 보유 구간 안에 있는가. 시작은 포함, 끝은 포함하지 않습니다. */
export function isInHoldingWindow(at: Date, window: { from: Date; to: Date }): boolean {
  const t = at.getTime();
  return t >= window.from.getTime() && t < window.to.getTime();
}

export type PauseDecision =
  | { pause: false }
  | { pause: true; reason: string; events: MarketEvent[] };

/**
 * D4 판정. 오늘 매수했을 때 밤사이 중요도 '상' 이벤트에 노출되는지 봅니다.
 *
 * 세 가지 "모름"에 전부 멈춥니다. 모르는 것을 "없음"으로 취급하면
 * 조건이 조용히 사라집니다(CLAUDE.md 안전 규칙 5).
 *
 *   sellDay === null        거래일 달력을 모름
 *   coverageUntil === null  이벤트를 어디까지 채웠는지 모름
 *   sellDay > coverageUntil 청산일이 채워둔 범위 밖
 *
 * 세 번째가 특히 조용합니다. 이벤트 시드가 2026-12-11 에서 끝나면 그 뒤로는
 * FOMC 가 있어도 market_events 가 비어 "이벤트 없음 → 매수" 가 됩니다.
 * 채운 범위를 따로 들고 있어야 "없다"와 "모른다"를 구분할 수 있습니다.
 */
export function decidePause(
  buyDay: string,
  sellDay: string | null,
  events: readonly MarketEvent[],
  /** 이벤트를 채워둔 마지막 날(YYYY-MM-DD). 모르면 null */
  coverageUntil: string | null,
): PauseDecision {
  if (sellDay === null) {
    return { pause: true, reason: "거래일 달력을 몰라 청산일을 계산할 수 없습니다", events: [] };
  }
  if (coverageUntil === null) {
    return { pause: true, reason: "경제 이벤트를 어디까지 채웠는지 알 수 없습니다", events: [] };
  }
  if (sellDay > coverageUntil) {
    return {
      pause: true,
      reason: `경제 이벤트가 ${coverageUntil} 까지만 채워져 있습니다 (청산일 ${sellDay})`,
      events: [],
    };
  }

  const window = holdingWindow(buyDay, sellDay);
  const hits = events.filter((e) => e.importance === 3 && isInHoldingWindow(e.at, window));
  if (hits.length === 0) return { pause: false };

  const names = hits.map((e) => e.name).join(", ");
  return { pause: true, reason: `중요도 상 이벤트: ${names}`, events: hits };
}

/** 보유 구간에 걸리는 중요도 '중' 이벤트. 해당 섹터 종목에만 경고합니다. */
export function sectorWarnings(
  buyDay: string,
  sellDay: string | null,
  events: readonly MarketEvent[],
): MarketEvent[] {
  if (sellDay === null) return [];
  const window = holdingWindow(buyDay, sellDay);
  return events.filter((e) => e.importance === 2 && isInHoldingWindow(e.at, window));
}
