// 자금·자리 제한이 있는 포트폴리오 시뮬레이션(연구용). 종목별로 미리 정해진 매매 후보를 날짜순으로 실제 계좌처럼 굴립니다. 순수 함수라 테스트됩니다.
//
// 종목별 시뮬레이션은 신호를 전부 산다고 가정해 동시 보유가 수십~수백 종목이 됩니다. 실전은 자리가 몇 개뿐이라
// "어느 신호를 살지"와 "자리가 차서 못 산 신호"가 결과를 바꿉니다. 그걸 보려고 만듭니다.
//
// 하루 순서는 실제 시간 순서를 따릅니다.
//   (1) 시가 매도(손절은 다음 날 시가) → (2) 시가 매수 후보 → (3) 종가 매도(익절·기한) → (4) 종가 매수 후보 → (5) 종가로 평가.
// 처음에는 "매도 전부 → 매수 전부"로 돌려, 그날 종가에 판 돈으로 같은 날 시가에 산 것처럼 계산됐습니다.
// 시가 매수 변형이 자리를 비정상적으로 빨리 돌려 연 25% 로 부풀었습니다(2026-11-07). 시가 매수 때 자리 금액도 전날 종가 평가로 정합니다.
// 한 종목은 한 자리만 씁니다. 자리당 금액은 그 순간 평가액 ÷ 자리 수(남은 현금 한도 안), 수량은 정수입니다.
import type { MaTrade } from "@/modules/backtest/maBounce";

export type Candidate = MaTrade & {
  /** 낮을수록 먼저 삽니다(예: RSI 값) */
  score: number;
  /** 시가에 사는 후보면 true(다음 날 시가 매수). 없으면 종가 매수 */
  buyAtOpen?: boolean;
};

/** 손절은 다음 날 시가에, 나머지(익절·기한·데이터 끝)는 그날 종가에 팝니다 */
const soldAtOpen = (c: Candidate) => c.reason === "stop";

export type PfParams = {
  capital: number;
  slots: number;
  /** 매수·매도 비용(통화 단위). 국내는 cost.ts, 미국은 수수료율로 계산해 넘깁니다 */
  buyCost: (amount: number, c: Candidate) => number;
  sellCost: (amount: number, c: Candidate) => number;
};

export type PfTrade = Candidate & { qty: number; netPnl: number; netReturn: number };

export type PfResult = {
  /** 날짜별 평가액(종가 기준) */
  equity: { day: string; value: number; held: number }[];
  trades: PfTrade[];
  /** 자리나 현금이 없어서 못 산 후보 수 */
  skipped: number;
};

type Pos = { c: Candidate; qty: number; paid: number; last: number };

export function simulatePortfolio(
  days: readonly string[],
  candidates: readonly Candidate[],
  closeOf: (code: string, day: string) => number | undefined,
  p: PfParams,
): PfResult {
  const byDay = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const list = byDay.get(c.buyDay);
    if (list) list.push(c);
    else byDay.set(c.buyDay, [c]);
  }
  for (const list of byDay.values()) list.sort((a, b) => a.score - b.score || a.code.localeCompare(b.code));

  let cash = p.capital;
  let open: Pos[] = [];
  const trades: PfTrade[] = [];
  const equity: PfResult["equity"] = [];
  let skipped = 0;

  const sellDue = (day: string, atOpen: boolean) => {
    const keep: Pos[] = [];
    for (const pos of open) {
      if (pos.c.sellDay !== day || soldAtOpen(pos.c) !== atOpen) { keep.push(pos); continue; }
      const amount = pos.qty * pos.c.sellPrice;
      const fee = p.sellCost(amount, pos.c);
      cash += amount - fee;
      const netPnl = amount - fee - pos.paid;
      trades.push({ ...pos.c, qty: pos.qty, netPnl, netReturn: netPnl / pos.paid });
    }
    open = keep;
  };
  /** 평가액. afterClose 가 false 면(시가 시점) 오늘 종가를 아직 모르므로 마지막으로 아는 가격을 씁니다 */
  const value = (day: string, afterClose: boolean) => {
    let v = cash;
    for (const pos of open) {
      const px = afterClose ? closeOf(pos.c.code, day) : undefined;
      if (px !== undefined && px > 0) pos.last = px;
      v += pos.qty * pos.last;
    }
    return v;
  };

  const buy = (day: string, list: readonly Candidate[], afterClose: boolean) => {
    for (const c of list) {
      if (open.length >= p.slots || open.some((x) => x.c.code === c.code)) { skipped++; continue; }
      const target = Math.min(value(day, afterClose) / p.slots, cash);
      // 비용을 넣어도 현금 안에 들어오는 최대 수량
      let qty = Math.floor(target / c.buyPrice);
      while (qty > 0 && qty * c.buyPrice + p.buyCost(qty * c.buyPrice, c) > cash) qty--;
      if (qty < 1) { skipped++; continue; }
      const amount = qty * c.buyPrice;
      const paid = amount + p.buyCost(amount, c);
      cash -= paid;
      open.push({ c, qty, paid, last: c.buyPrice });
    }
  };

  for (const day of days) {
    const todays = byDay.get(day) ?? [];
    sellDue(day, true);
    buy(day, todays.filter((c) => c.buyAtOpen), false);
    sellDue(day, false);
    buy(day, todays.filter((c) => !c.buyAtOpen), true);
    equity.push({ day, value: value(day, true), held: open.length });
  }
  return { equity, trades, skipped };
}

/** 평가액 곡선 → 연복리 수익률과 최대 낙폭 */
export function curveStats(equity: readonly { day: string; value: number }[], capital: number): { final: number; cagr: number; mdd: number } {
  if (equity.length === 0) return { final: capital, cagr: 0, mdd: 0 };
  let peak = capital, mdd = 0;
  for (const e of equity) {
    peak = Math.max(peak, e.value);
    mdd = Math.max(mdd, 1 - e.value / peak);
  }
  const final = equity[equity.length - 1]!.value;
  const years = (Date.parse(equity[equity.length - 1]!.day) - Date.parse(equity[0]!.day)) / (365.25 * 86_400_000);
  return { final, cagr: years > 0 ? (final / capital) ** (1 / years) - 1 : 0, mdd };
}
