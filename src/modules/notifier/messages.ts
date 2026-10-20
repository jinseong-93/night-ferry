// 텔레그램 메시지 문안. 순수 함수라 테스트됩니다.
//
// 마크다운을 쓰지 않습니다. 종목명에 특수문자가 있으면 파싱이 깨져
// 메시지가 아예 안 갑니다. 알림이 안 가는 것이 가장 나쁩니다.
import type { Button } from "@/modules/notifier/telegram";
import type { Candidate } from "@/modules/notifier/approval";
import { qtyFor, type OrderOutcome } from "@/modules/trading";

const won = (v: number) => `${Math.round(v).toLocaleString()}원`;

/** 15:40 후보 발송. */
export function candidateMessage(opts: {
  candidates: readonly Candidate[];
  /**
   * 자리당 예산(원). `allocPerSlot()` 이 계산한 값을 그대로 넣으세요.
   * MAX_ORDER_KRW 를 그냥 넣으면 실제 매수 수량과 달라집니다.
   */
  allocPerSlot: number;
  /** 주문가능현금. 머리말에 보여 줍니다. 모르면 생략합니다. */
  cash?: number;
  /** 내일 영향 이벤트 요약. 없으면 생략 */
  events?: readonly string[];
  now?: Date;
}): { text: string; buttons: Button[][] } {
  const t = opts.now ?? new Date();
  const hhmm = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(t);

  const lines = [`📋 종가매매 (${hhmm})`];

  // 자금 상황을 먼저 보여 줍니다. 수량이 왜 그렇게 나왔는지 알 수 있어야 합니다.
  if (opts.cash !== undefined) {
    lines.push(`   가용 ${won(opts.cash)} · 자리당 ${won(opts.allocPerSlot)}`);
  }

  // 맨 위에 결론과 이유를 둡니다. 살 수 없다는 말이 맨 끝에 있어 한눈에 안 보였습니다(2026-10-19).
  const buyable = opts.candidates.filter((c) => qtyFor(opts.allocPerSlot, c.close) > 0);
  lines.push("", "■ 오늘 결론");
  if (buyable.length > 0) {
    lines.push(`✅ 매수 가능 ${buyable.length}종목 — 승인하면 15:40~16:00 시간외 종가로 삽니다`);
    const left = opts.candidates.length - buyable.length;
    if (left > 0) lines.push(`   ${left}종목은 자리당 예산으로 1주도 못 사서 뺍니다`);
  } else {
    lines.push("🔕 매수 안 함");
    // 현금이 1주 값보다 많으면 돈이 아니라 자리 2개 규칙(D3) 때문입니다.
    const slotOnly = opts.cash !== undefined && opts.candidates.some((c) => opts.cash! >= c.close);
    lines.push(slotOnly
      ? `   이유: 후보 1주 값이 자리당 예산 ${won(opts.allocPerSlot)}보다 비쌉니다(자리 2개 규칙)`
      : `   이유: 자금 부족 — ${opts.cash !== undefined ? `가용 ${won(opts.cash)}으로 ` : ""}후보를 1주도 살 수 없습니다`);
    lines.push("   후보는 참고로만 보냅니다");
  }

  if (opts.events?.length) {
    lines.push("", "⚠️ 내일 영향 이벤트");
    for (const e of opts.events) lines.push(`   ${e}`);
  }

  lines.push("", "■ 후보 종목");
  opts.candidates.forEach((c, i) => {
    const qty = qtyFor(opts.allocPerSlot, c.close);
    lines.push(`${i + 1}. ${c.name} (${c.symbol})`);
    lines.push(`   선정: ${c.reason}`);
    // 사유는 LLM 이 정리한 것입니다. 판단 재료일 뿐이고 승인은 본인이 합니다.
    if (c.why) lines.push(`   💡 이유: ${c.why}`);
    if (c.warn) lines.push(`   ⚠️ ${c.warn}`);
    // 1주도 못 사면 금액을 보여 줘도 의미가 없습니다. 이유를 적습니다.
    // 현금이 1주 값보다 많으면 돈이 아니라 자리 2개 규칙(D3) 때문입니다. "자금 부족"이라고 쓰면
    // 돈이 없는 줄 압니다(2026-10-06, 가용 50만원 · 1주 48만원).
    if (qty === 0 && opts.cash !== undefined && opts.cash >= c.close) {
      lines.push(`   1주 ${won(c.close)}이 자리당 예산 ${won(opts.allocPerSlot)}보다 비쌉니다`);
      lines.push("   한 종목에 자금의 절반 넘게 넣지 않습니다(자리 2개 규칙)");
    } else if (qty === 0) {
      lines.push(`   ${won(c.close)} · 자금 부족으로 1주도 살 수 없습니다`);
    } else {
      lines.push(`   ${won(c.close)} × ${qty}주 = 약 ${won(qty * c.close)}`);
    }
    lines.push("");
  });

  if (buyable.length > 0) lines.push("내일 09:00 시초가에 전량 매도합니다.");

  // 버튼. 살 수 없는 종목은 개별 버튼에서 뺍니다 — 눌러도 아무 일이 없습니다.
  const rows: Button[][] = [];
  const pickable = opts.candidates
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => qtyFor(opts.allocPerSlot, c.close) > 0);
  if (pickable.length > 1) {
    rows.push(pickable.map(({ c, i }) => ({ text: `${i + 1}번만`, data: `ap:one:${c.symbol}` })));
  }
  rows.push(
    pickable.length > 0
      ? [
          { text: "✅ 전체 승인", data: "ap:all" },
          { text: "🛑 오늘 쉬기", data: "ap:none" },
        ]
      : [{ text: "🛑 확인", data: "ap:none" }],
  );

  return { text: lines.join("\n").trimEnd(), buttons: rows };
}

/** 후보가 없는 날. */
export function noCandidateMessage(
  reason?: string,
  nearMisses: readonly { symbol: string; name: string; reason: string }[] = [],
): string {
  const lines = ["📋 종가매매", "", "■ 오늘 결론", "📭 매수 안 함", "   이유: 조건을 모두 만족하는 종목이 없습니다"];
  if (reason) lines.push(`   (${reason})`);
  if (nearMisses.length > 0) {
    // 매수 신호가 아닙니다. 규칙이 실제로 손실을 막는지 주간 리포트가 다음 날 결과로 채점합니다.
    lines.push("", "■ 아깝게 빠진 종목 (조건 하나만 미달 · 매수 안 함)");
    for (const n of nearMisses) lines.push(`- ${n.name} (${n.symbol}) — ${n.reason}`);
  }
  return lines.join("\n");
}

/** 중요 이벤트로 쉬는 날. */
export function pausedMessage(reason: string): string {
  return `📋 종가매매\n\n■ 오늘 결론\n🛑 매수 안 함\n   이유: ${reason}\n\n후보와 브리핑은 평소대로 기록합니다.`;
}

/** 주문 결과. */
export function orderResultMessage(
  title: string,
  outcomes: readonly OrderOutcome[],
  nameOf?: (symbol: string) => string | undefined,
): string {
  if (outcomes.length === 0) return `${title}\n\n처리한 종목이 없습니다.`;
  const icon: Record<OrderOutcome["status"], string> = {
    sent: "✅", failed: "❌", dry_run: "🧪", skipped: "⏭️",
  };
  const lines = [title, ""];
  for (const o of outcomes) {
    const name = nameOf?.(o.symbol) ?? o.symbol;
    lines.push(`${icon[o.status]} ${name} ${o.qty > 0 ? `${o.qty}주` : ""}`.trimEnd());
    lines.push(`   ${o.detail}`);
  }
  return lines.join("\n");
}

/** 승인 후 따로 보내는 결과 메시지. 원래 후보 메시지는 버튼만 지우고 남깁니다. */
export function decidedMessage(
  kind: "approved" | "rejected",
  picked: readonly Candidate[],
): string {
  if (kind === "rejected") return "🛑 종가매매 — 오늘 쉬기로 했습니다.";
  if (picked.length === 0) return "✅ 종가매매 승인했지만 선택된 종목이 없습니다.";
  const lines = ["✅ 종가매매 승인했습니다.", ""];
  for (const c of picked) lines.push(`   ${c.name} (${c.symbol})`);
  lines.push("", "15:40~16:00 시간외 종가로 매수합니다.");
  return lines.join("\n");
}

export function errorMessage(where: string, detail: string): string {
  return `❗ ${where} 실패\n\n${detail}`;
}

export function balanceMessage(cash: number, holdings: readonly {
  symbol: string; qty: number; avgPrice: number; currentPrice: number;
}[]): string {
  const lines = ["💰 잔고", "", `현금 ${won(cash)}`];
  if (holdings.length === 0) {
    lines.push("보유 종목 없음");
  } else {
    lines.push("");
    let total = 0;
    for (const h of holdings) {
      const value = h.qty * h.currentPrice;
      total += value;
      const pnl = h.avgPrice > 0 ? (h.currentPrice / h.avgPrice - 1) * 100 : 0;
      lines.push(`${h.symbol} ${h.qty}주  ${won(value)}  ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%`);
    }
    lines.push("", `평가금액 ${won(total)}  합계 ${won(total + cash)}`);
  }
  return lines.join("\n");
}
