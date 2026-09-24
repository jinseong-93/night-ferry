// 과거 일봉을 ScreenInput 으로 바꿉니다.
//
// 실시간 경로(KIS API)와 같은 규칙 함수를 쓰기 위한 어댑터입니다.
// 백테스트에서 구할 수 없는 항목(외국인·기관 순매수, VI)은 null 로 두어
// 규칙이 "건너뜀"으로 처리하게 합니다. 모르는 것으로 종목을 떨어뜨리면
// 백테스트와 실전이 어긋납니다.
import type { Bar } from "@/modules/backtest/engine";
import { assignTradeValueRank } from "@/modules/screener/rules";
import type { ScreenInput } from "@/modules/screener/types";

export type StockMeta = {
  marketCap: number | null;
  excludedByMaster: boolean;
};

/**
 * 하루치 일봉을 ScreenInput 배열로 바꿉니다.
 * 전일 종가·거래량이 필요하므로 전날 데이터도 함께 받습니다.
 */
export function toScreenInputs(
  today: readonly Bar[],
  prevByCode: ReadonlyMap<string, Bar>,
  metaByCode: ReadonlyMap<string, StockMeta>,
): ScreenInput[] {
  // 거래대금 순위는 그날 전체를 봐야 정해집니다.
  const ranked = assignTradeValueRank(today);

  const out: ScreenInput[] = [];
  for (const b of ranked) {
    const prev = prevByCode.get(b.code);
    // 전일 데이터가 없으면 상승률·거래량비를 계산할 수 없습니다.
    // 신규 상장이나 장기 거래정지 직후입니다. 건너뜁니다.
    if (!prev) continue;

    const meta = metaByCode.get(b.code);
    out.push({
      code: b.code,
      market: b.market,
      close: b.close,
      high: b.high,
      prevClose: prev.close,
      tradeValue: b.tradeValue,
      tradeValueRank: b.tradeValueRank,
      volume: b.volume,
      prevVolume: prev.volume,
      marketCap: meta?.marketCap ?? null,
      excludedByMaster: meta?.excludedByMaster ?? false,
      // 과거 수급 데이터는 아직 수집하지 않았습니다.
      // investor-trade-by-stock-daily 로 받으면 채울 수 있습니다.
      foreignNet: null,
      institutionNet: null,
      // 과거 VI 발동 이력도 없습니다.
      hasVi: null,
    });
  }
  return out;
}

/** 날짜별 Bar 묶음에서 전일 맵을 만듭니다. */
export function prevDayMap(
  barsByDay: ReadonlyMap<string, readonly Bar[]>,
  prevDay: string | undefined,
): Map<string, Bar> {
  const m = new Map<string, Bar>();
  if (!prevDay) return m;
  for (const b of barsByDay.get(prevDay) ?? []) m.set(b.code, b);
  return m;
}
