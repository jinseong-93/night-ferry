import { describe, expect, it } from "vitest";
import { idemKey } from "@/modules/trading/orders";

describe("idemKey — 중복 주문 방지", () => {
  it("날짜·종목·방향으로 만든다", () => {
    expect(idemKey({ krxDay: "2026-09-28", symbol: "005930", side: "buy" }))
      .toBe("2026-09-28:005930:buy");
  });

  it("같은 날 같은 종목이어도 방향이 다르면 다른 키다", () => {
    const buy = idemKey({ krxDay: "2026-09-28", symbol: "005930", side: "buy" });
    const sell = idemKey({ krxDay: "2026-09-28", symbol: "005930", side: "sell" });
    expect(buy).not.toBe(sell);
  });

  it("날짜가 다르면 다른 키다", () => {
    const a = idemKey({ krxDay: "2026-09-28", symbol: "005930", side: "buy" });
    const b = idemKey({ krxDay: "2026-09-29", symbol: "005930", side: "buy" });
    expect(a).not.toBe(b);
  });

  it("같은 조건이면 항상 같은 키다", () => {
    const o = { krxDay: "2026-09-28", symbol: "005930", side: "buy" } as const;
    expect(idemKey(o)).toBe(idemKey({ ...o }));
  });
});
