// 스크리닝 입력과 결과.
//
// 이 타입이 실시간 경로와 백테스트 경로의 접점입니다.
// 실시간은 KIS API 응답으로, 백테스트는 daily_prices 로 이 모양을 만든 뒤
// 같은 규칙 함수에 넣습니다. 규칙이 한 벌이어야 백테스트가 전략을 검증합니다.
import type { Market } from "@/modules/backtest/cost";

export type ScreenInput = {
  code: string;
  name?: string;
  market: Market;

  /** 당일 시가 */
  open: number;
  /** 당일 고가 */
  high: number;
  /** 당일 저가 */
  low: number;
  /** 당일 종가 */
  close: number;
  /** 전일 종가 */
  prevClose: number;

  /** 당일 거래대금(원) */
  tradeValue: number;
  /** 당일 거래량 */
  volume: number;
  /** 전일 거래량 */
  prevVolume: number;

  /** 시가총액(억원) */
  marketCap: number | null;

  /** 마스터 플래그 기반 제외 여부 (관리·정지·우선주·ETF 등) */
  excludedByMaster: boolean;

  /**
   * 이 종목의 과거 유사 상황 성과.
   * 같은 조건으로 잡혔던 날들의 다음 날 순수익 목록입니다.
   * 백테스트는 그 시점까지만 쌓아 넣고, 실시간은 next_day_outcome 에서 읽습니다.
   */
  pastOutcomes?: readonly number[];

  /** 그날 이 종목의 공시 제목들. 악재 판정에 씁니다. */
  disclosureTitles?: readonly string[];

  // ── 아래는 있으면 쓰고 없으면 규칙이 건너뜁니다 ──
  /** 당일 VI 발동 여부. 과거 데이터가 없어 백테스트에서는 항상 null 입니다. */
  hasVi?: boolean | null;
  /** 거래대금 순위. 지금 규칙에는 쓰지 않지만 기록용으로 받습니다. */
  tradeValueRank?: number;
};

/** 규칙 하나가 걸러낸 이유. 통과하면 reasons 가 빕니다. */
export type ScreenResult = {
  code: string;
  passed: boolean;
  /** 탈락 사유. 첫 번째가 주된 이유입니다. */
  reasons: string[];
  /** 탈락시킨 규칙 이름(reasons 와 같은 순서). 규칙별로 집계할 때 씁니다 — reasons 는 사람이 읽는 문장이라 묶기 어렵습니다 */
  failed: string[];
  /** 데이터가 없어 건너뛴 규칙 */
  skipped: string[];
  metrics: ScreenMetrics;
};

/** 판정에 쓴 계산값. 전부 DB 에 저장해 나중에 분석합니다. */
export type ScreenMetrics = {
  /** 전일 대비 상승률 */
  changeRate: number;
  /** 전일 대비 거래량 배수 */
  volumeRatio: number;
  /** 시가 대비 종가 (양봉 강도). 음수면 음봉 */
  bodyRate: number;
  /** 저가~고가 중 종가 위치. 1 이면 고가 마감 */
  closePosition: number;
  /** 당일 고저 폭 / 전일 종가 */
  volatility: number;
  tradeValue: number;
  marketCap: number | null;
  /** 과거 유사 상황 횟수와 평균 */
  pastCount: number;
  pastAvg: number | null;
};
