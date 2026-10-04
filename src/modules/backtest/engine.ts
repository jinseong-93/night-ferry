// 백테스트 엔진. 종가에 사서 다음 거래일 시가에 파는 전략을 모의합니다.
//
// 실제 자본으로 시뮬레이션합니다. 수익률만 평균내지 않고 주수를 정수로 끊습니다.
// 100만원 규모에서는 "33만원으로 28만원짜리 주식 1주"처럼 잔돈이 남는 효과가
// 무시할 수 없기 때문입니다.
import { settle, type CostParams, type Market, DEFAULT_COST } from "@/modules/backtest/cost";
import { prevDayMap, toScreenInputs } from "@/modules/screener/backtestAdapter";
import { classifyReason } from "@/modules/briefing/reason";
import { passesBase, screenDay } from "@/modules/screener/rules";

export type Bar = {
  code: string;
  market: Market;
  tradeDay: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tradeValue: number;
};

export type Pick = { code: string; market: Market; close: number };

/** 하루치 후보에서 매수할 종목을 고릅니다. 전략이 바뀌면 이것만 갈아끼웁니다. */
export type Selector = (bars: readonly Bar[], day: string) => Pick[];

export type BacktestInput = {
  /** 거래일 목록. 오름차순이어야 합니다. */
  days: readonly string[];
  /** 날짜별 전 종목 일봉 */
  barsByDay: ReadonlyMap<string, readonly Bar[]>;
  select: Selector;
  /** 시작 자본(원) */
  initialCapital: number;
  cost?: CostParams;
  /**
   * 한 번에 들고 갈 종목 수(자리 수). 자본을 이 수로 나눠 배분합니다.
   *
   * 통과 종목 수로 나누면 안 됩니다. 스크리닝을 1종목만 통과한 날 자본
   * 전부를 한 종목에 넣게 되어, 선별이 엄격했던 날일수록 집중도가 올라가는
   * 반대 방향의 위험이 생깁니다. 실제로 그렇게 만들어진 소수 거래가 성과
   * 대부분을 만들어 결과가 왜곡됐습니다.
   *
   * D3 는 "3종목 × 33만원" 이고 후보가 적으면 나머지는 현금입니다.
   * 생략하면 그날 고른 종목 수를 씁니다(과거 동작).
   */
  positionSlots?: number;
  /**
   * 매도 슬리피지(bp). 09:05~09:10 은 하루 중 변동성이 가장 큰 구간이라
   * 시가에 그대로 팔리지 않습니다. 시가에서 이만큼 깎인 가격에 체결됐다고
   * 가정합니다. 10 = 0.1%.
   *
   * 매수에는 적용하지 않습니다. 시간외 종가는 당일 종가로 체결되는
   * 방식이라 가격 자체는 확정입니다. 대신 미체결 위험이 있는데 그건
   * 모델에 없습니다(한계).
   */
  sellSlippageBps?: number;
};

export type TradeRecord = {
  buyDay: string;
  sellDay: string;
  code: string;
  market: Market;
  qty: number;
  buyPrice: number;
  sellPrice: number;
  cost: number;
  netPnl: number;
  netReturn: number;
  grossReturn: number;
};

export type DayRecord = {
  day: string;
  sellDay: string;
  /** 그날 장 마감 후 평가 자본 */
  capital: number;
  trades: number;
  netPnl: number;
};

export type BacktestResult = {
  trades: TradeRecord[];
  daily: DayRecord[];
  initialCapital: number;
  finalCapital: number;
  /** 누적 수익률 */
  totalReturn: number;
  /** 매매한 날 수 */
  tradingDays: number;
  /** 체결된 거래 수 */
  tradeCount: number;
  /** 이긴 거래 비율 (비용 차감 후) */
  winRate: number;
  /** 거래당 평균 순수익률 */
  avgNetReturn: number;
  /** 거래당 평균 총수익률 (비용 전) */
  avgGrossReturn: number;
  /** 비용으로 나간 총액 */
  totalCost: number;
  /** 최대 낙폭 */
  maxDrawdown: number;
};

/** 다음 거래일의 같은 종목 시가를 찾습니다. */
function nextOpen(
  barsByDay: ReadonlyMap<string, readonly Bar[]>,
  day: string,
  code: string,
): number | null {
  const bars = barsByDay.get(day);
  if (!bars) return null;
  const b = bars.find((x) => x.code === code);
  // 시가가 0이면 그날 거래가 없었다는 뜻이라 팔 수 없습니다.
  return b && b.open > 0 ? b.open : null;
}

export function runBacktest(input: BacktestInput): BacktestResult {
  const cost = input.cost ?? DEFAULT_COST;
  const slip = (input.sellSlippageBps ?? 0) / 10_000;
  const trades: TradeRecord[] = [];
  const daily: DayRecord[] = [];

  let capital = input.initialCapital;
  let peak = capital;
  let maxDrawdown = 0;
  let totalCost = 0;

  // 마지막 날은 팔 날이 없으므로 매수하지 않습니다.
  for (let i = 0; i < input.days.length - 1; i++) {
    const buyDay = input.days[i]!;
    const sellDay = input.days[i + 1]!;
    const bars = input.barsByDay.get(buyDay) ?? [];
    const picks = input.select(bars, buyDay);
    if (picks.length === 0) continue;

    // 자리 수로 나눕니다. 후보가 자리보다 적으면 나머지는 현금으로 남습니다.
    const slots = Math.max(input.positionSlots ?? picks.length, picks.length);
    const alloc = Math.floor(capital / slots);
    let dayPnl = 0;
    let dayTrades = 0;

    for (const p of picks) {
      const qty = Math.floor(alloc / p.close);
      if (qty < 1) continue; // 1주도 못 사면 건너뜁니다
      const rawOpen = nextOpen(input.barsByDay, sellDay, p.code);
      if (rawOpen === null) continue; // 다음 날 거래 없음
      // 슬리피지를 먹은 뒤 호가단위로 내림합니다.
      const sellPrice = slip > 0 ? Math.floor(rawOpen * (1 - slip)) : rawOpen;

      const r = settle(
        { buyPrice: p.close, sellPrice, qty, market: p.market },
        cost,
      );
      trades.push({
        buyDay,
        sellDay,
        code: p.code,
        market: p.market,
        qty,
        buyPrice: p.close,
        sellPrice,
        cost: r.cost,
        netPnl: r.netPnl,
        netReturn: r.netReturn,
        grossReturn: r.grossReturn,
      });
      dayPnl += r.netPnl;
      totalCost += r.cost;
      dayTrades++;
    }

    capital += dayPnl;
    if (capital > peak) peak = capital;
    const dd = peak > 0 ? (peak - capital) / peak : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;

    daily.push({ day: buyDay, sellDay, capital, trades: dayTrades, netPnl: dayPnl });
  }

  const tradeCount = trades.length;
  const wins = trades.filter((t) => t.netPnl > 0).length;
  const sum = (f: (t: TradeRecord) => number) => trades.reduce((a, t) => a + f(t), 0);

  return {
    trades,
    daily,
    initialCapital: input.initialCapital,
    finalCapital: capital,
    totalReturn: input.initialCapital > 0 ? capital / input.initialCapital - 1 : 0,
    tradingDays: daily.filter((d) => d.trades > 0).length,
    tradeCount,
    winRate: tradeCount > 0 ? wins / tradeCount : 0,
    avgNetReturn: tradeCount > 0 ? sum((t) => t.netReturn) / tradeCount : 0,
    avgGrossReturn: tradeCount > 0 ? sum((t) => t.grossReturn) / tradeCount : 0,
    totalCost,
    maxDrawdown,
  };
}

/**
 * 기준선 전략. 거래대금 상위 N종목을 고릅니다.
 * D1 의 수급 조건을 전부 뺀 가장 단순한 형태입니다.
 * 이것이 비용 차감 후 플러스인지가 1차 관문입니다.
 */
export function topByTradeValue(
  n: number,
  opts: { minTradeValue?: number; maxPrice?: number } = {},
): Selector {
  const minTradeValue = opts.minTradeValue ?? 0;
  const maxPrice = opts.maxPrice ?? Infinity;
  return (bars) =>
    [...bars]
      .filter((b) => b.tradeValue >= minTradeValue && b.close > 0 && b.close <= maxPrice)
      .sort((a, b) => b.tradeValue - a.tradeValue)
      .slice(0, n)
      .map((b) => ({ code: b.code, market: b.market, close: b.close }));
}

/**
 * screener 규칙을 백테스트 selector 로 씁니다.
 *
 * 실시간 경로와 같은 규칙 함수를 통과시킨 뒤, 남은 종목 중 거래대금 상위
 * maxPicks 개를 삽니다.
 *
 * ⚠️ 과거 이력 조건 때문에 상태를 들고 있습니다. 날짜가 앞으로 가면서
 *    종목별 성과를 쌓습니다. 미래를 보지 않으려면 판정 시점에 그때까지
 *    쌓인 것만 있어야 하므로, 이 selector 는 반드시 날짜 순서대로
 *    호출되어야 합니다. runBacktest 가 그렇게 호출합니다.
 */
export function screenerSelector(opts: {
  params: import("@/modules/screener/params").ScreenParams;
  metaByCode: ReadonlyMap<string, import("@/modules/screener/backtestAdapter").StockMeta>;
  barsByDay: ReadonlyMap<string, readonly Bar[]>;
  days: readonly string[];
  maxPicks: number;
  disabled?: readonly string[];
  /** 날짜별 종목별 공시 제목. 주면 악재 규칙이 작동합니다. */
  disclosures?: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
  /** 날짜별 종목별 정규장 VI 여부(npm run vi:collect). 주면 조회한 종목에 VI 규칙이 작동합니다. */
  vi?: ReadonlyMap<string, ReadonlyMap<string, boolean>>;
  /** 날짜별 판정 결과를 받아 갑니다. 추림 과정을 기록할 때 씁니다. */
  onDay?: (day: string, total: number, passed: number) => void;
}): Selector {
  const dayIndex = new Map(opts.days.map((d, i) => [d, i]));
  // 종목별 과거 성과. 앞으로 걸어가며 쌓습니다.
  const past = new Map<string, number[]>();

  return (bars, day) => {
    const i = dayIndex.get(day);
    const prevDay = i !== undefined && i > 0 ? opts.days[i - 1] : undefined;
    const prev = prevDayMap(opts.barsByDay, prevDay);
    const inputs = toScreenInputs(bars, prev, opts.metaByCode, {
      disclosures: opts.disclosures?.get(day),
      past,
      vi: opts.vi?.get(day),
    });
    const results = screenDay(inputs, opts.params, { disabled: opts.disabled });

    const passedCodes = new Set(results.filter((r) => r.passed).map((r) => r.code));
    opts.onDay?.(day, inputs.length, passedCodes.size);

    // 이번 날의 결과를 과거 이력에 더합니다. 판정이 끝난 뒤여야 합니다.
    //
    // 기본 조건을 만족한 종목만 쌓습니다. 과거 이력은 "이 종목이 비슷한
    // 상황이었을 때 어땠나"를 보는 것이라, 아무 날이나 쌓으면 의미가
    // "그냥 이 종목 평균"으로 바뀝니다.
    const nextDay = i !== undefined ? opts.days[i + 1] : undefined;
    if (nextDay) {
      const nextBars = new Map((opts.barsByDay.get(nextDay) ?? []).map((b) => [b.code, b]));
      for (const inp of inputs) {
        if (!passesBase(inp, opts.params)) continue;
        const nb = nextBars.get(inp.code);
        if (!nb || nb.open <= 0) continue;
        const r = settle(
          { buyPrice: inp.close, sellPrice: nb.open, qty: 1, market: inp.market },
          DEFAULT_COST,
        );
        const list = past.get(inp.code);
        if (list) list.push(r.netReturn);
        else past.set(inp.code, [r.netReturn]);
      }
    }

    return [...bars]
      .filter((b) => passedCodes.has(b.code))
      .sort((a, b) => b.tradeValue - a.tradeValue)
      .slice(0, opts.maxPicks)
      .map((b) => ({ code: b.code, market: b.market, close: b.close }));
  };
}

/**
 * 공시 사유까지 반영한 selector. screenerSelector 를 감싸 2차 필터를 붙입니다.
 *
 * 브리프 3.4 의 두 조건입니다.
 *   - 악재성 공시가 있으면 제외 (유상증자, CB·BW 등)
 *   - 사유가 확인되는 종목을 우선
 */
export function reasonSelector(opts: {
  base: Selector;
  /** 날짜 → 종목 → 공시 제목들 */
  disclosures: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
  /** 제외할 사유 종류 */
  exclude?: readonly import("@/modules/briefing/reason").ReasonKind[];
  /** 이 사유를 가진 종목을 앞으로 당깁니다 */
  prefer?: readonly import("@/modules/briefing/reason").ReasonKind[];
  maxPicks: number;
}): Selector {
  const exclude = new Set(opts.exclude ?? []);
  const prefer = new Set(opts.prefer ?? []);
  return (bars, day) => {
    const dayDisc = opts.disclosures.get(day);
    // 기본 selector 가 상위 N개만 돌려주면 필터 후 남는 게 없으므로,
    // 넉넉히 받은 뒤 여기서 자릅니다. base 에 maxPicks 를 크게 주세요.
    const picks = opts.base(bars, day);

    const kindOf = (code: string) =>
      classifyReason(dayDisc?.get(code) ?? []).kind;

    const kept = picks.filter((p) => !exclude.has(kindOf(p.code)));
    if (prefer.size === 0) return kept.slice(0, opts.maxPicks);

    const preferred = kept.filter((p) => prefer.has(kindOf(p.code)));
    const rest = kept.filter((p) => !prefer.has(kindOf(p.code)));
    return [...preferred, ...rest].slice(0, opts.maxPicks);
  };
}
