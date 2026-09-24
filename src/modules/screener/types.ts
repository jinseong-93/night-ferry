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

  /** 당일 종가 */
  close: number;
  /** 당일 고가 */
  high: number;
  /** 전일 종가 */
  prevClose: number;

  /** 당일 거래대금(원) */
  tradeValue: number;
  /** 당일 거래대금 순위. 1이 1위. 통합 기준. */
  tradeValueRank: number;
  /** 당일 거래량 */
  volume: number;
  /** 전일 거래량 */
  prevVolume: number;

  /** 시가총액(억원) */
  marketCap: number | null;

  /** 마스터 플래그 기반 제외 여부 (관리·정지·우선주·ETF 등) */
  excludedByMaster: boolean;

  // ── 아래는 백테스트에서 구할 수 없을 수 있는 항목입니다 ──
  /** 외국인 순매수 금액. 모르면 null. */
  foreignNet?: number | null;
  /** 기관 순매수 금액. 모르면 null. */
  institutionNet?: number | null;
  /** 당일 VI 발동 여부. 모르면 null. */
  hasVi?: boolean | null;
};

/** 규칙 하나가 걸러낸 이유. 통과하면 reasons 가 빕니다. */
export type ScreenResult = {
  code: string;
  passed: boolean;
  /** 탈락 사유. 첫 번째가 주된 이유입니다. */
  reasons: string[];
  /** 백테스트에서 데이터가 없어 건너뛴 규칙 */
  skipped: string[];
  metrics: ScreenMetrics;
};

/** 판정에 쓴 계산값. 전부 DB 에 저장해 나중에 분석합니다. */
export type ScreenMetrics = {
  changeRate: number;
  volumeRatio: number;
  closeToHigh: number;
  tradeValue: number;
  tradeValueRank: number;
  marketCap: number | null;
};
