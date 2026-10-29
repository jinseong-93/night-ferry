// 비공개 화면의 상태 표시 문구. 목록과 상세가 같은 말을 쓰도록 한곳에 둡니다.
import type { SwingPickView, TradeResult } from "@/app/_lib/privateData";

export type Label = { text: string; cls: "up" | "down" | "flat" };

const SELL_REASON: Record<string, string> = { stop: "손절", target: "익절", time: "시간 청산", swap: "교체", manual: "수동" };

export function sellReasonText(r: string | null): string {
  return r ? (SELL_REASON[r] ?? r) : "";
}

/** 테마 스윙 추천이 어디까지 갔는지. 보유 상태가 응답보다 우선합니다. */
export function swingLabel(p: SwingPickView): Label {
  const s = p.position?.status;
  if (s === "closed") return { text: `청산 · ${sellReasonText(p.position!.sellReason)}`, cls: (p.pnl ?? 0) > 0 ? "up" : (p.pnl ?? 0) < 0 ? "down" : "flat" };
  if (s === "open") return { text: "보유 중", cls: "up" };
  if (s === "buying") return { text: "매수 주문 중", cls: "flat" };
  if (s === "closing") return { text: "매도 중", cls: "down" };
  if (s === "cancelled") return { text: "매수 취소", cls: "flat" };
  if (p.response === "approved") return { text: "승인", cls: "flat" };
  if (p.response === "skipped") return { text: "건너뜀", cls: "flat" };
  if (p.response === "expired") return { text: "만료", cls: "flat" };
  return { text: "응답 대기", cls: "flat" };
}

/** D1 추천이 매수까지 갔는지. 왜 안 샀는지가 중요합니다. */
export function d1Label(r: Pick<TradeResult, "buyStatus" | "approved" | "buyQty">): Label {
  if (r.buyStatus === "sent" && r.buyQty === 0) return { text: "미체결", cls: "flat" };
  if (r.buyStatus === "sent") return { text: "매수", cls: "up" };
  if (r.buyStatus === "failed") return { text: "주문 실패", cls: "down" };
  if (r.buyStatus === "dry_run") return { text: "모의", cls: "flat" };
  if (r.approved === false) return { text: "쉼 선택", cls: "flat" };
  if (r.approved === null) return { text: "미승인", cls: "flat" };
  return { text: "미매수", cls: "flat" };
}

export const won = (v: number) => `${Math.round(v).toLocaleString()}원`;
export const signedWon = (v: number) => `${v >= 0 ? "+" : ""}${won(v)}`;

export const PURPOSE_LABEL: Record<string, string> = {
  "swing-brief": "테마 스윙 아침 브리핑", "d1-reason": "종가매매 사유 분석", earnings: "미국 실적 일정",
};
/** 마이크로달러 → "$1.23". 1센트 미만은 소수 넷째 자리까지 보여 줍니다. */
export const usd = (micro: number) => {
  const v = micro / 1e6;
  return `$${v > 0 && v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`;
};
