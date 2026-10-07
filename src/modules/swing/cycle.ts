// 테마 스윙 장중 실행(5분마다). tick.ts 가 정한 할 일을 실제 주문·기록·알림으로 옮깁니다.
//
// ⚠️ 실전 주문을 냅니다. 잠금은 테마 계좌용(SWING_DRY_RUN·SWING_ALLOW_REAL_TRADING)이고 기본은 잠김입니다.
// 주문 전에 swing_orders 에 먼저 기록하고 idem_key 가 겹치면 건너뜁니다(안전 규칙 3).
// 한 포지션이 실패해도 나머지는 계속 처리합니다. 실패는 텔레그램과 run_logs 로 알립니다.
import { canSendOrders, getSwingConfig } from "@/lib/config";
import { KisBroker, ORD_DVSN } from "@/lib/broker/kis";
import { writeLog } from "@/lib/db";
import { kstMinutes } from "@/lib/market";
import { isTradingDay, type Calendar } from "@/modules/calendar/tradingDay";
import { sendMessage } from "@/modules/notifier/telegram";
import { fetchDayQuote } from "@/modules/screener/kisAdapter";
import { holdUntil, levelPrices } from "@/modules/swing/rules";
import {
  approvedWithoutPosition, createPosition, expirePending, loadActivePositions, markSwingOrder, reserveSwingOrder,
  sentSellOrder, swingPaused, updatePosition, type ActivePos,
} from "@/modules/swing/store";
import { decide, decideBuys, stopLimit, T, type Action, type MarketState } from "@/modules/swing/tick";

const won = (v: number) => `${Math.round(v).toLocaleString()}원`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const REASON: Record<string, string> = { stop: "손절", time: "시간 청산", target: "익절", swap: "교체", manual: "수동" };

/** 증권사에서 쓰는 것만. 테스트에서 가짜로 바꿔 끼웁니다. */
export type SwingBroker = Pick<KisBroker, "getBalance" | "placeOrder" | "cancelOrder" | "openOrders" | "getFills">;
type Notify = (text: string, opts?: Parameters<typeof sendMessage>[1]) => Promise<unknown>;

type Ctx = {
  today: string; nowMin: number; cal: Calendar; broker: SwingBroker; send: { ok: boolean; why?: string }; m: MarketState; notify: Notify;
};

export async function runSwingTick(opts: {
  today: string; calendar: Calendar; now?: Date;
  /** 생략하면 실제 것. 시나리오 시험에서만 바꿉니다 */
  broker?: SwingBroker; quote?: (symbol: string) => Promise<number>; notify?: Notify;
}): Promise<{ ran: boolean; why: string; done: string[] }> {
  const { today, calendar: cal } = opts;
  if (!isTradingDay(today, cal)) return { ran: false, why: `${today} 은 거래일이 아니거나 달력에 없습니다`, done: [] };
  const nowMin = kstMinutes(opts.now);
  if (nowMin < T.open) return { ran: false, why: "장 시작 전", done: [] };

  const cfg = getSwingConfig();
  const send = canSendOrders(cfg);
  const broker = opts.broker ?? new KisBroker(getSwingConfig);
  const notify = opts.notify ?? sendMessage;
  const quote = opts.quote ?? (async (sym: string) => (await fetchDayQuote(sym)).close);
  const positions = await loadActivePositions();
  const approved = nowMin < T.buyEnd ? await approvedWithoutPosition(today) : [];
  if (positions.length === 0 && approved.length === 0) {
    if (nowMin >= T.buyEnd) await expirePending(today);
    return { ran: false, why: "할 일 없음 (보유·승인 없음)", done: [] };
  }

  // 시장 상태. 체결·미체결은 계좌 기준, 현재가는 종목별 조회입니다.
  const fills = new Map<string, { qty: number; price: number }>();
  /** 종목별 오늘 매도 체결. 스톱이 새 주문번호로 체결되거나 본인이 앱에서 판 경우를 잡습니다. */
  const soldToday = new Map<string, { qty: number; amount: number }>();
  for (const f of await broker.getFills(today, today)) {
    fills.set(f.orderNo, { qty: f.qty, price: f.price });
    if (f.side === "sell") {
      const s0 = soldToday.get(f.symbol) ?? { qty: 0, amount: 0 };
      soldToday.set(f.symbol, { qty: s0.qty + f.qty, amount: s0.amount + f.amount });
    }
  }
  const openOrderNos = new Set((await broker.openOrders()).map((o) => o.orderNo));
  const price = new Map<string, number>();
  for (const p of positions) {
    try {
      const q = await quote(p.symbol);
      if (q > 0) price.set(p.symbol, q);
    } catch (e) {
      await writeLog("swing_tick", "error", `시세 ${p.symbol}: ${errText(e)}`);
    }
  }
  const ctx: Ctx = { today, nowMin, cal, broker, send, notify, m: { today, nowMin, price, fills, openOrderNos } };
  const done: string[] = [];

  // 1. 신규 매수 (승인분, 09:00~10:00). 정지 중이면 사지 않습니다.
  if (approved.length > 0) {
    const paused = await swingPaused();
    if (paused.paused) {
      done.push(`매수 건너뜀 — 정지 중 (${paused.reason ?? ""})`);
    } else {
      const { cash } = await broker.getBalance();
      for (const b of decideBuys(approved, ctx.m, cash)) {
        const pick = approved.find((a) => a.id === b.pickId)!;
        const r = await safely(ctx, `매수 ${b.symbol}`, () => buy(ctx, pick, b.qty, b.price));
        if (r) done.push(r);
      }
    }
  }

  // 2. 보유 포지션마다 할 일.
  // 기록은 보유인데 계좌에 그 종목이 없으면 이미 팔린 것입니다(스톱이 새 주문번호로 체결, 앱에서 직접 매도 등).
  // 그대로 두면 없는 주식을 계속 팔려고 합니다.
  const held = new Map((await broker.getBalance()).holdings.map((h) => [h.symbol, h.qty]));
  for (const p of positions) {
    if (p.status !== "buying" && (held.get(p.symbol) ?? 0) === 0) {
      const sold = soldToday.get(p.symbol);
      const r = await safely(ctx, `청산 확인 ${p.symbol}`, () =>
        closed(ctx, p, sold ? (p.sellReason ?? "stop") : "manual", sold && sold.qty > 0 ? Math.round(sold.amount / sold.qty) : 0, today));
      if (r) done.push(r);
      continue;
    }
    const action = decide(p, ctx.m);
    if (!action) continue;
    const r = await safely(ctx, `${action.kind} ${p.symbol}`, () => run(ctx, p, action));
    if (r) done.push(r);
  }

  if (nowMin >= T.buyEnd) await expirePending(today);
  return { ran: true, why: done.length ? done.join(" · ") : "변화 없음", done };
}

async function safely(ctx: Ctx, label: string, f: () => Promise<string | null>): Promise<string | null> {
  try {
    return await f();
  } catch (e) {
    const msg = `${label} 실패: ${errText(e)}`;
    await writeLog("swing_tick", "error", msg);
    await ctx.notify(`❗ 테마 스윙 ${msg}`).catch(() => undefined);
    return msg;
  }
}

/** 실제로 보내거나(잠금 해제) 기록만 합니다(잠김). 보냈으면 주문번호를 돌려줍니다. */
async function placeRecorded(ctx: Ctx, rec: Parameters<typeof reserveSwingOrder>[0], order: Parameters<SwingBroker["placeOrder"]>[0]): Promise<{ orderNo: string; orgNo?: string } | "dup" | "dry"> {
  const id = await reserveSwingOrder({ ...rec, dryRun: !ctx.send.ok });
  if (id === null) return "dup";
  if (!ctx.send.ok) {
    await markSwingOrder(id, { status: "dry_run", error: ctx.send.why });
    return "dry";
  }
  try {
    const r = await ctx.broker.placeOrder(order);
    await markSwingOrder(id, { status: "sent", orderNo: r.orderNo, orgNo: r.orgNo });
    return r;
  } catch (e) {
    await markSwingOrder(id, { status: "failed", error: errText(e) });
    throw e;
  }
}

async function buy(ctx: Ctx, pick: { id: number; symbol: string; name: string; stop: number; target: number }, qty: number, price: number): Promise<string> {
  const posId = await createPosition({ pickId: pick.id, symbol: pick.symbol, qty, stop: pick.stop, target: pick.target });
  if (posId === null) return `${pick.symbol} 이미 매수 진행 중`;
  const r = await placeRecorded(ctx,
    { idemKey: `swing:buy:${pick.id}`, day: ctx.today, positionId: posId, symbol: pick.symbol, side: "buy", kind: "buy", qty, price, condPrice: null, dryRun: false },
    { symbol: pick.symbol, side: "buy", qty, price, ordDvsn: ORD_DVSN.지정가 });
  if (r === "dup") return `${pick.symbol} 매수 주문 중복 — 건너뜀`;
  if (r === "dry") {
    await updatePosition(posId, { status: "cancelled", stop_note: `잠김: ${ctx.send.why ?? ""}` });
    await ctx.notify(`🔒 테마 스윙 ${pick.name} 매수를 기록만 했습니다 (${ctx.send.why ?? "잠김"})`);
    return `${pick.symbol} 매수 기록만 (잠김)`;
  }
  await updatePosition(posId, { buy_order_no: r.orderNo, buy_orgno: r.orgNo ?? "" });
  await ctx.notify(`🛒 ${pick.name} (${pick.symbol}) 매수 주문 — ${won(price)} 지정가 × ${qty}주. 10:00 까지 안 채워지면 취소합니다.`);
  return `${pick.symbol} 매수 주문 ${qty}주`;
}

async function run(ctx: Ctx, p: ActivePos, a: Action): Promise<string | null> {
  switch (a.kind) {
    case "confirmBuy":
      return openAndProtect(ctx, p, a.qty, a.price);

    case "cancelBuy": {
      if (p.buyOrderNo && p.buyOrgNo && ctx.m.openOrderNos.has(p.buyOrderNo)) {
        await ctx.broker.cancelOrder({ orderNo: p.buyOrderNo, orgNo: p.buyOrgNo, ordDvsn: ORD_DVSN.지정가 });
      }
      if (a.filledQty > 0) return openAndProtect(ctx, p, a.filledQty, a.filledPrice);
      await updatePosition(p.id, { status: "cancelled" });
      await ctx.notify(`⌛ ${p.name} (${p.symbol}) 10:00 까지 체결되지 않아 매수를 취소했습니다.`);
      return `${p.symbol} 매수 취소`;
    }

    case "placeStop": {
      if (!ctx.send.ok) {
        // 잠긴 상태에서는 스톱을 걸 수 없으니 감시로 둡니다(감시 매도도 기록만 됩니다).
        await updatePosition(p.id, { stop_mode: "watch", stop_note: `잠김: ${ctx.send.why ?? ""}` });
        return `${p.symbol} 감시 모드 (잠김)`;
      }
      try {
        const r = await placeRecorded(ctx,
          { idemKey: `swing:stop:${p.id}:${ctx.today}`, day: ctx.today, positionId: p.id, symbol: p.symbol, side: "sell", kind: "stop", qty: p.qty, price: a.limitPrice, condPrice: a.condPrice, dryRun: false },
          { symbol: p.symbol, side: "sell", qty: p.qty, price: a.limitPrice, condPrice: a.condPrice, ordDvsn: ORD_DVSN.스톱지정가 });
        if (r === "dup" || r === "dry") return null;
        await updatePosition(p.id, { stop_order_no: r.orderNo, stop_orgno: r.orgNo ?? "", stop_order_day: ctx.today });
        return `${p.symbol} 스톱 ${won(a.condPrice)} 걸음`;
      } catch (e) {
        // 손절이 비면 안 됩니다. 스톱이 거부되면 바로 5분 감시로 넘깁니다.
        await updatePosition(p.id, { stop_mode: "watch", stop_note: `스톱 거부: ${errText(e)}` });
        await ctx.notify(`⚠️ ${p.name} 스톱 주문이 거부돼 5분 감시로 바꿨습니다\n손절가 ${won(p.stopPrice)} 이하에서 시장가로 팝니다\n\n${errText(e)}`);
        return `${p.symbol} 스톱 거부 → 감시`;
      }
    }

    case "stopMissing":
      await updatePosition(p.id, { stop_mode: "watch", stop_note: "스톱 주문이 미체결 목록에서 사라짐" });
      await ctx.notify(`⚠️ ${p.name} 스톱 주문이 사라져 5분 감시로 바꿨습니다. 손절가 ${won(p.stopPrice)}.`);
      return `${p.symbol} 스톱 사라짐 → 감시`;

    case "stopFilled":
      return closed(ctx, p, "stop", a.price, ctx.today);

    case "sell":
      return sell(ctx, p, a.reason);

    case "confirmSell":
      return closed(ctx, p, p.sellReason ?? "manual", a.price, ctx.today);

    case "targetAlert":
      await updatePosition(p.id, { target_alerted_day: ctx.today });
      await ctx.notify(`🎯 ${p.name} (${p.symbol}) 목표가 ${won(p.targetPrice)} 도달 — 현재 ${won(a.price)}\n팔지 더 들고 갈지 정하세요. 손절·시간 청산은 계속됩니다.`, {
        buttons: [[{ text: "지금 팔기", data: `sw:sell:${p.id}` }]],
      });
      return `${p.symbol} 목표가 알림`;
  }
}

/**
 * 체결 확정 → 같은 회차에 바로 스톱. 다음 회차로 미루면 최대 5분 동안 손절이 빕니다.
 */
async function openAndProtect(ctx: Ctx, p: ActivePos, qty: number, price: number): Promise<string> {
  const { msg, stop } = await open(ctx, p, qty, price);
  const opened: ActivePos = { ...p, status: "open", qty, buyPrice: price, stopPrice: stop, stopOrderNo: null, stopOrderDay: null };
  const stopMsg = await run(ctx, opened, { kind: "placeStop", id: p.id, condPrice: stop, limitPrice: stopLimit(stop) });
  return stopMsg ? `${msg} · ${stopMsg}` : msg;
}

/** 체결 확정 → 체결가 기준 손절·목표 재계산 → 시간 청산일. */
async function open(ctx: Ctx, p: ActivePos, qty: number, price: number): Promise<{ msg: string; stop: number }> {
  const { stop, target } = levelPrices(price, { stopRate: p.stopRate, targetRate: p.targetRate });
  const until = holdUntil(ctx.today, ctx.cal);
  await updatePosition(p.id, { status: "open", qty, buy_price: price, bought_day: ctx.today, stop_price: stop, target_price: target, hold_until: until });
  await ctx.notify([
    `✅ ${p.name} (${p.symbol}) ${qty}주 @ ${won(price)} 체결`,
    `   손절 ${won(stop)} · 목표 ${won(target)} · ${until ? `${until} 15:10 정리` : "⚠️ 달력을 몰라 시간 청산일 없음"}`,
  ].join("\n"));
  return { msg: `${p.symbol} 체결 ${qty}주`, stop };
}

async function sell(ctx: Ctx, p: ActivePos, reason: string): Promise<string | null> {
  // 이미 나간 매도가 있으면 새로 내지 않습니다. 체결을 기다립니다.
  const existing = await sentSellOrder(p.id);
  if (existing) {
    if (p.status !== "closing" || p.sellOrderNo !== existing) await updatePosition(p.id, { status: "closing", sell_order_no: existing, sell_reason: reason });
    return null;
  }
  // 같은 수량에 매도 두 개를 걸 수 없습니다. 살아 있는 스톱을 먼저 취소합니다.
  if (p.stopOrderNo && p.stopOrgNo && ctx.m.openOrderNos.has(p.stopOrderNo) && ctx.send.ok) {
    await ctx.broker.cancelOrder({ orderNo: p.stopOrderNo, orgNo: p.stopOrgNo, ordDvsn: ORD_DVSN.스톱지정가 });
  }
  // 실패하면 다음 tick 에 다시 시도할 수 있게 분 단위로 키를 둡니다. 이미 나간 주문은 위에서 걸러집니다.
  const r = await placeRecorded(ctx,
    { idemKey: `swing:sell:${p.id}:${ctx.today}:${ctx.nowMin}`, day: ctx.today, positionId: p.id, symbol: p.symbol, side: "sell", kind: "sell", qty: p.qty, price: null, condPrice: null, dryRun: false },
    { symbol: p.symbol, side: "sell", qty: p.qty, ordDvsn: ORD_DVSN.시장가 });
  if (r === "dup") return null;
  if (r === "dry") {
    await ctx.notify(`🔒 테마 스윙 ${p.name} ${REASON[reason] ?? reason} 매도를 기록만 했습니다 (${ctx.send.why ?? "잠김"})`);
    return `${p.symbol} ${reason} 매도 기록만 (잠김)`;
  }
  await updatePosition(p.id, { status: "closing", sell_order_no: r.orderNo, sell_reason: reason });
  await ctx.notify(`📤 ${p.name} (${p.symbol}) ${REASON[reason] ?? reason} — ${p.qty}주 시장가 매도`);
  return `${p.symbol} ${reason} 매도 주문`;
}

async function closed(ctx: Ctx, p: ActivePos, reason: string, price: number, today: string): Promise<string> {
  await updatePosition(p.id, { status: "closed", sell_reason: reason, sold_day: today, ...(price > 0 ? { sell_price: price } : {}) });
  const r = p.buyPrice && price > 0 ? price / p.buyPrice - 1 : null;
  await ctx.notify(`🏁 ${p.name} (${p.symbol}) ${REASON[reason] ?? reason}${price > 0 ? ` 체결 @ ${won(price)}` : " — 계좌에 없어 청산으로 처리 (가격 모름)"}${r === null ? "" : ` (${r >= 0 ? "+" : ""}${(r * 100).toFixed(2)}%, 비용 전)`}`);
  return `${p.symbol} 청산 (${reason})`;
}
