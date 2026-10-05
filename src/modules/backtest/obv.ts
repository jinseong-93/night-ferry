// OBV(On-Balance Volume) 신호 계산. 연구용 백테스트 비교에만 씁니다(D1 에 들어 있지 않음).
//
// OBV 는 오른 날 거래량을 더하고 내린 날 거래량을 빼서 누적한 값입니다.
// "가격보다 거래량이 먼저 움직였나"를 봅니다. 변형은 결과를 보기 전에 두 개로 정했습니다.
//   UP   — 오늘 OBV 가 lookback 거래일 전보다 높다
//   HIGH — 오늘 OBV 가 직전 lookback 거래일의 최고치 이상이다
// 많이 시험할수록 우연히 좋은 게 걸리므로 변형을 늘리지 않습니다(context-notes 2026-10-05).

export const OBV_KNOWN = 1;
export const OBV_UP = 2;
export const OBV_HIGH = 4;

export type ObvPoint = { close: number; volume: number };

/**
 * 종목 하나의 날짜순 시계열을 받아 날마다 신호 비트를 돌려줍니다.
 * 앞의 lookback 개는 비교할 과거가 없어 KNOWN 이 꺼진 0 입니다.
 * 종가가 같은 날은 OBV 가 변하지 않습니다(표준 정의).
 */
export function obvSignals(points: readonly ObvPoint[], lookback = 20): Uint8Array {
  const n = points.length;
  const obv = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const d = points[i]!.close - points[i - 1]!.close;
    obv[i] = obv[i - 1]! + (d > 0 ? points[i]!.volume : d < 0 ? -points[i]!.volume : 0);
  }

  const out = new Uint8Array(n);
  for (let i = lookback; i < n; i++) {
    let bits = OBV_KNOWN;
    if (obv[i]! > obv[i - lookback]!) bits |= OBV_UP;
    let max = -Infinity;
    for (let k = i - lookback; k < i; k++) if (obv[k]! > max) max = obv[k]!;
    if (obv[i]! >= max) bits |= OBV_HIGH;
    out[i] = bits;
  }
  return out;
}
