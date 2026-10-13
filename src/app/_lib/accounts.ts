// 비공개 화면 상단 줄의 계좌 요약과 종목 시세. 화면을 열 때 KIS 에서 조회만 합니다(주문 없음).
//
// 한 계좌·한 종목이 실패해도 화면은 떠야 해서 예외를 던지지 않고 null 로 둡니다.
import { KisBroker } from "@/lib/broker/kis";
import { getConfig, getSwingConfig } from "@/lib/config";
import { fetchDayQuote } from "@/modules/screener/kisAdapter";

export type AccountSummary = {
  /** 주문가능현금 */
  cash: number;
  /** 보유 평가금액 */
  evalAmt: number;
  /** 보유 평가손익(매입가 대비, 비용 전) */
  evalPnl: number;
  holdings: number;
};

async function summarize(broker: KisBroker): Promise<AccountSummary | null> {
  try {
    const b = await broker.getBalance();
    return {
      cash: b.cash,
      evalAmt: b.holdings.reduce((a, h) => a + h.qty * h.currentPrice, 0),
      evalPnl: b.holdings.reduce((a, h) => a + h.qty * (h.currentPrice - h.avgPrice), 0),
      holdings: b.holdings.length,
    };
  } catch {
    return null;
  }
}

export async function accountSummaries(): Promise<{ d1: AccountSummary | null; swing: AccountSummary | null }> {
  const [d1, swing] = await Promise.all([summarize(new KisBroker(getConfig)), summarize(new KisBroker(getSwingConfig))]);
  return { d1, swing };
}

export type Quote = { price: number; prevClose: number };

/** 여러 종목 현재가. 실패한 종목은 빠집니다. 순서대로 부릅니다 — KIS 초당 한도. */
export async function quotes(symbols: readonly string[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  for (const s of new Set(symbols)) {
    try {
      const q = await fetchDayQuote(s);
      if (q.close > 0) out.set(s, { price: q.close, prevClose: q.prevClose });
    } catch {
      // 시세가 없으면 화면에 "—" 로 둡니다.
    }
  }
  return out;
}
