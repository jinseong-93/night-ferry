// 매매 엔진. 매수와 청산 두 사이클로 나뉩니다.
//
// 다른 모듈이 이 모듈을 호출하지 않습니다. 이쪽이 필요한 것을 가져다 씁니다.
//
// 안전 원칙 (CLAUDE.md)
//  - LLM 출력을 주문에 직접 연결하지 않습니다. 여기 규칙만이 주문을 냅니다
//  - 주문 전에 DB 에 먼저 기록하고 idem_key 충돌이면 건너뜁니다
//  - 기본값은 항상 안전한 쪽입니다 (킬스위치 꺼짐, DRY_RUN, 실전 이중잠금)
import type { Broker } from "@/lib/broker/types";
import { ORD_DVSN } from "@/lib/broker/kis";
import { getConfig } from "@/lib/config";
import { writeLog } from "@/lib/db";
import { kstDate } from "@/lib/market";
import type { Market } from "@/modules/backtest/cost";
import type { Calendar } from "@/modules/calendar/tradingDay";
import { nextTradingDay } from "@/modules/calendar/tradingDay";
import * as gates from "@/modules/trading/gates";
import {
  boughtOn, countOrdersToday, markDryRun, markFailed, markSent, reserveOrder,
  type PlannedOrder,
} from "@/modules/trading/orders";

// 주문 기록 다루는 함수는 여기서 내보냅니다. 라우트가 orders.ts 를 직접 알 필요가 없습니다.
export {
  boughtOn, countOrdersToday, idemKey, reconcileFills,
  type OrderSide, type OrderStatus, type PlannedOrder,
} from "@/modules/trading/orders";

export type BuyCandidate = {
  symbol: string;
  name?: string;
  market: Market;
  /** 당일 종가. 시간외 종가 구간에서는 이 가격으로 체결됩니다. */
  close: number;
  reason: string;
};

export type OrderOutcome = {
  symbol: string;
  qty: number;
  status: "sent" | "failed" | "dry_run" | "skipped";
  detail: string;
};

export type CycleResult = {
  ran: boolean;
  /** 실행하지 않았다면 그 이유 */
  why?: string;
  outcomes: OrderOutcome[];
};

/**
 * 자리 수. docs/DECISIONS.md D3 확정값입니다.
 *
 * 스크리닝 라우트와 매수 라우트가 같은 값을 써야 메시지의 수량과
 * 실제 매수 수량이 맞습니다. 두 곳에 따로 두지 마세요.
 */
export const SLOTS = 2;

/**
 * 한 자리에 쓸 수 있는 예산.
 *
 * **이 함수가 유일한 정의입니다.** 매수 사이클과 텔레그램 메시지가 같이 씁니다.
 * 두 곳에서 따로 계산하다가 2026-09-30 에 메시지가 33만원(MAX_ORDER_KRW) 기준,
 * 실제 매수는 25만원(예수금÷2) 기준으로 갈라졌습니다. 메시지에 적힌 수량이
 * 예수금을 넘어, 그걸 보고 수동 매수하면 계산과 다른 수량을 사게 됩니다.
 *
 * 후보가 자리보다 많으면 자리 수를 늘려 나눕니다. 통과 종목 수로 나누면
 * 1종목만 통과한 날 자본 전부를 한 종목에 넣게 됩니다.
 */
export function allocPerSlot(opts: {
  cash: number;
  /** D3 확정값은 2 입니다 */
  slots: number;
  /** 후보 수. 자리보다 많으면 그만큼 나눕니다 */
  candidates: number;
  maxOrderKrw: number;
}): number {
  const slots = Math.max(opts.slots, opts.candidates);
  return Math.min(Math.floor(opts.cash / slots), opts.maxOrderKrw);
}

/** 자리 예산으로 살 수 있는 주수. 1주도 못 사면 0 입니다. */
export function qtyFor(alloc: number, price: number): number {
  return price > 0 ? Math.floor(alloc / price) : 0;
}

const notRun = (why: string): CycleResult => ({ ran: false, why, outcomes: [] });

/**
 * 매수 사이클. 15:40~16:00 시간외 종가 구간에 돕니다.
 *
 * 승인된 후보만 받습니다. 스크리닝 결과를 그대로 넣지 마세요 —
 * 텔레그램 승인을 거친 목록이어야 합니다.
 */
export async function runBuyCycle(opts: {
  broker: Broker;
  approved: readonly BuyCandidate[];
  calendar: Calendar;
  /** 자리 수. D3 확정값은 2 입니다. */
  slots: number;
  /** 구간 확인을 건너뜁니다. 테스트·수동 실행용입니다. */
  ignoreWindow?: boolean;
  now?: Date;
}): Promise<CycleResult> {
  const c = getConfig();
  const now = opts.now ?? new Date();
  const today = kstDate(now);

  const pre = gates.allOf(
    await gates.botEnabled(),
    gates.tradingDay(today, opts.calendar),
    opts.ignoreWindow ? { ok: true } : gates.inWindow("buy", now),
  );
  if (!pre.ok) {
    await writeLog("buy_cycle", "skipped", pre.why);
    return notRun(pre.why);
  }

  if (opts.approved.length === 0) {
    const why = "승인된 종목이 없습니다";
    await writeLog("buy_cycle", "skipped", why);
    return notRun(why);
  }

  const balance = await opts.broker.getBalance();
  const sendGate = gates.orderUnlocked(c);
  let placed = await countOrdersToday(today);

  // 자리 수로 나눕니다. 후보가 적으면 나머지는 현금으로 남습니다.
  const alloc = allocPerSlot({
    cash: balance.cash,
    slots: opts.slots,
    candidates: opts.approved.length,
    maxOrderKrw: c.maxOrderKrw,
  });

  const outcomes: OrderOutcome[] = [];

  for (const cand of opts.approved.slice(0, opts.slots)) {
    const qty = qtyFor(alloc, cand.close);
    if (qty < 1) {
      outcomes.push({
        symbol: cand.symbol, qty: 0, status: "skipped",
        detail: `1주도 못 삽니다 (배분 ${alloc.toLocaleString()}원, 주가 ${cand.close.toLocaleString()}원)`,
      });
      continue;
    }

    const amount = qty * cand.close;
    const limit = gates.allOf(
      gates.underDailyLimit(placed, c.maxOrdersPerDay),
      gates.underOrderLimit(amount, c.maxOrderKrw),
    );
    if (!limit.ok) {
      outcomes.push({ symbol: cand.symbol, qty, status: "skipped", detail: limit.why });
      continue;
    }

    const plan: PlannedOrder = {
      krxDay: today, symbol: cand.symbol, side: "buy", qty,
      refPrice: cand.close, market: cand.market, reason: cand.reason,
    };
    const id = await reserveOrder(plan, c.mode, !sendGate.ok);
    if (id === null) {
      outcomes.push({ symbol: cand.symbol, qty, status: "skipped", detail: "오늘 이미 처리한 주문" });
      continue;
    }

    if (!sendGate.ok) {
      await markDryRun(id, sendGate.why);
      outcomes.push({ symbol: cand.symbol, qty, status: "dry_run", detail: sendGate.why });
      placed++;
      continue;
    }

    try {
      const { orderNo } = await opts.broker.placeOrder({
        symbol: cand.symbol, side: "buy", qty,
        // 시간외 종가는 당일 종가로 체결되는 별도 주문구분입니다.
        // ⚠️ 코드값이 미확인입니다. lib/broker/kis.ts 주석 참고.
        ordDvsn: ORD_DVSN.시간외종가,
        price: cand.close,
      });
      await markSent(id, orderNo);
      outcomes.push({ symbol: cand.symbol, qty, status: "sent", detail: `주문번호 ${orderNo}` });
      placed++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await markFailed(id, msg);
      outcomes.push({ symbol: cand.symbol, qty, status: "failed", detail: msg });
    }
  }

  await writeLog("buy_cycle", "done", outcomes.map((o) => `${o.symbol} ${o.status}`).join(" | "));
  return { ran: true, outcomes };
}

/**
 * 청산 사이클. 장 시작 전에 시장가 매도를 걸어 시초가에 체결되게 합니다.
 *
 * D2 확정: 갭을 보지 않고 무조건 시초가에 전량 매도합니다.
 * 분봉 검증에서 1분만 기다려도 0.67%p 가 날아갔습니다.
 *
 * 08:30~09:00 동시호가 접수 시간에 실행해야 시초가에 체결됩니다.
 * 09:00 이후에 돌리면 이미 늦습니다.
 */
export async function runExitCycle(opts: {
  broker: Broker;
  calendar: Calendar;
  /** 이 날짜에 산 것을 팝니다. 생략하면 직전 거래일을 찾습니다. */
  buyDay?: string;
  now?: Date;
}): Promise<CycleResult> {
  const c = getConfig();
  const now = opts.now ?? new Date();
  const today = kstDate(now);

  const pre = gates.allOf(
    await gates.botEnabled(),
    gates.tradingDay(today, opts.calendar),
  );
  if (!pre.ok) {
    await writeLog("exit_cycle", "skipped", pre.why);
    return notRun(pre.why);
  }

  // 매수일을 찾습니다. 오늘이 청산일이므로 오늘 이전의 거래일입니다.
  let buyDay = opts.buyDay;
  if (!buyDay) {
    for (let back = 1; back <= 14 && !buyDay; back++) {
      const d = new Date(now.getTime() - back * 86_400_000);
      const cand = kstDate(d);
      if (nextTradingDay(cand, opts.calendar) === today) buyDay = cand;
    }
  }
  if (!buyDay) {
    const why = "직전 거래일을 찾을 수 없습니다 (달력 확인 필요)";
    await writeLog("exit_cycle", "skipped", why);
    return notRun(why);
  }

  const bought = await boughtOn(buyDay);
  if (bought.length === 0) {
    const why = `${buyDay} 에 매수한 종목이 없습니다`;
    await writeLog("exit_cycle", "skipped", why);
    return notRun(why);
  }

  // 실제 보유 수량을 증권사에서 확인합니다. 미체결이 있을 수 있습니다.
  const balance = await opts.broker.getBalance();
  const held = new Map(balance.holdings.map((h) => [h.symbol, h]));
  const sendGate = gates.orderUnlocked(c);
  const outcomes: OrderOutcome[] = [];

  for (const b of bought) {
    const h = held.get(b.symbol);
    const qty = h?.qty ?? 0;
    if (qty < 1) {
      outcomes.push({
        symbol: b.symbol, qty: 0, status: "skipped",
        detail: "보유 수량 없음 (매수 미체결로 보임)",
      });
      continue;
    }

    const plan: PlannedOrder = {
      krxDay: today, symbol: b.symbol, side: "sell", qty,
      refPrice: h?.currentPrice ?? 0, market: b.market,
      reason: "시초가 청산 (D2)",
    };
    const id = await reserveOrder(plan, c.mode, !sendGate.ok);
    if (id === null) {
      outcomes.push({ symbol: b.symbol, qty, status: "skipped", detail: "오늘 이미 처리한 주문" });
      continue;
    }

    if (!sendGate.ok) {
      await markDryRun(id, sendGate.why);
      outcomes.push({ symbol: b.symbol, qty, status: "dry_run", detail: sendGate.why });
      continue;
    }

    try {
      // 시장가로 냅니다. 장 시작 전에 내면 동시호가에 들어가 시초가에 체결됩니다.
      const { orderNo } = await opts.broker.placeOrder({
        symbol: b.symbol, side: "sell", qty, ordDvsn: ORD_DVSN.시장가,
      });
      await markSent(id, orderNo);
      outcomes.push({ symbol: b.symbol, qty, status: "sent", detail: `주문번호 ${orderNo}` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await markFailed(id, msg);
      outcomes.push({ symbol: b.symbol, qty, status: "failed", detail: msg });
    }
  }

  await writeLog("exit_cycle", "done", outcomes.map((o) => `${o.symbol} ${o.status}`).join(" | "));
  return { ran: true, outcomes };
}
