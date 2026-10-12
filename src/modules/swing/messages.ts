// 테마 스윙 텔레그램 문안. 순수 함수라 테스트됩니다. 마크다운을 쓰지 않습니다(종목명 특수문자로 발송이 깨짐).
import type { Button } from "@/modules/notifier/telegram";
import type { Brief } from "@/modules/swing/analyze";
import type { Dropped, PlannedPick } from "@/modules/swing/plan";
import { SWING_RULES } from "@/modules/swing/rules";

const won = (v: number) => `${Math.round(v).toLocaleString()}원`;
const rate = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%`;

/**
 * 08:00 추천. 종목마다 [매수] [건너뛰기] 버튼. 추천 id 는 picks 와 같은 순서입니다.
 * noBuy 가 있으면 추천만 보냅니다 — 버튼이 없으니 승인될 수 없고, 주수는 자리 금액 기준 참고값입니다.
 */
export function briefMessage(opts: {
  brief: Brief | null;
  picks: readonly PlannedPick[];
  pickIds: readonly number[];
  dropped: readonly Dropped[];
  cash: number;
  openCount: number;
  hhmm: string;
  /** 매수하지 않는 이유. 있으면 추천만 보냅니다 */
  noBuy?: string | null;
}): { text: string; buttons: Button[][] } {
  const L = [`🧭 테마 스윙 (${opts.hhmm})`, `   가용 ${won(opts.cash)} · 보유 ${opts.openCount}/${SWING_RULES.slots}자리`];
  if (opts.noBuy) L.push("", `🔕 추천만 보냅니다 — 오늘은 매수하지 않습니다`, `   ${opts.noBuy}`);
  if (opts.brief?.market) L.push("", opts.brief.market);

  const buttons: Button[][] = [];
  if (opts.picks.length === 0) {
    L.push("", opts.brief ? "오늘은 살 만한 추천이 없습니다." : "분석에 실패해 오늘은 추천이 없습니다.");
  }

  let n = 0;
  for (const theme of [...new Set(opts.picks.map((p) => p.theme))]) {
    const why = opts.brief?.themes.find((t) => t.name === theme)?.why;
    L.push("", `[${theme}]${why ? ` ${why}` : ""}`);
    opts.picks.forEach((p, i) => {
      if (p.theme !== theme) return;
      n++;
      L.push(`${n}. ${p.name} (${p.symbol})`);
      if (p.reason) L.push(`   ${p.reason}`);
      L.push(`   매수 ≤ ${won(p.buyHigh)} × ${p.qty}주 = 약 ${won(p.buyHigh * p.qty)}${opts.noBuy ? " (자리 금액 기준 참고)" : ""}`);
      L.push(`   손절 ${won(p.stop)} (${rate(p.stopRate)}) · 목표 ${won(p.target)} (${rate(p.targetRate)})`);
      for (const e of p.evidence.slice(0, 2)) L.push(`   📰 ${e.title}`);
      if (opts.noBuy) return;
      buttons.push([
        { text: `${n}번 매수`, data: `sw:buy:${opts.pickIds[i]}` },
        { text: `${n}번 건너뛰기`, data: `sw:skip:${opts.pickIds[i]}` },
      ]);
    });
  }

  const holdings = opts.brief?.holdings ?? [];
  if (holdings.length > 0) {
    L.push("", "보유 의견");
    for (const h of holdings) L.push(`- ${h.symbol} ${h.opinion}: ${h.why}`);
  }
  if (opts.dropped.length > 0) L.push("", `뺀 제안 ${opts.dropped.length}건 (기록에 남김)`);

  L.push("", `09:00~10:00 지정가 매수 · 손절 자동 · ${SWING_RULES.holdDays}거래일째 15:10 정리`);
  L.push("LLM 이 기사로 만든 참고 자료입니다. 결정은 본인이 합니다.");
  return { text: L.join("\n"), buttons };
}

/** 버튼을 누른 뒤 그 줄을 바꿔 적을 문구. */
export function pickDecidedText(p: { name: string; symbol: string; qty: number; buyHigh: number }, kind: "approved" | "skipped"): string {
  return kind === "approved"
    ? `✅ ${p.name} (${p.symbol}) 매수 승인 — ≤ ${won(p.buyHigh)} × ${p.qty}주. 09:00 이후 주문합니다.`
    : `⏭ ${p.name} (${p.symbol}) 건너뜀`;
}

/** 15:40 일일 요약. 보유 종목 평가와 오늘 청산 결과. */
export function summaryMessage(opts: {
  cash: number;
  open: readonly { name: string; symbol: string; qty: number; buyPrice: number; price: number | null; holdUntil: string | null }[];
  closedToday: readonly { name: string; symbol: string; reason: string; buyPrice: number | null; sellPrice: number | null }[];
}): string {
  const REASON: Record<string, string> = { stop: "손절", time: "시간 청산", target: "익절", swap: "교체", manual: "수동" };
  const evalSum = opts.open.reduce((a, p) => a + p.qty * (p.price ?? p.buyPrice), 0);
  const L = ["🌙 테마 스윙 오늘", `   현금 ${won(opts.cash)} · 보유 평가 ${won(evalSum)} · 합계 ${won(opts.cash + evalSum)}`];
  if (opts.closedToday.length > 0) {
    L.push("", "오늘 청산");
    for (const c of opts.closedToday) {
      const r = c.buyPrice && c.sellPrice ? ` ${rate(c.sellPrice / c.buyPrice - 1)}` : "";
      L.push(`- ${c.name} (${c.symbol}) ${REASON[c.reason] ?? c.reason}${r}`);
    }
  }
  if (opts.open.length > 0) {
    L.push("", "보유");
    for (const p of opts.open) {
      const r = p.price ? ` ${rate(p.price / p.buyPrice - 1)}` : "";
      L.push(`- ${p.name} (${p.symbol}) ${p.qty}주 @ ${won(p.buyPrice)}${r}${p.holdUntil ? ` · ${p.holdUntil} 정리` : ""}`);
    }
  }
  if (opts.open.length === 0 && opts.closedToday.length === 0) L.push("", "보유·청산 없음");
  L.push("", "손익은 세금·수수료 전입니다.");
  return L.join("\n");
}
