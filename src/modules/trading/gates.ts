// 주문 전에 통과해야 하는 관문들.
//
// 순서가 의미를 가집니다. 싼 것부터 확인해 API 호출을 아끼고,
// 무엇보다 "왜 안 나갔는지"를 한 문장으로 돌려줘 텔레그램에 그대로 싣습니다.
import { canSendOrders, type Config } from "@/lib/config";
import { db } from "@/lib/db";
import { currentWindow, type Window } from "@/lib/market";
import { isTradingDay, type Calendar } from "@/modules/calendar/tradingDay";

export type Gate = { ok: true } | { ok: false; why: string };

const pass: Gate = { ok: true };
const block = (why: string): Gate => ({ ok: false, why });

/** 킬 스위치. 기본값이 꺼짐이라 켜야 돕니다. */
export async function botEnabled(): Promise<Gate> {
  const sql = db();
  const rows = await sql<{ enabled: boolean }[]>`select enabled from bot_settings where id = 1`;
  return rows[0]?.enabled ? pass : block("자동매매가 꺼져 있습니다 (/start 로 켜세요)");
}

/** 오늘이 거래일인가. 달력을 모르면 막습니다. */
export function tradingDay(day: string, cal: Calendar): Gate {
  return isTradingDay(day, cal) ? pass : block(`${day} 은 거래일이 아니거나 달력에 없습니다`);
}

/** 지금이 그 작업 구간인가. */
export function inWindow(expected: Window, now = new Date()): Gate {
  const w = currentWindow(now);
  return w === expected ? pass : block(`지금은 ${expected} 구간이 아닙니다 (현재 ${w})`);
}

/** 주문을 실제로 보내도 되는 상태인가. DRY_RUN 과 실전 이중 잠금. */
export function orderUnlocked(c: Config): Gate {
  const r = canSendOrders(c);
  return r.ok ? pass : block(r.why ?? "주문 잠금");
}

/** 하루 주문 횟수 한도. */
export function underDailyLimit(count: number, max: number): Gate {
  return count < max ? pass : block(`하루 주문 한도 ${max}회에 도달했습니다 (현재 ${count}회)`);
}

/** 1회 주문 금액 한도. */
export function underOrderLimit(amount: number, max: number): Gate {
  return amount <= max
    ? pass
    : block(`1회 주문 한도 초과: ${amount.toLocaleString()}원 > ${max.toLocaleString()}원`);
}

/** 여러 관문을 순서대로 통과시킵니다. 처음 막히는 곳에서 멈춥니다. */
export function allOf(...gates: Gate[]): Gate {
  for (const g of gates) if (!g.ok) return g;
  return pass;
}
