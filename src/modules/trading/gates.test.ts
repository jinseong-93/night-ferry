import { describe, expect, it } from "vitest";
import {
  allOf, inWindow, orderUnlocked, tradingDay, underDailyLimit, underOrderLimit,
} from "@/modules/trading/gates";
import type { Calendar } from "@/modules/calendar/tradingDay";

const cal: Calendar = new Map([["2026-09-28", true], ["2026-09-26", false]]);
/** KST 시각을 Date 로. KST = UTC+9 */
const kst = (d: string, h: number, m: number) =>
  new Date(`${d}T${String(h - 9).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);

describe("tradingDay", () => {
  it("거래일이면 통과", () => {
    expect(tradingDay("2026-09-28", cal).ok).toBe(true);
  });

  it("휴장일이면 막는다", () => {
    expect(tradingDay("2026-09-26", cal).ok).toBe(false);
  });

  it("달력에 없으면 막는다", () => {
    // 모르는 날을 열린 것으로 추측하면 휴장일에 주문이 나갑니다.
    const g = tradingDay("2026-12-25", cal);
    expect(g.ok).toBe(false);
    expect(g.ok === false && g.why).toContain("달력");
  });
});

describe("inWindow", () => {
  it("매수 구간이면 통과", () => {
    expect(inWindow("buy", kst("2026-09-28", 15, 45)).ok).toBe(true);
  });

  it("구간이 아니면 막고 현재 구간을 알려준다", () => {
    const g = inWindow("buy", kst("2026-09-28", 15, 10));
    expect(g.ok).toBe(false);
    expect(g.ok === false && g.why).toContain("screening");
  });
});

describe("orderUnlocked — 이중 잠금", () => {
  const base = { dryRun: false, mode: "paper" as const, realTradingUnlocked: false };

  it("DRY_RUN 이면 막는다", () => {
    const g = orderUnlocked({ ...base, dryRun: true } as never);
    expect(g.ok).toBe(false);
    expect(g.ok === false && g.why).toContain("DRY_RUN");
  });

  it("실전인데 잠금이 안 풀렸으면 막는다", () => {
    const g = orderUnlocked({ ...base, mode: "real" } as never);
    expect(g.ok).toBe(false);
    expect(g.ok === false && g.why).toContain("ALLOW_REAL_TRADING");
  });

  it("실전 + 잠금 해제면 통과", () => {
    expect(orderUnlocked({ ...base, mode: "real", realTradingUnlocked: true } as never).ok).toBe(true);
  });

  it("DRY_RUN 이 실전 잠금 해제보다 우선한다", () => {
    const g = orderUnlocked({ dryRun: true, mode: "real", realTradingUnlocked: true } as never);
    expect(g.ok).toBe(false);
  });
});

describe("한도", () => {
  it("하루 주문 한도", () => {
    expect(underDailyLimit(3, 4).ok).toBe(true);
    expect(underDailyLimit(4, 4).ok).toBe(false);
  });

  it("1회 주문 금액 한도", () => {
    expect(underOrderLimit(500_000, 500_000).ok).toBe(true);
    expect(underOrderLimit(500_001, 500_000).ok).toBe(false);
  });
});

describe("allOf", () => {
  it("전부 통과해야 통과", () => {
    expect(allOf({ ok: true }, { ok: true }).ok).toBe(true);
  });

  it("처음 막히는 곳에서 멈추고 그 이유를 돌려준다", () => {
    const g = allOf({ ok: true }, { ok: false, why: "첫 번째" }, { ok: false, why: "두 번째" });
    expect(g.ok === false && g.why).toBe("첫 번째");
  });
});
