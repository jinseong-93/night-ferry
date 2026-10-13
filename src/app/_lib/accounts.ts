// 비공개 화면 상단 줄의 계좌 요약과 종목 시세. 화면을 열 때 KIS 에서 조회만 합니다(주문 없음).
//
// 한 계좌·한 종목이 실패해도 화면은 떠야 해서 예외를 던지지 않고 null 로 둡니다.
import { KisBroker } from "@/lib/broker/kis";
import { getConfig, getSwingConfig } from "@/lib/config";
import { kisRequest } from "@/lib/kis/client";
import { fetchDayQuote } from "@/modules/screener/kisAdapter";

export type AccountSummary = {
  /** 주문가능현금 */
  cash: number;
  /** 보유 평가금액 */
  evalAmt: number;
  /** 보유 평가손익(매입가 대비, 비용 전) */
  evalPnl: number;
  holdings: number;
};

async function summarize(broker: KisBroker): Promise<AccountSummary | null> {
  try {
    const b = await broker.getBalance();
    return {
      cash: b.cash,
      evalAmt: b.holdings.reduce((a, h) => a + h.qty * h.currentPrice, 0),
      evalPnl: b.holdings.reduce((a, h) => a + h.qty * (h.currentPrice - h.avgPrice), 0),
      holdings: b.holdings.length,
    };
  } catch {
    return null;
  }
}

export async function accountSummaries(): Promise<{ d1: AccountSummary | null; swing: AccountSummary | null }> {
  const [d1, swing] = await Promise.all([summarize(new KisBroker(getConfig)), summarize(new KisBroker(getSwingConfig))]);
  return { d1, swing };
}

export type Quote = { price: number; prevClose: number };

/** 여러 종목 현재가. 실패한 종목은 빠집니다. 순서대로 부릅니다 — KIS 초당 한도. */
export async function quotes(symbols: readonly string[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  for (const s of new Set(symbols)) {
    try {
      const q = await fetchDayQuote(s);
      if (q.close > 0) out.set(s, { price: q.close, prevClose: q.prevClose });
    } catch {
      // 시세가 없으면 화면에 "—" 로 둡니다.
    }
  }
  return out;
}

// ── 임시 진단 (2026-10-13) ───────────────────────────────────────────────
// 어제 판 스피어 대금이 "종가매매 주문가능"에 안 잡히는 것 같아(18,838원), KIS 현금 필드를 원래 값 그대로 봅니다.
// 어느 필드가 재사용(미결제 매도) 금액을 담는지 확인하면 지웁니다. 조회만 합니다.
const DIAG_PSBL = ["ord_psbl_cash", "nrcvb_buy_amt", "max_buy_amt", "ruse_psbl_amt"] as const;
const DIAG_BAL = ["dnca_tot_amt", "nxdy_excc_amt", "prvs_rcdl_excc_amt", "thdt_sll_amt", "thdt_buy_amt"] as const;

export async function d1CashDiag(): Promise<{ key: string; value: string }[]> {
  const c = getConfig();
  const acct = { CANO: c.accountNo, ACNT_PRDT_CD: c.accountProduct };
  const out: { key: string; value: string }[] = [];
  try {
    const r = await kisRequest<{ rt_cd: string; output?: Record<string, string> }>({
      method: "GET", path: "/uapi/domestic-stock/v1/trading/inquire-psbl-order", trId: c.mode === "real" ? "TTTC8908R" : "VTTC8908R",
      query: { ...acct, PDNO: "005930", ORD_UNPR: "0", ORD_DVSN: "01", CMA_EVLU_AMT_ICLD_YN: "N", OVRS_ICLD_YN: "N" },
    });
    for (const k of DIAG_PSBL) out.push({ key: k, value: r.body.output?.[k] ?? "(없음)" });
  } catch (e) {
    out.push({ key: "매수가능조회", value: `실패 ${e instanceof Error ? e.message : String(e)}` });
  }
  try {
    const r = await kisRequest<{ rt_cd: string; output2?: Record<string, string>[] }>({
      method: "GET", path: "/uapi/domestic-stock/v1/trading/inquire-balance", trId: c.mode === "real" ? "TTTC8434R" : "VTTC8434R",
      query: { ...acct, AFHR_FLPR_YN: "N", OFL_YN: "", INQR_DVSN: "02", UNPR_DVSN: "01", FUND_STTL_ICLD_YN: "N",
        FNCG_AMT_AUTO_RDPT_YN: "N", PRCS_DVSN: "00", CTX_AREA_FK100: "", CTX_AREA_NK100: "" },
    });
    const o2 = r.body.output2?.[0] ?? {};
    for (const k of DIAG_BAL) out.push({ key: k, value: o2[k] ?? "(없음)" });
  } catch (e) {
    out.push({ key: "잔고조회", value: `실패 ${e instanceof Error ? e.message : String(e)}` });
  }
  return out;
}
