// 테마 스윙 장중 판단. 5분마다 상태(보유·체결·미체결·현재가)만 보고 할 일을 정합니다. 순수 함수라 테스트됩니다.
//
// 상태 기반·멱등입니다(안전 규칙 4). 같은 상태로 두 번 불러도 같은 결론이고, 주문은 실행부가 idem_key 로 한 번만 냅니다.
// 시각 판단은 "지금 몇 시인가"가 아니라 "이 상태에서 이 시각이면 무엇을 해야 하나"입니다.
import { floorTick, qtyFor, tickSize } from "@/modules/swing/rules";

/** 분 단위 KST 시각 */
export const T = {
  open: 9 * 60,
  /** 매수 마감. 이때까지 다 안 채워진 매수는 취소합니다 */
  buyEnd: 10 * 60,
  /** 시간 청산 */
  timeExit: 15 * 60 + 10,
  /** 정규장 연속매매 끝. 이 뒤로는 새 매도 주문을 내지 않습니다(동시호가) */
  close: 15 * 60 + 20,
} as const;

export type Pos = {
  id: number;
  symbol: string;
  status: "buying" | "open" | "closing";
  qty: number;
  buyPrice: number | null;
  stopPrice: number;
  targetPrice: number;
  stopMode: "order" | "watch";
  stopOrderNo: string | null;
  stopOrderDay: string | null;
  holdUntil: string | null;
  buyOrderNo: string | null;
  sellOrderNo: string | null;
  sellReason: string | null;
  targetAlertedDay: string | null;
};

export type MarketState = {
  today: string;
  /** KST 자정부터 분 */
  nowMin: number;
  /** 현재가. 모르면 없음 */
  price: ReadonlyMap<string, number>;
  /** 오늘 체결. 주문번호 → 체결 수량·평균가 */
  fills: ReadonlyMap<string, { qty: number; price: number }>;
  /** 미체결 주문번호 */
  openOrderNos: ReadonlySet<string>;
};

export type Action =
  | { kind: "confirmBuy"; id: number; qty: number; price: number }
  | { kind: "cancelBuy"; id: number; filledQty: number; filledPrice: number }
  | { kind: "placeStop"; id: number; condPrice: number; limitPrice: number }
  | { kind: "stopMissing"; id: number }
  | { kind: "stopFilled"; id: number; price: number }
  | { kind: "sell"; id: number; reason: "stop" | "time" | "target" | "swap" | "manual" }
  | { kind: "confirmSell"; id: number; price: number }
  | { kind: "targetAlert"; id: number; price: number };

/** 스톱이 살아난 뒤 낼 지정가. 조건가보다 2호가 아래 — 급락 때 체결될 여유를 둡니다. */
export function stopLimit(condPrice: number): number {
  return floorTick(condPrice - 2 * tickSize(condPrice));
}

const inSession = (m: MarketState) => m.nowMin >= T.open && m.nowMin < T.close;

/** 포지션 하나에 대해 지금 할 일. 없으면 null. */
export function decide(p: Pos, m: MarketState): Action | null {
  if (m.nowMin < T.open) return null;

  if (p.status === "buying") {
    const f = p.buyOrderNo ? m.fills.get(p.buyOrderNo) : undefined;
    const filled = f?.qty ?? 0;
    if (filled >= p.qty) return { kind: "confirmBuy", id: p.id, qty: filled, price: f!.price };
    if (m.nowMin >= T.buyEnd) return { kind: "cancelBuy", id: p.id, filledQty: filled, filledPrice: f?.price ?? 0 };
    return null;
  }

  if (p.status === "closing") {
    const f = p.sellOrderNo ? m.fills.get(p.sellOrderNo) : undefined;
    if (f && f.qty >= p.qty) return { kind: "confirmSell", id: p.id, price: f.price };
    // 버튼(팔기)·교체로 청산을 요청받았는데 아직 주문을 안 냈습니다.
    if (!p.sellOrderNo && inSession(m)) return { kind: "sell", id: p.id, reason: (p.sellReason as "target") ?? "manual" };
    return null;
  }

  // open
  const stopFill = p.stopOrderNo ? m.fills.get(p.stopOrderNo) : undefined;
  if (stopFill && stopFill.qty >= p.qty) return { kind: "stopFilled", id: p.id, price: stopFill.price };
  if (!inSession(m)) return null;

  if (p.holdUntil && m.today >= p.holdUntil && m.nowMin >= T.timeExit) return { kind: "sell", id: p.id, reason: "time" };

  const price = m.price.get(p.symbol);
  if (price !== undefined) {
    // 감시 모드는 손절가 이하, 스톱 모드는 스톱 지정가 아래(갭 하락으로 스톱이 못 채워질 때)면 시장가로 팝니다.
    const floor = p.stopMode === "watch" ? p.stopPrice : stopLimit(p.stopPrice) - 1;
    if (price <= floor) return { kind: "sell", id: p.id, reason: "stop" };
  }

  if (p.stopMode === "order") {
    if (!p.stopOrderNo || p.stopOrderDay !== m.today) {
      return { kind: "placeStop", id: p.id, condPrice: p.stopPrice, limitPrice: stopLimit(p.stopPrice) };
    }
    if (!m.openOrderNos.has(p.stopOrderNo) && !stopFill) return { kind: "stopMissing", id: p.id };
  }

  if (price !== undefined && price >= p.targetPrice && p.targetAlertedDay !== m.today) {
    return { kind: "targetAlert", id: p.id, price };
  }
  return null;
}

export type ApprovedPick = { id: number; symbol: string; buyHigh: number; qty: number };

/**
 * 승인된 추천 중 지금 매수 주문을 낼 것. 매수 구간(09:00~10:00)에만, 현금 순서대로.
 * 승인 때 정한 주수와 지금 현금으로 살 수 있는 주수 중 작은 쪽입니다.
 */
export function decideBuys(picks: readonly ApprovedPick[], m: MarketState, cash: number): { pickId: number; symbol: string; qty: number; price: number }[] {
  if (m.nowMin < T.open || m.nowMin >= T.buyEnd) return [];
  const out: { pickId: number; symbol: string; qty: number; price: number }[] = [];
  let left = cash;
  for (const p of picks) {
    const qty = Math.min(p.qty, qtyFor(p.buyHigh, left));
    if (qty < 1) continue;
    left -= qty * p.buyHigh;
    out.push({ pickId: p.id, symbol: p.symbol, qty, price: p.buyHigh });
  }
  return out;
}
