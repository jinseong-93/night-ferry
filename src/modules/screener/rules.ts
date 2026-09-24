// 1차 수급 스크리닝 규칙. 순수 함수라 DB 없이 테스트됩니다.
//
// 규칙을 하나씩 나눠 둔 이유는 둘입니다.
//  1. 탈락 사유를 종목별로 남겨야 합니다. 공개 웹의 "N개 → M개 → K개" 추림 과정과
//     나중에 "어느 조건이 실제로 기여했는가"를 따지는 데 쓰입니다.
//  2. 백테스트에서 조건을 하나씩 켜고 끄며 기여도를 잴 수 있어야 합니다.
//
// 데이터가 없는 규칙은 탈락시키지 않고 skipped 에 넣습니다.
// 모르는 것을 근거로 종목을 떨어뜨리면 백테스트와 실전이 어긋납니다.
import type { ScreenParams } from "@/modules/screener/params";
import type { ScreenInput, ScreenMetrics, ScreenResult } from "@/modules/screener/types";

export function computeMetrics(i: ScreenInput): ScreenMetrics {
  return {
    changeRate: i.prevClose > 0 ? i.close / i.prevClose - 1 : 0,
    volumeRatio: i.prevVolume > 0 ? i.volume / i.prevVolume : 0,
    // 고가 대비 종가가 얼마나 빠졌는지. 0 이면 고가 마감입니다.
    closeToHigh: i.high > 0 ? (i.high - i.close) / i.high : 1,
    tradeValue: i.tradeValue,
    tradeValueRank: i.tradeValueRank,
    marketCap: i.marketCap,
  };
}

/** 개별 규칙. 통과면 null, 탈락이면 사유를 돌려줍니다. */
type Rule = {
  name: string;
  check: (i: ScreenInput, m: ScreenMetrics, p: ScreenParams) => string | null | "skip";
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

const RULES: Rule[] = [
  {
    name: "마스터 제외",
    // 관리종목·거래정지·정리매매·시장경고·우선주·스팩·ETF·ETN·리츠
    check: (i) => (i.excludedByMaster ? "관리·경고·우선주·ETF 등 제외 대상" : null),
  },
  {
    name: "시가총액",
    check: (i, m, p) => {
      if (m.marketCap === null) return "skip";
      return m.marketCap < p.minMarketCap
        ? `시총 ${m.marketCap.toLocaleString()}억 < ${p.minMarketCap.toLocaleString()}억`
        : null;
    },
  },
  {
    name: "주가 상한",
    // 100만원 규모에서 종목당 33만원으로 최소 3주를 확보하기 위한 조건입니다.
    // 자금이 커지면 제거합니다.
    check: (i, m, p) =>
      i.close > p.maxPrice
        ? `주가 ${i.close.toLocaleString()}원 > ${p.maxPrice.toLocaleString()}원`
        : null,
  },
  {
    name: "거래대금 순위",
    check: (i, m, p) =>
      m.tradeValueRank > p.maxTradeValueRank
        ? `거래대금 순위 ${m.tradeValueRank}위 > ${p.maxTradeValueRank}위`
        : null,
  },
  {
    name: "거래대금 하한",
    check: (i, m, p) =>
      m.tradeValue < p.minTradeValue
        ? `거래대금 ${Math.round(m.tradeValue / 1e8)}억 < ${Math.round(p.minTradeValue / 1e8)}억`
        : null,
  },
  {
    name: "상승률",
    // 아래는 신호가 없고 위는 과열입니다.
    check: (i, m, p) => {
      if (m.changeRate < p.minChangeRate) return `상승률 ${pct(m.changeRate)} < ${pct(p.minChangeRate)}`;
      if (m.changeRate > p.maxChangeRate) return `상승률 ${pct(m.changeRate)} > ${pct(p.maxChangeRate)} (과열)`;
      return null;
    },
  },
  {
    name: "거래량 급증",
    check: (i, m, p) => {
      if (i.prevVolume <= 0) return "skip";
      return m.volumeRatio < p.minVolumeRatio
        ? `거래량 전일比 ${pct(m.volumeRatio - 1)} < ${pct(p.minVolumeRatio - 1)}`
        : null;
    },
  },
  {
    name: "고가 근처 마감",
    // 장 막판까지 강했는지 봅니다.
    check: (i, m, p) =>
      m.closeToHigh > p.maxCloseToHigh
        ? `고가 대비 -${pct(m.closeToHigh)} (기준 -${pct(p.maxCloseToHigh)} 이내)`
        : null,
  },
  {
    name: "상한가 제외",
    // 상한가는 다음 날 되돌림이 크고 시간외 매수도 어렵습니다.
    // 국내 가격제한폭이 ±30% 이므로 29.5% 이상이면 상한가로 봅니다.
    check: (i, m) => (m.changeRate >= 0.295 ? "상한가 마감" : null),
  },
  {
    name: "VI 발동",
    check: (i) => {
      if (i.hasVi === null || i.hasVi === undefined) return "skip";
      return i.hasVi ? "당일 VI 발동" : null;
    },
  },
  {
    name: "수급 주체",
    // 외국인 또는 기관 중 하나라도 순매수여야 합니다.
    check: (i, m, p) => {
      if (!p.requireNetBuying) return null;
      const f = i.foreignNet;
      const inst = i.institutionNet;
      if ((f === null || f === undefined) && (inst === null || inst === undefined)) return "skip";
      const net = (f ?? 0) + (inst ?? 0);
      const anyPositive = (f ?? 0) > 0 || (inst ?? 0) > 0;
      return anyPositive ? null : `외국인·기관 순매도 (합계 ${Math.round(net / 1e8)}억)`;
    },
  },
];

export type ScreenOptions = {
  /** 이 이름의 규칙은 건너뜁니다. 백테스트에서 조건별 기여도를 잴 때 씁니다. */
  disabled?: readonly string[];
  /** 첫 탈락에서 멈추지 않고 모든 사유를 모읍니다. 분석용입니다. */
  collectAll?: boolean;
};

export function screenOne(
  input: ScreenInput,
  params: ScreenParams,
  opts: ScreenOptions = {},
): ScreenResult {
  const m = computeMetrics(input);
  const disabled = new Set(opts.disabled ?? []);
  const reasons: string[] = [];
  const skipped: string[] = [];

  for (const rule of RULES) {
    if (disabled.has(rule.name)) continue;
    const r = rule.check(input, m, params);
    if (r === "skip") {
      skipped.push(rule.name);
      continue;
    }
    if (r !== null) {
      reasons.push(r);
      if (!opts.collectAll) break;
    }
  }

  return { code: input.code, passed: reasons.length === 0, reasons, skipped, metrics: m };
}

/** 하루치 후보 전체를 판정합니다. */
export function screenDay(
  inputs: readonly ScreenInput[],
  params: ScreenParams,
  opts: ScreenOptions = {},
): ScreenResult[] {
  return inputs.map((i) => screenOne(i, params, opts));
}

/** 규칙 이름 목록. 백테스트에서 조건을 하나씩 끄며 쓰기 위한 것입니다. */
export const RULE_NAMES = RULES.map((r) => r.name);

/**
 * 거래대금 순위를 매겨 ScreenInput 에 채웁니다.
 * 순위는 그날 전체를 봐야 정해지므로 개별 종목만으로는 계산할 수 없습니다.
 */
export function assignTradeValueRank<T extends { tradeValue: number }>(
  rows: readonly T[],
): (T & { tradeValueRank: number })[] {
  return [...rows]
    .sort((a, b) => b.tradeValue - a.tradeValue)
    .map((r, idx) => ({ ...r, tradeValueRank: idx + 1 }));
}
