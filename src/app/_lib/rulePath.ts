// 공개 차트용 — 테마 스윙 추천을 규칙대로 샀다면 언제 사고 언제 팔았을지 일봉으로 추정합니다. 순수 함수라 테스트됩니다.
//
// 실제 매수 여부와 상관없는 가상의 경로입니다(공개 원칙). 일봉만 보므로 시각을 모릅니다.
// 매수는 09:00~10:00 지정가인데 저가가 매수가에 닿은 시각을 알 수 없어, 시가가 매수가 위였으면 "불확실"로 표시합니다.
// 손절은 자동(닿으면 매도), 익절가는 알림뿐이라 매도 규칙에 넣지 않고 닿은 날만 알려 줍니다(swing/tick.ts).
import type { Candle } from "@/app/_components/PriceChart";

export type SwingPath =
  | { bought: false }
  | {
      bought: true;
      buyDay: string; buyPrice: number;
      /** 시가가 매수가 위였고 장중 저가만 닿음 — 10시 전에 닿았는지 일봉으로는 모릅니다 */
      uncertain: boolean;
      /** null 이면 아직 정리일 일봉이 없음 */
      exit: { day: string; price: number; reason: "stop" | "time" } | null;
      /** 보유 중 처음으로 고가가 익절가에 닿은 날 */
      targetDay: string | null;
    };

export function swingRulePath(candles: readonly Candle[], o: { krxDay: string; endDay: string | null; buyHigh: number; stop: number; target: number }): SwingPath | null {
  const i0 = candles.findIndex((k) => k.time === o.krxDay);
  if (i0 < 0) return null;
  const c0 = candles[i0]!;
  let buyPrice: number, uncertain: boolean;
  if (c0.open <= o.buyHigh) { buyPrice = c0.open; uncertain = false; }
  else if (c0.low <= o.buyHigh) { buyPrice = o.buyHigh; uncertain = true; }
  else return { bought: false };

  let targetDay: string | null = null;
  for (let i = i0; i < candles.length; i++) {
    const k = candles[i]!;
    if (o.endDay !== null && k.time > o.endDay) break;
    if (targetDay === null && k.high >= o.target) targetDay = k.time;
    // 매수일은 산 뒤에야 손절이 걸리므로 손절가에, 다음 날부터는 시가가 이미 아래면 시가에 팝니다.
    if (k.low <= o.stop) {
      const price = i > i0 && k.open <= o.stop ? k.open : o.stop;
      return { bought: true, buyDay: c0.time, buyPrice, uncertain, exit: { day: k.time, price, reason: "stop" }, targetDay };
    }
    if (k.time === o.endDay) {
      return { bought: true, buyDay: c0.time, buyPrice, uncertain, exit: { day: k.time, price: k.close, reason: "time" }, targetDay };
    }
  }
  return { bought: true, buyDay: c0.time, buyPrice, uncertain, exit: null, targetDay };
}
