import { describe, expect, it } from "vitest";
import { canSendOrders, getSwingConfig } from "@/lib/config";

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

describe("getSwingConfig", () => {
  const keys = ["KIS_SWING_APP_KEY", "KIS_SWING_APP_SECRET", "KIS_SWING_ACCOUNT_NO", "SWING_DRY_RUN", "SWING_ALLOW_REAL_TRADING", "DRY_RUN", "ALLOW_REAL_TRADING"];
  const set = (v: Record<string, string>) => {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, { KIS_SWING_APP_KEY: "k", KIS_SWING_APP_SECRET: "s", KIS_SWING_ACCOUNT_NO: "87654321", ...v });
  };

  it("기본값은 잠김이다", () => {
    set({});
    const c = getSwingConfig();
    expect(c.dryRun).toBe(true);
    expect(c.realTradingUnlocked).toBe(false);
    expect(canSendOrders(c).ok).toBe(false);
  });

  it("D1 잠금을 풀어도 테마 계좌는 잠겨 있다", () => {
    set({ DRY_RUN: "false", ALLOW_REAL_TRADING: "yes" });
    expect(canSendOrders(getSwingConfig()).ok).toBe(false);
  });

  it("테마 잠금을 둘 다 풀어야 나간다", () => {
    set({ SWING_DRY_RUN: "false" });
    expect(canSendOrders(getSwingConfig()).ok).toBe(false);
    set({ SWING_DRY_RUN: "false", SWING_ALLOW_REAL_TRADING: "yes" });
    expect(canSendOrders(getSwingConfig()).ok).toBe(true);
  });

  it("토큰 캐시 키가 D1(real)과 다르다", () => {
    set({});
    expect(getSwingConfig().tokenKey).not.toBe("real");
  });

  it("키가 없으면 멈춘다", () => {
    set({});
    delete process.env["KIS_SWING_APP_KEY"];
    expect(() => getSwingConfig()).toThrow("KIS_SWING_APP_KEY");
  });
});
