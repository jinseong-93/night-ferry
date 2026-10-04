// VI 응답 파싱과 정규장 판정 테스트. 실측 응답(2025-09-25, 2026-10-02)을 그대로 씁니다.
import { describe, expect, it } from "vitest";
import { hadViBeforeCutoff, parseViRows } from "@/modules/screener/vi";

// 아이언디바이스 2025-09-25 — 정규장 3건(하나는 하락 VI)
const REGULAR = [
  { cntg_vi_hour: "143143", vi_kind_code: "1", vi_prc: "4310", vi_dprt: "-10.02", vi_dmc_dprt: "0.00" },
  { cntg_vi_hour: "093351", vi_kind_code: "1", vi_prc: "4810", vi_dprt: "10.07", vi_dmc_dprt: "0.00" },
  { cntg_vi_hour: "091936", vi_kind_code: "1", vi_prc: "4300", vi_dprt: "10.12", vi_dmc_dprt: "0.00" },
];

// GMI벤처 2026-10-02 — 장 마감 뒤(넥스트레이드)만 2건
const AFTER_CLOSE = [
  { cntg_vi_hour: "195542", vi_kind_code: "1", vi_prc: "2780", vi_dprt: "-10.18", vi_dmc_dprt: "0.00" },
  { cntg_vi_hour: "161733", vi_kind_code: "2", vi_prc: "3100", vi_dprt: "0.00", vi_dmc_dprt: "7.27" },
];

describe("parseViRows", () => {
  it("정적은 정적 괴리율, 동적은 동적 괴리율을 씁니다", () => {
    const [stat, dyn] = parseViRows(AFTER_CLOSE);
    expect(stat).toEqual({ at: "195542", kind: "1", price: 2780, deviation: -10.18 });
    expect(dyn).toEqual({ at: "161733", kind: "2", price: 3100, deviation: 7.27 });
  });

  it("발동 시각이 없는 행은 버립니다", () => {
    expect(parseViRows([{ vi_kind_code: "1" }])).toEqual([]);
  });
});

describe("hadViBeforeCutoff", () => {
  it("정규장 VI 가 있으면 true", () => {
    expect(hadViBeforeCutoff(parseViRows(REGULAR))).toBe(true);
  });

  it("장 마감 뒤 VI 만 있으면 false — 15:40 매수 때 알 수 없는 정보입니다", () => {
    expect(hadViBeforeCutoff(parseViRows(AFTER_CLOSE))).toBe(false);
  });

  it("15:29:59 는 포함, 15:30:00 은 제외", () => {
    expect(hadViBeforeCutoff([{ at: "152959", kind: "1", price: 1, deviation: 10 }])).toBe(true);
    expect(hadViBeforeCutoff([{ at: "153000", kind: "1", price: 1, deviation: 10 }])).toBe(false);
  });

  it("VI 가 없으면 false", () => {
    expect(hadViBeforeCutoff([])).toBe(false);
  });
});
