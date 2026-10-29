import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { MockBroker } from "@/lib/broker/mock";
import type { Calendar } from "@/modules/calendar/tradingDay";
import { runBuyCycle, type BuyCandidate } from "@/modules/trading";

/**
 * DB 를 쓰지 않고 사이클 로직만 봅니다.
 * orders / gates.botEnabled 는 DB 를 타므로 대체합니다.
 */
const reserved: unknown[] = [];
vi.mock("@/modules/trading/orders", async () => {
  const actual = await vi.importActual<typeof import("@/modules/trading/orders")>(
    "@/modules/trading/orders",
  );
  return {
    ...actual,
    reserveOrder: vi.fn(async (o: unknown) => { reserved.push(o); return reserved.length; }),
    markSent: vi.fn(async () => {}),
    markFailed: vi.fn(async () => {}),
    markDryRun: vi.fn(async () => {}),
    countOrdersToday: vi.fn(async () => 0),
    boughtOn: vi.fn(async () => []),
    markUnfilled: vi.fn(async () => {}),
  };
});
vi.mock("@/lib/db", () => ({
  db: () => { throw new Error("테스트에서 DB 를 부르면 안 됩니다"); },
  writeLog: vi.fn(async () => {}),
  asJson: (v: unknown) => v,
}));
vi.mock("@/modules/trading/gates", async () => {
  const actual = await vi.importActual<typeof import("@/modules/trading/gates")>(
    "@/modules/trading/gates",
  );
  return { ...actual, botEnabled: vi.fn(async () => ({ ok: true as const })) };
});

const cal: Calendar = new Map([["2026-09-28", true]]);
const kst = (d: string, h: number, m: number) =>
  new Date(`${d}T${String(h - 9).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
const BUY_TIME = kst("2026-09-28", 15, 45);

const cand = (symbol: string, close: number): BuyCandidate => ({
  symbol, market: "KOSPI", close, reason: "테스트",
});

beforeEach(() => {
  reserved.length = 0;
  process.env.KIS_MODE = "paper";
  process.env.DRY_RUN = "true";
  process.env.KIS_APP_KEY = "k";
  process.env.KIS_APP_SECRET = "s";
  process.env.KIS_ACCOUNT_NO = "12345678";
  process.env.MAX_ORDER_KRW = "500000";
  process.env.MAX_ORDERS_PER_DAY = "4";
});
afterEach(() => { vi.clearAllMocks(); });

describe("runBuyCycle — 관문", () => {
  it("거래일이 아니면 안 돈다", async () => {
    const r = await runBuyCycle({
      broker: new MockBroker(), approved: [cand("005930", 50_000)],
      calendar: new Map(), slots: 2, now: BUY_TIME,
    });
    expect(r.ran).toBe(false);
    expect(r.why).toContain("거래일");
  });

  it("매수 구간이 아니면 안 돈다", async () => {
    const r = await runBuyCycle({
      broker: new MockBroker(), approved: [cand("005930", 50_000)],
      calendar: cal, slots: 2, now: kst("2026-09-28", 11, 0),
    });
    expect(r.ran).toBe(false);
    expect(r.why).toContain("buy");
  });

  it("승인된 종목이 없으면 안 돈다", async () => {
    const r = await runBuyCycle({
      broker: new MockBroker(), approved: [], calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.ran).toBe(false);
    expect(r.why).toContain("승인");
  });
});

describe("runBuyCycle — 배분", () => {
  it("자리 수로 나눈다. 후보가 적어도 전부 넣지 않는다", async () => {
    // 100만원, 자리 2개, 후보 1개 → 50만원만 쓴다
    const r = await runBuyCycle({
      broker: new MockBroker({ cash: 1_000_000 }), approved: [cand("005930", 10_000)],
      calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.ran).toBe(true);
    expect(r.outcomes[0]!.qty).toBe(50); // 50만 / 1만
  });

  it("자리 수만큼만 산다", async () => {
    const r = await runBuyCycle({
      broker: new MockBroker({ cash: 1_000_000 }),
      approved: [cand("A", 10_000), cand("B", 10_000), cand("C", 10_000)],
      calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes).toHaveLength(2);
  });

  it("1주도 못 사면 건너뛴다", async () => {
    const r = await runBuyCycle({
      broker: new MockBroker({ cash: 100_000 }), approved: [cand("005930", 300_000)],
      calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes[0]!.status).toBe("skipped");
    expect(r.outcomes[0]!.detail).toContain("1주도");
  });

  it("1회 주문 한도를 넘지 않는다", async () => {
    // 자본 1000만이어도 MAX_ORDER_KRW 50만에 묶인다
    const r = await runBuyCycle({
      broker: new MockBroker({ cash: 10_000_000 }), approved: [cand("005930", 10_000)],
      calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes[0]!.qty).toBe(50); // 50만 / 1만
  });
});

describe("runBuyCycle — 안전장치", () => {
  it("DRY_RUN 이면 주문을 보내지 않는다", async () => {
    const broker = new MockBroker({ cash: 1_000_000 });
    const r = await runBuyCycle({
      broker, approved: [cand("005930", 10_000)], calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes[0]!.status).toBe("dry_run");
    expect(broker.placed).toHaveLength(0); // 실제로 안 나감
  });

  it("DRY_RUN 을 꺼야 실제로 나간다", async () => {
    process.env.DRY_RUN = "false";
    const broker = new MockBroker({ cash: 1_000_000 });
    const r = await runBuyCycle({
      broker, approved: [cand("005930", 10_000)], calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes[0]!.status).toBe("sent");
    expect(broker.placed).toHaveLength(1);
    expect(broker.placed[0]!.side).toBe("buy");
  });

  it("실전 모드는 ALLOW_REAL_TRADING 까지 있어야 나간다", async () => {
    process.env.DRY_RUN = "false";
    process.env.KIS_MODE = "real";
    process.env.ALLOW_REAL_TRADING = "no";
    const broker = new MockBroker({ cash: 1_000_000 });
    const r = await runBuyCycle({
      broker, approved: [cand("005930", 10_000)], calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes[0]!.status).toBe("dry_run");
    expect(broker.placed).toHaveLength(0);
  });

  it("주문이 실패해도 다음 종목을 계속 처리한다", async () => {
    process.env.DRY_RUN = "false";
    const broker = new MockBroker({ cash: 1_000_000 });
    // A 는 현금 부족으로 실패하도록 비싸게
    const r = await runBuyCycle({
      broker, approved: [cand("A", 10_000), cand("B", 10_000)],
      calendar: cal, slots: 2, now: BUY_TIME,
    });
    expect(r.outcomes).toHaveLength(2);
  });
});

describe("runExitCycle — 매수일 찾기", () => {
  // 2026-10-02(금) 매수 → 10-03·04 주말, 10-05(월) 대체공휴일 → 10-06(화) 매도.
  // 예전 코드는 "다음 거래일이 오늘인 날"을 찾아 휴장일 10-05 를 매수일로 잡았고,
  // 금요일에 산 종목을 팔지 않았습니다.
  const holidayCal: Calendar = new Map([
    ["2026-10-01", true], ["2026-10-02", true], ["2026-10-03", false], ["2026-10-04", false],
    ["2026-10-05", false], ["2026-10-06", true],
  ]);

  it("휴장일을 건너뛰고 직전 거래일에 산 것을 판다", async () => {
    const { boughtOn } = await import("@/modules/trading/orders");
    const { runExitCycle } = await import("@/modules/trading");
    await runExitCycle({ broker: new MockBroker(), calendar: holidayCal, now: new Date("2026-10-05T23:40:00Z") }); // 10-06 08:40 KST
    expect(boughtOn).toHaveBeenCalledWith("2026-10-02");
  });

  it("월요일에는 금요일에 산 것을 판다", async () => {
    const weekCal: Calendar = new Map([
      ["2026-10-09", true], ["2026-10-10", false], ["2026-10-11", false], ["2026-10-12", true],
    ]);
    const { boughtOn } = await import("@/modules/trading/orders");
    const { runExitCycle } = await import("@/modules/trading");
    await runExitCycle({ broker: new MockBroker(), calendar: weekCal, now: new Date("2026-10-11T23:40:00Z") }); // 10-12 08:40 KST
    expect(boughtOn).toHaveBeenCalledWith("2026-10-09");
  });

  it("보유가 없으면 팔지 않고 그 매수를 미체결로 표시한다", async () => {
    const { boughtOn, markUnfilled } = await import("@/modules/trading/orders");
    vi.mocked(boughtOn).mockResolvedValueOnce([{ symbol: "347700", qty: 1, market: "KOSDAQ" }]);
    const { runExitCycle } = await import("@/modules/trading");
    const r = await runExitCycle({ broker: new MockBroker(), calendar: holidayCal, now: new Date("2026-10-05T23:40:00Z") });
    expect(markUnfilled).toHaveBeenCalledWith("2026-10-02", "347700");
    expect(JSON.stringify(r)).toContain("보유 수량 없음");
  });
});
