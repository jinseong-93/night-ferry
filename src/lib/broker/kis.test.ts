// 주문 파라미터. 틀리면 주문이 거부되거나 엉뚱한 구간에 들어갑니다.
import { describe, expect, it } from "vitest";
import { ORD_DVSN, orderableFrom } from "@/lib/broker/kis";

describe("ORD_DVSN", () => {
  it("시간외 종가는 06 이다", () => {
    // 2026-09-30 실주문으로 확인. KIS 가 [APBK1155] 를 돌려줬고,
    // 그건 시간외 종가 주문으로 인식했다는 뜻입니다.
    expect(ORD_DVSN.시간외종가).toBe("06");
  });

  it("시장가는 01 이다", () => {
    expect(ORD_DVSN.시장가).toBe("01");
  });
});

describe("orderableFrom", () => {
  it("판 지 이틀이 안 된 매도 대금까지 든 미수없는매수금액을 쓴다 (2026-10-13 실제 응답)", () => {
    expect(orderableFrom({ ord_psbl_cash: "18838", nrcvb_buy_amt: "448257" })).toBe(448_257);
  });
  it("미수없는매수금액이 없거나 0 이면 주문가능현금으로 떨어진다", () => {
    expect(orderableFrom({ ord_psbl_cash: "18838" })).toBe(18_838);
    expect(orderableFrom({ ord_psbl_cash: "18838", nrcvb_buy_amt: "0" })).toBe(18_838);
    expect(orderableFrom(undefined)).toBe(0);
  });
});
