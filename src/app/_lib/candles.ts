// 차트용 일봉. 저장하지 않고 화면을 열 때 KIS 에서 받습니다(context-notes 2026-10-12). 공개 화면은 캐시를 거칩니다.
//
// 실패해도 화면 나머지는 보여 줘야 해서 예외를 던지지 않고 이유를 돌려줍니다.
import { unstable_cache } from "next/cache";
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

/**
 * 공개 화면용. 방문자마다 KIS 를 부르면 매매 주문과 같은 초당 한도를 나눠 쓰게 됩니다.
 * 공개 기록은 지난 기간이라 일봉이 바뀌지 않으니 6시간 캐시합니다. 실패는 캐시하지 않습니다(안에서 던짐).
 */
const cachedBars = unstable_cache(
  async (symbol: string, fromDay: string, toDay: string): Promise<Candle[]> => {
    const r = await loadCandles(symbol, fromDay, toDay);
    if (r.error) throw new Error(r.error);
    return r.candles;
  },
  ["public-candles"],
  { revalidate: 6 * 3600 },
);

export async function loadPublicCandles(symbol: string, fromDay: string, toDay: string): Promise<{ candles: Candle[]; error: string | null }> {
  try {
    return { candles: await cachedBars(symbol, fromDay, toDay), error: null };
  } catch (e) {
    return { candles: [], error: e instanceof Error ? e.message : String(e) };
  }
}
