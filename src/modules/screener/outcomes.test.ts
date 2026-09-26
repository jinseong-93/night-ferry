// 과거 이력에 쌓는 값이 백테스트와 같은 정의인지 고정합니다.
//
// 여기가 어긋나면 D1 의 "과거 평균 +0.5% 이상" 조건이 조용히 느슨해집니다.
// 실제로 실시간 경로가 총수익을 쓰고 있던 적이 있습니다.
import { describe, expect, it } from "vitest";
import { breakEvenReturn } from "@/modules/backtest/cost";
import { outcomeNetReturn } from "@/modules/screener/outcomes";

describe("outcomeNetReturn", () => {
  it("비용을 뺀 순수익을 돌려줍니다 — 총수익이 아닙니다", () => {
    const net = outcomeNetReturn(10_000, 10_100, "KOSDAQ");
    // 총수익은 +1.0% 지만 왕복 비용만큼 낮아야 합니다.
    expect(net).not.toBeNull();
    expect(net!).toBeLessThan(0.01);
    expect(net!).toBeGreaterThan(0.007);
  });

  it("가격이 그대로면 손익분기만큼 손해입니다", () => {
    const net = outcomeNetReturn(10_000, 10_000, "KOSPI");
    expect(net!).toBeLessThan(0);
    expect(net!).toBeCloseTo(-breakEvenReturn("KOSPI"), 3);
  });

  it("시가를 모르면 null 입니다 — 0 이나 종가로 메우지 않습니다", () => {
    expect(outcomeNetReturn(10_000, null, "KOSPI")).toBeNull();
    expect(outcomeNetReturn(10_000, 0, "KOSPI")).toBeNull();
  });

  it("종가가 0 이면 null 입니다", () => {
    expect(outcomeNetReturn(0, 10_000, "KOSPI")).toBeNull();
  });

  it("코스피와 코스닥 세율이 같아 결과가 같습니다", () => {
    expect(outcomeNetReturn(10_000, 10_500, "KOSPI"))
      .toBe(outcomeNetReturn(10_000, 10_500, "KOSDAQ"));
  });

  it("기준값 +0.5% 를 넘으려면 총수익이 그보다 커야 합니다", () => {
    // 규칙이 비교하는 값이 순수익이므로, 총수익 +0.5% 짜리 날은 통과하지 못합니다.
    const net = outcomeNetReturn(10_000, 10_050, "KOSDAQ");
    expect(net!).toBeLessThan(0.005);
  });
});
