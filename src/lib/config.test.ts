import { describe, expect, it } from "vitest";
import { canSendOrders } from "@/lib/config";

describe("canSendOrders", () => {
  it("DRY_RUN 이면 막는다", () => {
    const r = canSendOrders({ dryRun: true, mode: "paper", realTradingUnlocked: false });
    expect(r.ok).toBe(false);
    expect(r.why).toContain("DRY_RUN");
  });

  it("실전 모드인데 잠금이 안 풀렸으면 막는다", () => {
    const r = canSendOrders({ dryRun: false, mode: "real", realTradingUnlocked: false });
    expect(r.ok).toBe(false);
    expect(r.why).toContain("ALLOW_REAL_TRADING");
  });

  it("실전 모드 + 잠금 해제면 통과한다", () => {
    expect(canSendOrders({ dryRun: false, mode: "real", realTradingUnlocked: true }).ok).toBe(true);
  });

  it("모의투자는 DRY_RUN 만 꺼져 있으면 통과한다", () => {
    expect(canSendOrders({ dryRun: false, mode: "paper", realTradingUnlocked: false }).ok).toBe(true);
  });

  it("DRY_RUN 이 실전 잠금 해제보다 우선한다", () => {
    const r = canSendOrders({ dryRun: true, mode: "real", realTradingUnlocked: true });
    expect(r.ok).toBe(false);
  });
});
