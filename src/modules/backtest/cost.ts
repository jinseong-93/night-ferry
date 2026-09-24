// 거래 비용 모델. 종가매매는 매일 왕복하므로 비용이 성과를 좌우합니다.
//
// 2026-01부터 증권거래세가 올랐습니다. 금투세 폐지에 따른 조치입니다.
//   코스피  거래세 0.05% + 농어촌특별세 0.15% = 0.20%
//   코스닥  거래세 0.20% (농특세 없음)        = 0.20%
// 출처: https://namu.wiki/w/증권거래세 (2026-09-24 확인)
//
// 브리프 3.7 의 "왕복 0.2%"는 매도 세금만 센 값입니다.
// 실제 왕복은 수수료가 양방향으로 더 붙어 2c + 0.20% 입니다.

export type Market = "KOSPI" | "KOSDAQ";

export type CostParams = {
  /** 위탁수수료율. 매수·매도 양쪽에 붙습니다. 0.0140527% → 0.000140527 */
  commissionRate: number;
  /** 매도 시 거래세율(농특세 포함). 2026년 두 시장 모두 0.002 */
  taxRate: Record<Market, number>;
};

/**
 * 기본값. 실제 값은 DB(strategy_params)에 두고 여기 값은 쓰지 않는 것이 원칙입니다.
 * 저장소가 공개되므로 코드에는 틀만 남깁니다.
 */
export const DEFAULT_COST: CostParams = {
  commissionRate: 0.000140527, // 0.0140527% — 영업점 개설 온라인 기본율 가정. 미확인
  taxRate: { KOSPI: 0.002, KOSDAQ: 0.002 },
};

/** 원 단위 내림. 수수료는 원 미만을 절사합니다. */
function floorWon(v: number): number {
  return Math.floor(v);
}

/** 매수 비용(원). 수수료만 붙습니다. */
export function buyCost(amount: number, p: CostParams = DEFAULT_COST): number {
  return floorWon(amount * p.commissionRate);
}

/** 매도 비용(원). 수수료 + 거래세. */
export function sellCost(amount: number, market: Market, p: CostParams = DEFAULT_COST): number {
  return floorWon(amount * p.commissionRate) + floorWon(amount * p.taxRate[market]);
}

export type Trade = {
  /** 매수 체결가(원) */
  buyPrice: number;
  /** 매도 체결가(원) */
  sellPrice: number;
  qty: number;
  market: Market;
};

export type TradeResult = {
  /** 매수 약정금액 */
  buyAmount: number;
  /** 매도 약정금액 */
  sellAmount: number;
  /** 비용 합계(매수 수수료 + 매도 수수료 + 세금) */
  cost: number;
  /** 비용 차감 후 손익(원) */
  netPnl: number;
  /** 비용 차감 후 수익률. 매수 약정금액 기준 */
  netReturn: number;
  /** 비용을 빼기 전 수익률. 비교용 */
  grossReturn: number;
};

export function settle(t: Trade, p: CostParams = DEFAULT_COST): TradeResult {
  const buyAmount = t.buyPrice * t.qty;
  const sellAmount = t.sellPrice * t.qty;
  const cost = buyCost(buyAmount, p) + sellCost(sellAmount, t.market, p);
  const netPnl = sellAmount - buyAmount - cost;
  return {
    buyAmount,
    sellAmount,
    cost,
    netPnl,
    netReturn: buyAmount > 0 ? netPnl / buyAmount : 0,
    grossReturn: buyAmount > 0 ? (sellAmount - buyAmount) / buyAmount : 0,
  };
}

/**
 * 왕복 비용률. 매수가 대비 몇 %인지.
 * 가격이 그대로일 때 잃는 비율이므로, 이만큼은 올라야 본전입니다.
 */
export function roundTripCostRate(market: Market, p: CostParams = DEFAULT_COST): number {
  return p.commissionRate * 2 + p.taxRate[market];
}

/**
 * 손익분기 상승률. 이만큼 올라야 비용을 덮습니다.
 * 매도 수수료·세금이 오른 가격에 붙으므로 왕복 비용률보다 살짝 작습니다.
 */
export function breakEvenReturn(market: Market, p: CostParams = DEFAULT_COST): number {
  const sellSide = p.commissionRate + p.taxRate[market];
  return (p.commissionRate + sellSide) / (1 - sellSide);
}
