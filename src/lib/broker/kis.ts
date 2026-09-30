// KIS 증권사 구현. 실제로 주문을 보냅니다.
//
// ⚠️ 이 파일은 실전 주문을 냅니다. 안전장치는 trading 모듈이 담당하고,
//    여기서는 "시키면 보낸다"만 합니다. 직접 호출하지 마세요.
import { getConfig } from "@/lib/config";
import { kisRequest } from "@/lib/kis/client";
import type { Balance, Broker, Holding, OrderRequest, OrderResult } from "@/lib/broker/types";

const ORDER_PATH = "/uapi/domestic-stock/v1/trading/order-cash";
const BALANCE_PATH = "/uapi/domestic-stock/v1/trading/inquire-balance";

/** 주문 tr_id. 과거 TTTC0802U/0801U 에서 바뀐 값입니다. 공식 샘플로 확인했습니다. */
const TR_ORDER = {
  real: { buy: "TTTC0012U", sell: "TTTC0011U" },
  paper: { buy: "VTTC0012U", sell: "VTTC0011U" },
} as const;

const TR_BALANCE = { real: "TTTC8434R", paper: "VTTC8434R" } as const;

/**
 * 주문구분 코드(ORD_DVSN).
 *
 * ⚠️ 시간외 종가 코드가 **미확인**입니다.
 *    2026-09-14 KRX 제도 변경으로 시간외 단일가가 폐지됐고, 장후 시간외
 *    종가매매(15:40~16:00)는 유지됐습니다. 다만 그 구간의 주문구분 코드가
 *    여전히 "06" 인지 공식 문서로 확인하지 못했습니다.
 *    개발자포털 명세가 로그인 뒤에 있고, 공식 저장소 샘플은 "05: 장전 시간외"
 *    까지만 적고 나머지는 "API 문서 참조"로 넘깁니다.
 *
 *    실제 주문으로만 확정됩니다. 환경변수로 덮어쓸 수 있게 해 두었습니다.
 *    확인되면 docs/troubleshooting/ 에 기록하고 이 주석을 지우세요.
 */
export const ORD_DVSN = {
  지정가: "00",
  시장가: "01",
  조건부지정가: "02",
  최유리지정가: "03",
  장전시간외: "05",
  /**
   * 장후 시간외 종가 (15:40~16:00). **2026-09-30 실주문으로 확인됐습니다.**
   *
   * 값이 맞는지 오래 미확인이었는데, 첫 실매수에서 KIS 가
   * `[APBK1155] 시간외종가주문은 주문단가를 입력할 수 없습니다` 를 돌려줬습니다.
   * 주문구분을 시간외 종가로 **인식했다**는 뜻이므로 "06" 이 맞습니다.
   * (거부 사유는 코드가 아니라 단가를 같이 보낸 것이었습니다.)
   *
   * 제도가 또 바뀌면 KIS_ORD_DVSN_CLOSE 로 덮어쓸 수 있게 열어 둡니다.
   */
  시간외종가: process.env["KIS_ORD_DVSN_CLOSE"] ?? "06",
} as const;

type OrderResponse = {
  rt_cd: string;
  msg_cd?: string;
  msg1?: string;
  output?: { KRX_FWDG_ORD_ORGNO?: string; ODNO?: string; ORD_TMD?: string };
};

type BalanceRow = {
  pdno?: string; // 종목코드
  hldg_qty?: string; // 보유수량
  pchs_avg_pric?: string; // 매입평균가
  prpr?: string; // 현재가
  evlu_pfls_rt?: string; // 평가손익률
};

type BalanceResponse = {
  rt_cd: string;
  msg1?: string;
  output1?: BalanceRow[];
  output2?: { dnca_tot_amt?: string; ord_psbl_cash?: string }[];
};

const num = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export class KisBroker implements Broker {
  async getBalance(): Promise<Balance> {
    const c = getConfig();
    const res = await kisRequest<BalanceResponse>({
      method: "GET",
      path: BALANCE_PATH,
      trId: TR_BALANCE[c.mode],
      query: {
        CANO: c.accountNo,
        ACNT_PRDT_CD: c.accountProduct,
        AFHR_FLPR_YN: "N", // 시간외단일가 여부
        OFL_YN: "",
        INQR_DVSN: "02", // 종목별
        UNPR_DVSN: "01",
        FUND_STTL_ICLD_YN: "N",
        FNCG_AMT_AUTO_RDPT_YN: "N",
        PRCS_DVSN: "00", // 전일매매 포함
        CTX_AREA_FK100: "",
        CTX_AREA_NK100: "",
      },
    });

    const holdings: Holding[] = [];
    for (const r of res.body.output1 ?? []) {
      const qty = num(r.hldg_qty);
      if (!r.pdno || qty <= 0) continue;
      holdings.push({
        symbol: r.pdno,
        qty,
        avgPrice: num(r.pchs_avg_pric),
        currentPrice: num(r.prpr),
      });
    }

    const summary = res.body.output2?.[0];
    return { cash: num(summary?.ord_psbl_cash ?? summary?.dnca_tot_amt), holdings };
  }

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    const c = getConfig();
    if (req.qty < 1) throw new Error(`수량은 1주 이상이어야 합니다: ${req.qty}`);

    // 주문구분을 안 주면 지정가/시장가로 갈립니다.
    const ordDvsn = req.ordDvsn ?? (req.price === undefined ? ORD_DVSN.시장가 : ORD_DVSN.지정가);

    // 단가를 보내면 안 되는 주문구분이 있습니다. 0 으로 보냅니다.
    //
    //   시장가       체결가를 지정하지 않습니다
    //   시간외 종가  가격이 당일 종가로 고정입니다. 단가를 넣으면 거부됩니다
    //                [APBK1155] 시간외종가주문은 주문단가를 입력할 수 없습니다
    //
    // 첫 실매수(2026-09-30)가 이것 때문에 두 건 다 실패했습니다.
    // 역설적으로 이 에러가 ORD_DVSN "06" 이 **맞다는 증거**입니다 —
    // KIS 가 시간외 종가 주문으로 인식했다는 뜻이니까요.
    const noPrice = ordDvsn === ORD_DVSN.시장가 || ordDvsn === ORD_DVSN.시간외종가;
    const ordUnpr = noPrice ? "0" : String(req.price ?? 0);

    const res = await kisRequest<OrderResponse>({
      method: "POST",
      path: ORDER_PATH,
      trId: TR_ORDER[c.mode][req.side],
      body: {
        CANO: c.accountNo,
        ACNT_PRDT_CD: c.accountProduct,
        PDNO: req.symbol,
        ORD_DVSN: ordDvsn,
        ORD_QTY: String(req.qty),
        ORD_UNPR: ordUnpr,
        // 넥스트레이드 도입으로 생긴 필수 파라미터입니다. 빠뜨리면 실패합니다.
        EXCG_ID_DVSN_CD: "KRX",
        ...(req.side === "sell" ? { SLL_TYPE: "01" } : {}), // 01: 일반매도
      },
    });

    const orderNo = res.body.output?.ODNO;
    if (!orderNo) {
      throw new Error(`주문번호가 응답에 없습니다: ${res.body.msg1 ?? "(메시지 없음)"}`);
    }
    return { orderNo };
  }
}
