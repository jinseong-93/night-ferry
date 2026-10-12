// 테마 스윙의 판단 규칙. LLM 제안을 자르고, 주수·자리·정지를 정합니다. 순수 함수라 테스트됩니다.
//
// LLM 출력은 데이터일 뿐입니다(안전 규칙 1). 기사 본문이 들어가므로 조작된 제안을 전제하고,
// 여기서 값을 범위 안으로 자릅니다. 이 파일의 값은 LLM 이 바꿀 수 없습니다.
// 근거가 약한 출발값입니다(docs/THEME_PLAN.md 5장). 청산 20건쯤에 다시 봅니다.
import { nextTradingDay, type Calendar } from "@/modules/calendar/tradingDay";

export const SWING_RULES = {
  /** 시작 자금(원). 누적 손실 정지의 기준입니다 */
  startCapital: 500_000,
  /** 동시 보유 자리 */
  slots: 3,
  /** 하루 신규 매수 */
  maxNewPerDay: 2,
  /** 같은 테마 최대 자리 */
  maxPerTheme: 2,
  /** 손절 — 매수가 대비. 기본과 허용 범위 */
  stopDefault: -0.04,
  stopMin: -0.06,
  stopMax: -0.03,
  /** 목표 — 매수가 대비. 기본과 허용 범위 */
  targetDefault: 0.08,
  targetMin: 0.03,
  targetMax: 0.2,
  /** 매수 지정가 상한 — 전일 종가 대비. 제안이 없으면 기본값 */
  buyHighDefault: 0.02,
  buyHighMax: 0.05,
  /** 매수일 포함 보유 거래일. 이 날 15:10 에 시간 청산 */
  holdDays: 5,
  /** 손절한 종목 재진입 금지(거래일) */
  reentryBanDays: 5,
  /** 매수 대상 — 시가총액(억원)·전일 거래대금(원) 하한 */
  minMarketCap: 1_000,
  minPrevTradeValue: 5_000_000_000,
  /** 평가액(현금+보유)이 이보다 작으면 신규 매수 정지. 시작 자금의 −10% */
  pauseBelow: 450_000,
  /** 주문가능현금이 이보다 적으면 추천만 보내고 매수 버튼을 붙이지 않습니다. 자리 금액(약 16.7만원)의 60% 쯤 */
  minCashToBuy: 100_000,
} as const;

/** 한 자리에 쓸 금액(원). 시작 자금을 자리 수로 나눈 값입니다. */
export const SLOT_KRW = Math.floor(SWING_RULES.startCapital / SWING_RULES.slots);

/**
 * KRX 호가 단위(2023-01-25 부터 코스피·코스닥 공통).
 * 공식 표를 기억으로 옮긴 것입니다. 틀리면 KIS 가 주문을 거부하고 그 메시지가 기록에 남습니다.
 */
export function tickSize(price: number): number {
  if (price < 2_000) return 1;
  if (price < 5_000) return 5;
  if (price < 20_000) return 10;
  if (price < 50_000) return 50;
  if (price < 200_000) return 100;
  if (price < 500_000) return 500;
  return 1_000;
}

/** 호가 단위로 내림. 손절가는 내려서 맞춥니다 — 올리면 손절폭이 하한보다 좁아질 수 있습니다. */
export function floorTick(price: number): number {
  const t = tickSize(price);
  return Math.floor(price / t) * t;
}

/** 호가 단위로 올림. 목표가는 올려서 맞춥니다. */
export function ceilTick(price: number): number {
  const t = tickSize(price);
  return Math.ceil(price / t) * t;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const usable = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * 제안 가격을 기준가 대비 비율로 바꾸고 범위로 자릅니다. 제안이 없거나 이상하면 기본값.
 * 비율로 들고 있다가 실제 체결가가 나오면 그 값에 다시 적용합니다.
 */
export function levelRates(ref: number, suggested: { stop?: unknown; target?: unknown }): { stopRate: number; targetRate: number } {
  const R = SWING_RULES;
  const stopRate = usable(suggested.stop) && suggested.stop < ref
    ? clamp(suggested.stop / ref - 1, R.stopMin, R.stopMax)
    : R.stopDefault;
  const targetRate = usable(suggested.target) && suggested.target > ref
    ? clamp(suggested.target / ref - 1, R.targetMin, R.targetMax)
    : R.targetDefault;
  return { stopRate, targetRate };
}

/** 기준가(체결가)에 비율을 적용한 손절가·목표가. 호가 단위에 맞춥니다. */
export function levelPrices(price: number, rates: { stopRate: number; targetRate: number }): { stop: number; target: number } {
  return {
    stop: floorTick(price * (1 + rates.stopRate)),
    target: ceilTick(price * (1 + rates.targetRate)),
  };
}

/** 매수 지정가. 전일 종가 대비 +5% 를 넘지 않습니다. 없거나 이상하면 +2%. */
export function buyLimit(prevClose: number, suggestedHigh: unknown): number {
  const R = SWING_RULES;
  const rate = usable(suggestedHigh) ? clamp(suggestedHigh / prevClose - 1, -R.buyHighMax, R.buyHighMax) : R.buyHighDefault;
  return floorTick(prevClose * (1 + rate));
}

/** 살 주수. 자리 금액과 주문가능현금 중 작은 쪽으로. 1주도 안 되면 0. */
export function qtyFor(price: number, cash: number): number {
  if (price <= 0) return 0;
  return Math.max(0, Math.floor(Math.min(SLOT_KRW, cash) / price));
}

export type StockFacts = {
  symbol: string;
  /** 마스터 하드 제외(관리종목·거래정지 등). D1 과 같은 판정 */
  excludedByMaster: boolean;
  /** 억원. 모르면 null */
  marketCap: number | null;
  /** 원. 모르면 null */
  prevTradeValue: number | null;
};

/** 매수 대상인지. 통과 못 하면 이유를 돌려줍니다(추천에서 빼고 기록). */
export function eligibility(s: StockFacts): { ok: true } | { ok: false; why: string } {
  const R = SWING_RULES;
  if (s.excludedByMaster) return { ok: false, why: "마스터 제외 종목(관리·거래정지 등)" };
  if (s.marketCap === null || s.marketCap < R.minMarketCap) return { ok: false, why: `시가총액 ${R.minMarketCap}억 미만이거나 모름` };
  if (s.prevTradeValue === null || s.prevTradeValue < R.minPrevTradeValue) return { ok: false, why: "전일 거래대금 50억 미만이거나 모름" };
  return { ok: true };
}

export type OpenPosition = { symbol: string; theme: string };
export type Proposal = { symbol: string; theme: string };

/**
 * 오늘 살 수 있는 추천만 남깁니다. 순서가 우선순위입니다(앞에서부터 채움).
 *   자리 3 · 하루 신규 2 · 같은 테마 2 · 이미 보유 · 손절 후 재진입 금지
 */
export function fitSlots(opts: {
  proposals: readonly Proposal[];
  open: readonly OpenPosition[];
  /** 오늘 이미 매수 주문을 낸 수 */
  boughtToday: number;
  /** 재진입 금지 중인 종목 */
  banned: ReadonlySet<string>;
}): { take: Proposal[]; drop: { symbol: string; why: string }[] } {
  const R = SWING_RULES;
  const take: Proposal[] = [];
  const drop: { symbol: string; why: string }[] = [];
  const theme = new Map<string, number>();
  for (const p of opts.open) theme.set(p.theme, (theme.get(p.theme) ?? 0) + 1);
  const held = new Set(opts.open.map((p) => p.symbol));

  for (const p of opts.proposals) {
    if (held.has(p.symbol) || take.some((t) => t.symbol === p.symbol)) { drop.push({ symbol: p.symbol, why: "이미 보유 중" }); continue; }
    if (opts.banned.has(p.symbol)) { drop.push({ symbol: p.symbol, why: `손절 후 ${R.reentryBanDays}거래일 재진입 금지` }); continue; }
    if (opts.open.length + take.length >= R.slots) { drop.push({ symbol: p.symbol, why: `자리 ${R.slots}개가 다 참` }); continue; }
    if (opts.boughtToday + take.length >= R.maxNewPerDay) { drop.push({ symbol: p.symbol, why: `하루 신규 ${R.maxNewPerDay}종목 한도` }); continue; }
    if ((theme.get(p.theme) ?? 0) >= R.maxPerTheme) { drop.push({ symbol: p.symbol, why: `같은 테마 ${R.maxPerTheme}자리 한도` }); continue; }
    take.push(p);
    theme.set(p.theme, (theme.get(p.theme) ?? 0) + 1);
  }
  return { take, drop };
}

/** 누적 손실 정지 판정. 평가액 = 주문가능현금 + 보유 평가금액. */
export function shouldPause(equity: number): boolean {
  return equity < SWING_RULES.pauseBelow;
}

/**
 * 시간 청산일. 매수일을 1일째로 세어 5거래일째. 달력을 모르면 null — 그때는 사지 않습니다.
 */
export function holdUntil(buyDay: string, cal: Calendar): string | null {
  let d = buyDay;
  for (let i = 1; i < SWING_RULES.holdDays; i++) {
    const n = nextTradingDay(d, cal);
    if (n === null) return null;
    d = n;
  }
  return d;
}

/**
 * 손절 후 재진입 금지 중인가. 손절한 날과 그 다음 5거래일 동안 금지합니다.
 * 달력을 모르면 금지로 봅니다(안전한 쪽).
 */
export function inReentryBan(stoppedDay: string, today: string, cal: Calendar): boolean {
  if (today <= stoppedDay) return true;
  let d = stoppedDay;
  for (let i = 0; i < SWING_RULES.reentryBanDays; i++) {
    const n = nextTradingDay(d, cal);
    if (n === null) return true;
    if (n >= today) return true;
    d = n;
  }
  return false;
}
