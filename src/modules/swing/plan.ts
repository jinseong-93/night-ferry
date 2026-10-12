// LLM 제안을 실제 추천으로 바꿉니다. 코드 확인 → 근거 확인 → 매수 대상 → 자리 → 가격 자르기 → 주수. 순수 함수.
//
// 버린 항목은 이유와 함께 돌려줍니다. 기록(swing_briefs.dropped)에 남겨 LLM 이 무엇을 틀렸는지 나중에 봅니다.
import type { Brief } from "@/modules/swing/analyze";
import {
  buyLimit, eligibility, fitSlots, levelPrices, levelRates, qtyFor,
  type OpenPosition, type StockFacts,
} from "@/modules/swing/rules";

export type Facts = StockFacts & { name: string; prevClose: number };

export type PlannedPick = {
  symbol: string;
  name: string;
  theme: string;
  reason: string;
  evidence: { title: string; link: string }[];
  suggested: { buyHigh: number; target: number; stop: number };
  /** 매수 지정가(상한). 이 가격 위로는 사지 않습니다 */
  buyHigh: number;
  /** 매수 지정가 기준으로 자른 손절·목표. 체결되면 체결가 기준으로 다시 계산합니다 */
  stop: number;
  target: number;
  stopRate: number;
  targetRate: number;
  qty: number;
};

export type Dropped = { symbol: string; why: string };

export function planPicks(opts: {
  brief: Brief;
  news: readonly { title: string; link: string }[];
  /** 마스터·일봉으로 확인한 종목 정보. 없는 코드는 LLM 이 지어낸 것으로 봅니다 */
  facts: ReadonlyMap<string, Facts>;
  open: readonly OpenPosition[];
  boughtToday: number;
  banned: ReadonlySet<string>;
  cash: number;
}): { picks: PlannedPick[]; dropped: Dropped[] } {
  const dropped: Dropped[] = [];
  const candidates: { theme: string; evidence: number[]; pick: Brief["themes"][number]["picks"][number] }[] = [];

  for (const t of opts.brief.themes) {
    const evidence = t.evidence.filter((n) => Number.isInteger(n) && n >= 1 && n <= opts.news.length);
    for (const p of t.picks) {
      if (evidence.length === 0) { dropped.push({ symbol: p.symbol, why: `테마 "${t.name}" 에 입력 기사 근거가 없음` }); continue; }
      const f = opts.facts.get(p.symbol);
      if (!f) { dropped.push({ symbol: p.symbol, why: "마스터에 없는 종목코드" }); continue; }
      const e = eligibility(f);
      if (!e.ok) { dropped.push({ symbol: p.symbol, why: e.why }); continue; }
      if (!(f.prevClose > 0)) { dropped.push({ symbol: p.symbol, why: "전일 종가를 모름" }); continue; }
      // 자리를 나누기 전에 거릅니다. 살 수 없는 고가주가 하루 신규 한도를 먼저 차지하면 살 수 있는 종목까지 빠집니다(2026-10-12).
      const high = buyLimit(f.prevClose, p.buyHigh);
      if (qtyFor(high, opts.cash) < 1) { dropped.push({ symbol: p.symbol, why: `1주 ${high.toLocaleString()}원을 살 현금·자리 금액이 없음` }); continue; }
      candidates.push({ theme: t.name, evidence, pick: p });
    }
  }

  const fit = fitSlots({
    proposals: candidates.map((c) => ({ symbol: c.pick.symbol, theme: c.theme })),
    open: opts.open,
    boughtToday: opts.boughtToday,
    banned: opts.banned,
  });
  dropped.push(...fit.drop);
  const taken = new Set(fit.take.map((t) => t.symbol));

  const picks: PlannedPick[] = [];
  let cash = opts.cash;
  for (const c of candidates) {
    if (!taken.has(c.pick.symbol)) continue;
    taken.delete(c.pick.symbol); // 같은 코드가 두 테마에 나와도 한 번만
    const f = opts.facts.get(c.pick.symbol)!;
    const buyHigh = buyLimit(f.prevClose, c.pick.buyHigh);
    const rates = levelRates(buyHigh, { stop: c.pick.stop, target: c.pick.target });
    const { stop, target } = levelPrices(buyHigh, rates);
    const qty = qtyFor(buyHigh, cash);
    if (qty < 1) { dropped.push({ symbol: c.pick.symbol, why: `1주 ${buyHigh.toLocaleString()}원을 살 현금·자리 금액이 없음` }); continue; }
    cash -= qty * buyHigh;
    picks.push({
      symbol: c.pick.symbol,
      name: f.name,
      theme: c.theme,
      reason: c.pick.reason,
      evidence: c.evidence.map((n) => opts.news[n - 1]!).map((n) => ({ title: n.title, link: n.link })),
      suggested: { buyHigh: c.pick.buyHigh, target: c.pick.target, stop: c.pick.stop },
      buyHigh, stop, target,
      stopRate: rates.stopRate, targetRate: rates.targetRate,
      qty,
    });
  }
  return { picks, dropped };
}
