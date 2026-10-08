// 1차 수급 스크리닝 규칙. 순수 함수라 DB 없이 테스트됩니다.
//
// 기준값은 docs/DECISIONS.md D1 확정값이며, 2년 데이터로 검증하고
// out-of-sample 을 통과했습니다. 근거는 docs/RESEARCH_NOTES.md.
//
// 규칙을 하나씩 나눠 둔 이유는 둘입니다.
//  1. 탈락 사유를 종목별로 남겨야 합니다. 공개 웹의 "N개 → M개 → K개" 추림 과정과
//     "어느 조건이 실제로 기여했는가" 를 따지는 데 씁니다.
//  2. 백테스트에서 조건을 하나씩 켜고 끄며 기여도를 잴 수 있어야 합니다.
//
// 데이터가 없는 규칙은 탈락시키지 않고 skipped 에 넣습니다.
// 모르는 것을 근거로 종목을 떨어뜨리면 백테스트와 실전이 어긋납니다.
import { classifyReason } from "@/modules/briefing/reason";
import type { ScreenParams } from "@/modules/screener/params";
import type { ScreenInput, ScreenMetrics, ScreenResult } from "@/modules/screener/types";

export function computeMetrics(i: ScreenInput): ScreenMetrics {
  const range = i.high - i.low;
  const past = i.pastOutcomes ?? [];
  return {
    changeRate: i.prevClose > 0 ? i.close / i.prevClose - 1 : 0,
    volumeRatio: i.prevVolume > 0 ? i.volume / i.prevVolume : 0,
    // 시가 대비 종가. 장중에 얼마나 올랐는지입니다. 음수면 음봉.
    bodyRate: i.open > 0 ? i.close / i.open - 1 : 0,
    // 저가~고가 중 종가 위치. 1 이면 고가 마감.
    closePosition: range > 0 ? (i.close - i.low) / range : 1,
    volatility: i.prevClose > 0 ? range / i.prevClose : 1,
    tradeValue: i.tradeValue,
    marketCap: i.marketCap,
    pastCount: past.length,
    pastAvg: past.length > 0 ? past.reduce((a, b) => a + b, 0) / past.length : null,
  };
}

/** 개별 규칙. 통과면 null, 탈락이면 사유, 데이터가 없으면 "skip". */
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
    name: "거래대금",
    check: (i, m, p) =>
      m.tradeValue < p.minTradeValue
        ? `거래대금 ${Math.round(m.tradeValue / 1e8)}억 < ${Math.round(p.minTradeValue / 1e8)}억`
        : null,
  },
  {
    name: "상승률",
    // 아래는 신호가 없고, 위는 과열입니다. 상한가(+30%)는 여기서 자연히 걸러집니다.
    // 상한가는 매도 물량이 없어 시간외 종가에 살 수가 없습니다.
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
    name: "과거 이력",
    // 단일 기여도 1위입니다. 같은 종목이 과거 비슷한 상황에서 좋았는지 봅니다.
    // 표본이 적은 종목(처음 보는 패턴)도 성과가 나빴으므로 함께 거릅니다.
    check: (i, m, p) => {
      if (i.pastOutcomes === undefined) return "skip";
      if (m.pastCount < p.minPastCount) return `과거 표본 ${m.pastCount}회 < ${p.minPastCount}회`;
      if (m.pastAvg === null || m.pastAvg <= p.minPastAvg) {
        return `과거 평균 ${pct(m.pastAvg ?? 0)} ≤ ${pct(p.minPastAvg)}`;
      }
      return null;
    },
  },
  {
    name: "양봉 약함",
    // 장중에 이미 많이 오른 종목은 밤사이 남을 기대가 적고 되돌림이 큽니다.
    // 갭으로 올라 장중엔 잠잠한 종목이 좋습니다.
    check: (i, m, p) => {
      if (i.open <= 0) return "skip";
      return m.bodyRate > p.maxBodyRate
        ? `시가 대비 ${pct(m.bodyRate)} > ${pct(p.maxBodyRate)} (장중 급등)`
        : null;
    },
  },
  {
    name: "종가 상단 아님",
    // ⚠️ 브리프 3.2 는 "고가 근처 마감"을 좋게 봤지만 데이터는 정반대입니다.
    //    고가권 마감 승률 41.1%, 저가권 51.0%. 조건을 뒤집었습니다.
    check: (i, m, p) => {
      if (i.high <= i.low) return "skip";
      return m.closePosition >= p.maxClosePosition
        ? `종가 위치 ${pct(m.closePosition)} ≥ ${pct(p.maxClosePosition)} (고가권 마감)`
        : null;
    },
  },
  {
    name: "변동폭",
    check: (i, m, p) =>
      m.volatility >= p.maxVolatility
        ? `당일 변동폭 ${pct(m.volatility)} ≥ ${pct(p.maxVolatility)}`
        : null,
  },
  {
    name: "악재 공시",
    // 유상증자·CB·BW·감자·불성실공시 등. 평균 -0.445%, 승률 40% 입니다.
    check: (i) => {
      if (i.disclosureTitles === undefined) return "skip";
      const r = classifyReason(i.disclosureTitles);
      return r.kind === "악재" ? `악재 공시: ${r.labels.join(", ")}` : null;
    },
  },
  {
    name: "VI 발동",
    // 2026-10-04 백테스트에서 중립이라 실전에 데이터를 넘기지 않습니다(항상 건너뜀).
    // 백테스트 비교 줄에서만 vi:collect 로 모은 종목에 작동합니다. 15:30 이전 발동만 셉니다.
    check: (i) => {
      if (i.hasVi === null || i.hasVi === undefined) return "skip";
      return i.hasVi ? "당일 VI 발동" : null;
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
  const failed: string[] = [];
  const skipped: string[] = [];

  for (const rule of RULES) {
    if (disabled.has(rule.name)) continue;
    const r = rule.check(input, m, params);
    if (r === "skip") { skipped.push(rule.name); continue; }
    if (r !== null) {
      reasons.push(r);
      failed.push(rule.name);
      if (!opts.collectAll) break;
    }
  }

  return { code: input.code, passed: reasons.length === 0, reasons, failed, skipped, metrics: m };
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
 * 1차 기본 조건. "이 종목이 비슷한 상황이었나"를 정의합니다.
 *
 * 과거 이력 조건은 "같은 종목이 **비슷한 상황**에서 어땠나"를 봅니다.
 * 그 "비슷한 상황"이 바로 이 조건들을 만족한 날입니다.
 * 매일 모든 종목의 성과를 쌓으면 "그냥 이 종목 평균"이 되어 의미가 달라집니다.
 */
export const BASE_RULE_NAMES = [
  "마스터 제외",
  "시가총액",
  "거래대금",
  "상승률",
  "거래량 급증",
] as const;

/** 기본 조건만으로 판정합니다. 과거 이력을 쌓을 대상인지 가릅니다. */
export function passesBase(input: ScreenInput, params: ScreenParams): boolean {
  const m = computeMetrics(input);
  const base = new Set<string>(BASE_RULE_NAMES);
  for (const rule of RULES) {
    if (!base.has(rule.name)) continue;
    const r = rule.check(input, m, params);
    if (r !== null && r !== "skip") return false;
  }
  return true;
}

/**
 * 거래대금 순위를 매깁니다. 지금 규칙에는 쓰지 않지만 기록용입니다.
 * 순위는 그날 전체를 봐야 정해지므로 개별 종목만으로는 계산할 수 없습니다.
 */
export function assignTradeValueRank<T extends { tradeValue: number }>(
  rows: readonly T[],
): (T & { tradeValueRank: number })[] {
  return [...rows]
    .sort((a, b) => b.tradeValue - a.tradeValue)
    .map((r, idx) => ({ ...r, tradeValueRank: idx + 1 }));
}
