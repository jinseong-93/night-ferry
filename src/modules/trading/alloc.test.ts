// 자리당 예산. 메시지와 실제 매수가 **같은 수량**을 내야 합니다.
//
// 2026-09-30 에 갈라졌습니다. 메시지는 MAX_ORDER_KRW(33만원) 기준,
// 실제 매수는 예수금÷2(25만원) 기준이었습니다. 메시지에 예수금을 넘는
// 금액이 찍혔고, 그걸 보고 수동 매수하면 계산과 다른 수량을 삽니다.
import { describe, expect, it } from "vitest";
import { allocPerSlot, qtyFor, SLOTS } from "@/modules/trading";
import { candidateMessage } from "@/modules/notifier";

const CASH = 500_912;
const MAX = 330_000;

describe("allocPerSlot", () => {
  it("예수금을 자리 수로 나눈다", () => {
    expect(allocPerSlot({ cash: CASH, slots: 2, candidates: 2, maxOrderKrw: MAX })).toBe(250_456);
  });

  it("MAX_ORDER_KRW 를 넘지 않는다", () => {
    // 예수금이 많아도 1회 주문 한도가 우선입니다.
    expect(allocPerSlot({ cash: 10_000_000, slots: 2, candidates: 2, maxOrderKrw: MAX })).toBe(MAX);
  });

  it("후보가 1개여도 자리 수로 나눈다 — 몰아넣지 않는다", () => {
    // 통과 종목 수로 나누면 1종목만 통과한 날 자본 전부를 한 종목에 넣게 됩니다.
    expect(allocPerSlot({ cash: CASH, slots: 2, candidates: 1, maxOrderKrw: MAX })).toBe(250_456);
  });

  it("후보가 자리보다 많으면 그만큼 나눈다", () => {
    expect(allocPerSlot({ cash: CASH, slots: 2, candidates: 4, maxOrderKrw: MAX })).toBe(125_228);
  });

  it("예수금이 없으면 0 이다", () => {
    expect(allocPerSlot({ cash: 0, slots: 2, candidates: 2, maxOrderKrw: MAX })).toBe(0);
  });
});

describe("주문가능현금 기준", () => {
  // 2026-10-01: 예수금 총액은 500,912원이었지만 당일 매수분이 아직 안 빠져
  // 실제 주문가능액은 6,689원이었습니다. 총액으로 계산하면 살 수 없는
  // 수량을 주문하게 됩니다.
  it("자금이 없으면 1주도 못 산다", () => {
    const alloc = allocPerSlot({ cash: 6_689, slots: 2, candidates: 1, maxOrderKrw: MAX });
    expect(qtyFor(alloc, 47_650)).toBe(0);
    expect(qtyFor(alloc, 13_380)).toBe(0);
  });

  it("예수금 총액으로 계산하면 살 수 없는 수량이 나온다 — 예전 버그", () => {
    const wrong = allocPerSlot({ cash: 500_912, slots: 2, candidates: 1, maxOrderKrw: MAX });
    expect(qtyFor(wrong, 47_650)).toBe(5); // 실제로는 한 주도 못 삽니다
  });
});

describe("메시지 수량 = 실제 매수 수량", () => {
  const candidates = [
    { symbol: "005290", name: "동진쎄미켐", close: 47_650, market: "KOSDAQ" as const, reason: "" },
    { symbol: "452280", name: "한선엔지니어링", close: 13_380, market: "KOSDAQ" as const, reason: "" },
  ];

  it("메시지에 찍힌 총액이 예수금을 넘지 않는다", () => {
    const alloc = allocPerSlot({ cash: CASH, slots: SLOTS, candidates: candidates.length, maxOrderKrw: MAX });
    const total = candidates.reduce((sum, c) => sum + qtyFor(alloc, c.close) * c.close, 0);
    expect(total).toBeLessThanOrEqual(CASH);
  });

  it("MAX_ORDER_KRW 를 그대로 쓰면 예수금을 넘는다 — 예전 버그", () => {
    const total = candidates.reduce((sum, c) => sum + qtyFor(MAX, c.close) * c.close, 0);
    expect(total).toBeGreaterThan(CASH); // 607,020 > 500,912
  });

  it("메시지 본문의 수량이 계산과 일치한다", () => {
    const alloc = allocPerSlot({ cash: CASH, slots: SLOTS, candidates: candidates.length, maxOrderKrw: MAX });
    const { text } = candidateMessage({ candidates, allocPerSlot: alloc });
    // 250,456 / 47,650 = 5주,  250,456 / 13,380 = 18주
    expect(text).toContain("× 5주");
    expect(text).toContain("× 18주");
  });
});
