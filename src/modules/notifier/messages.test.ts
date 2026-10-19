import { describe, expect, it } from "vitest";
import type { Candidate } from "@/modules/notifier/approval";
import {
  balanceMessage, candidateMessage, decidedMessage, noCandidateMessage,
  orderResultMessage, pausedMessage,
} from "@/modules/notifier/messages";

const cand = (symbol: string, name: string, close: number): Candidate => ({
  symbol, name, close, market: "KOSPI", reason: "수주 공시, 거래량 급증",
});

describe("candidateMessage", () => {
  const base = {
    candidates: [cand("005930", "삼성전자", 50_000), cand("000660", "SK하이닉스", 100_000)],
    allocPerSlot: 500_000,
    now: new Date("2026-09-28T06:40:00Z"), // 15:40 KST
  };

  it("종목과 예상 수량을 보여준다", () => {
    const { text } = candidateMessage(base);
    expect(text).toContain("삼성전자");
    expect(text).toContain("10주"); // 50만 / 5만
    expect(text).toContain("5주");  // 50만 / 10만
  });

  it("시각을 KST 로 표시한다", () => {
    expect(candidateMessage(base).text).toContain("15:40");
  });

  it("전체 승인·쉬기 버튼이 있다", () => {
    const { buttons } = candidateMessage(base);
    const flat = buttons.flat();
    expect(flat.some((b) => b.data === "ap:all")).toBe(true);
    expect(flat.some((b) => b.data === "ap:none")).toBe(true);
  });

  it("종목이 여럿이면 개별 버튼이 있다", () => {
    const { buttons } = candidateMessage(base);
    expect(buttons.flat().filter((b) => b.data.startsWith("ap:one:"))).toHaveLength(2);
  });

  it("종목이 하나면 개별 버튼을 안 만든다", () => {
    const { buttons } = candidateMessage({ ...base, candidates: [cand("005930", "삼성전자", 50_000)] });
    expect(buttons.flat().some((b) => b.data.startsWith("ap:one:"))).toBe(false);
  });

  it("내일 영향 이벤트를 알린다", () => {
    const { text } = candidateMessage({ ...base, events: ["미국 CPI 발표 (21:30)"] });
    expect(text).toContain("CPI");
  });

  it("마크다운 특수문자를 쓰지 않는다", () => {
    // 종목명에 괄호·별표가 있으면 마크다운 파싱이 깨져 메시지가 안 갑니다.
    const { text } = candidateMessage({ ...base, candidates: [cand("A", "테스트(우)*", 1000)] });
    expect(text).toContain("테스트(우)*");
  });
  it("사유와 경고를 함께 싣습니다", () => {
    const { text } = candidateMessage({
      candidates: [{
        symbol: "005930", name: "삼성전자", close: 70000, market: "KOSPI",
        reason: "+5.2% · 거래대금 320억",
        why: "수주·계약 · 확신 높음 — 대형 공급계약을 공시했습니다.",
        warn: "유상증자 결정",
      }],
      allocPerSlot: 500_000,
    });
    expect(text).toContain("💡 이유: 수주·계약 · 확신 높음");
    expect(text).toContain("⚠️ 유상증자 결정");
  });

  it("사유가 없으면 그 줄을 넣지 않습니다", () => {
    const { text } = candidateMessage({
      candidates: [{
        symbol: "005930", name: "삼성전자", close: 70000, market: "KOSPI",
        reason: "+5.2%",
      }],
      allocPerSlot: 500_000,
    });
    expect(text).not.toContain("💡");
    expect(text).not.toContain("⚠️");
  });

  it("가용 자금과 자리당 예산을 머리말에 보여준다", () => {
    const { text } = candidateMessage({
      candidates: [{ symbol: "005930", name: "삼성전자", close: 70000, market: "KOSPI", reason: "+5%" }],
      allocPerSlot: 250_456,
      cash: 500_912,
    });
    expect(text).toContain("가용 500,912원");
    expect(text).toContain("자리당 250,456원");
  });

  it("1주도 못 사면 금액 대신 이유를 적는다", () => {
    const { text, buttons } = candidateMessage({
      candidates: [{ symbol: "005930", name: "삼성전자", close: 70000, market: "KOSPI", reason: "+5%" }],
      allocPerSlot: 3_344,
      cash: 6_689,
    });
    expect(text).toContain("자금 부족으로 1주도 살 수 없습니다");
    expect(text).not.toContain("× 0주");
    expect(text).toContain("🔕 매수 안 함");
    expect(text).toContain("이유: 자금 부족");
    expect(text).not.toContain("시초가에 전량 매도");
    expect(text.indexOf("■ 오늘 결론")).toBeLessThan(text.indexOf("■ 후보 종목"));
    // 승인 버튼을 주면 안 됩니다. 눌러도 아무 일이 없습니다.
    expect(buttons.flat().map((b) => b.data)).toEqual(["ap:none"]);
  });

  it("현금은 있는데 1주가 자리당 예산보다 비싸면 자금 부족이라고 하지 않는다", () => {
    // 2026-10-06 — 가용 50만원, 자리당 25만원, 후보 1주 약 48만원.
    // "자금 부족"이라고 나와 본인이 돈이 없는 줄 알았습니다. 실제 이유는 자리 2개 규칙(D3)입니다.
    const { text } = candidateMessage({
      candidates: [{ symbol: "000660", name: "SK하이닉스", close: 482_000, market: "KOSPI", reason: "+5%" }],
      allocPerSlot: 250_000,
      cash: 500_000,
    });
    expect(text).not.toContain("자금 부족");
    expect(text).toContain("1주 482,000원이 자리당 예산 250,000원보다 비쌉니다");
    expect(text).toContain("한 종목에 자금의 절반 넘게 넣지 않습니다");
    expect(text).toContain("이유: 후보 1주 값이 자리당 예산 250,000원보다 비쌉니다");
  });

  it("살 수 있는 종목만 개별 버튼에 넣는다", () => {
    const { buttons } = candidateMessage({
      candidates: [
        { symbol: "005930", name: "삼성전자", close: 70000, market: "KOSPI", reason: "" },
        { symbol: "000660", name: "SK하이닉스", close: 500000, market: "KOSPI", reason: "" },
      ],
      allocPerSlot: 100_000,
    });
    const data = buttons.flat().map((b) => b.data);
    // 50만원짜리는 10만원 예산으로 못 삽니다.
    expect(data).not.toContain("ap:one:000660");
    expect(data).toContain("ap:all");
  });

});

describe("decidedMessage", () => {
  it("쉬기를 고르면 그렇게 말한다", () => {
    expect(decidedMessage("rejected", [])).toContain("쉬기");
  });

  it("승인하면 선택된 종목을 보여준다", () => {
    expect(decidedMessage("approved", [cand("005930", "삼성전자", 50_000)])).toContain("삼성전자");
  });
});

describe("orderResultMessage", () => {
  it("상태별 아이콘을 붙인다", () => {
    const t = orderResultMessage("매수 결과", [
      { symbol: "005930", qty: 10, status: "sent", detail: "주문번호 123" },
      { symbol: "000660", qty: 5, status: "failed", detail: "잔고 부족" },
      { symbol: "035720", qty: 3, status: "dry_run", detail: "DRY_RUN=true" },
    ]);
    expect(t).toContain("✅");
    expect(t).toContain("❌");
    expect(t).toContain("🧪");
  });

  it("종목명을 붙일 수 있다", () => {
    const t = orderResultMessage("매수 결과",
      [{ symbol: "005930", qty: 10, status: "sent", detail: "ok" }],
      (s) => (s === "005930" ? "삼성전자" : undefined));
    expect(t).toContain("삼성전자");
  });

  it("처리한 게 없으면 그렇게 말한다", () => {
    expect(orderResultMessage("매수 결과", [])).toContain("없습니다");
  });
});

describe("기타 메시지", () => {
  it("후보 없음", () => {
    expect(noCandidateMessage()).toContain("이유: 조건을 모두 만족하는 종목이 없습니다");
    const t = noCandidateMessage("328종목 중 1차 20건, 최종 0건", [{ symbol: "000001", name: "가상전자", reason: "과거 표본 1회 < 3회" }]);
    expect(t).toContain("아깝게 빠진 종목");
    expect(t).toContain("- 가상전자 (000001) — 과거 표본 1회 < 3회");
    expect(noCandidateMessage("x")).not.toContain("아깝게");
  });

  it("이벤트로 쉼", () => {
    expect(pausedMessage("미국 CPI 발표")).toContain("🛑 매수 안 함\n   이유: 미국 CPI 발표");
  });

  it("잔고 — 보유 없음", () => {
    expect(balanceMessage(1_000_000, [])).toContain("보유 종목 없음");
  });

  it("잔고 — 손익률 표시", () => {
    const t = balanceMessage(500_000, [
      { symbol: "005930", qty: 10, avgPrice: 50_000, currentPrice: 55_000 },
    ]);
    expect(t).toContain("+10.00%");
    expect(t).toContain("550,000원");
  });
});
