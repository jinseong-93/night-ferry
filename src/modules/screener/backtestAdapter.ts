// 과거 일봉을 ScreenInput 으로 바꿉니다.
//
// 실시간 경로(KIS API)와 같은 규칙 함수를 쓰기 위한 어댑터입니다.
// 백테스트에서 구할 수 없는 항목(VI)은 null 로 두어 규칙이 "건너뜀"으로
// 처리하게 합니다. 모르는 것으로 종목을 떨어뜨리면 두 경로가 어긋납니다.
import type { Bar } from "@/modules/backtest/engine";
import { assignTradeValueRank } from "@/modules/screener/rules";
import type { ScreenInput } from "@/modules/screener/types";

export type StockMeta = {
  marketCap: number | null;
  excludedByMaster: boolean;
};

/**
 * 종목별 과거 유사 상황 성과.
 *
 * 백테스트는 앞으로 걸어가며 쌓습니다. 미래를 보지 않는 것이 중요합니다.
 * 판정 시점에는 그때까지 쌓인 것만 들어 있어야 합니다.
 */
export type PastOutcomes = ReadonlyMap<string, readonly number[]>;

/**
 * 하루치 일봉을 ScreenInput 배열로 바꿉니다.
 * 전일 종가·거래량이 필요하므로 전날 데이터도 함께 받습니다.
 */
export function toScreenInputs(
  today: readonly Bar[],
  prevByCode: ReadonlyMap<string, Bar>,
  metaByCode: ReadonlyMap<string, StockMeta>,
  opts: {
    /** 그날 종목별 공시 제목. 없으면 악재 규칙이 건너뜁니다. */
    disclosures?: ReadonlyMap<string, readonly string[]>;
    /** 종목별 과거 성과. 없으면 과거이력 규칙이 건너뜁니다. */
    past?: PastOutcomes;
    /** 그날 조회한 종목의 정규장 VI 여부. 조회 안 한 종목은 규칙이 건너뜁니다. */
    vi?: ReadonlyMap<string, boolean>;
  } = {},
): ScreenInput[] {
  // 거래대금 순위는 그날 전체를 봐야 정해집니다. 기록용으로 매깁니다.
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
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      prevClose: prev.close,
      tradeValue: b.tradeValue,
      tradeValueRank: b.tradeValueRank,
      volume: b.volume,
      prevVolume: prev.volume,
      marketCap: meta?.marketCap ?? null,
      excludedByMaster: meta?.excludedByMaster ?? false,
      pastOutcomes: opts.past?.get(b.code),
      disclosureTitles: opts.disclosures?.get(b.code) ?? (opts.disclosures ? [] : undefined),
      // 조회한 종목만 값이 있습니다. 없으면 "모름"이라 VI 규칙이 건너뜁니다.
      hasVi: opts.vi?.get(b.code) ?? null,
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
