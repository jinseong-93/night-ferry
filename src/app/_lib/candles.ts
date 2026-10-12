// 비공개 상세 화면의 차트용 일봉. 저장하지 않고 화면을 열 때 KIS 에서 받습니다(context-notes 2026-10-12).
//
// 실패해도 화면 나머지는 보여 줘야 해서 예외를 던지지 않고 이유를 돌려줍니다.
import { fetchDailyPrices } from "@/modules/backtest/prices";
import type { Candle } from "@/app/_components/PriceChart";

export async function loadCandles(symbol: string, fromDay: string, toDay: string): Promise<{ candles: Candle[]; error: string | null }> {
  try {
    const bars = await fetchDailyPrices(symbol, fromDay, toDay);
    const candles = bars
      .filter((b) => b.open > 0 && b.close > 0)
      .sort((a, b) => a.tradeDay.localeCompare(b.tradeDay))
      .map((b) => ({ time: b.tradeDay, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    return { candles, error: candles.length === 0 ? "일봉이 비어 있습니다" : null };
  } catch (e) {
    return { candles: [], error: e instanceof Error ? e.message : String(e) };
  }
}
