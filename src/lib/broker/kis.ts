// KIS 증권사 구현. 실제로 주문을 보냅니다.
//
// ⚠️ 이 파일은 실전 주문을 냅니다. 안전장치는 trading 모듈이 담당하고,
//    여기서는 "시키면 보낸다"만 합니다. 직접 호출하지 마세요.
import { getConfig, type KisAccount } from "@/lib/config";
import { toCompact } from "@/modules/calendar/date";
import { kisRequest } from "@/lib/kis/client";
import type { Balance, Broker, Holding, OrderRequest, OrderResult } from "@/lib/broker/types";

const ORDER_PATH = "/uapi/domestic-stock/v1/trading/order-cash";
const CCLD_PATH = "/uapi/domestic-stock/v1/trading/inquire-daily-ccld";
const TR_CCLD = { real: "TTTC0081R", paper: "VTTC0081R" } as const;

const PSBL_ORDER_PATH = "/uapi/domestic-stock/v1/trading/inquire-psbl-order";
const TR_PSBL = { real: "TTTC8908R", paper: "VTTC8908R" } as const;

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
  /**
   * 스톱지정가 (테마 스윙 손절). **미확인입니다.**
   *
   * 공식 저장소(koreainvestment/open-trading-api)로 확인한 것은 주문 API 에 조건가격(CNDT_PRIC,
   * "스탑지정가호가 주문 시 사용") 필드가 있다는 것까지입니다. 코드 값은 어디에도 없어 "22" 로 시작합니다.
   * 첫 손절 주문의 응답으로 확정합니다. 거부되면 그 종목은 5분 감시로 넘어갑니다(swing/tick.ts).
   * KIS_ORD_DVSN_STOP 으로 덮어쓸 수 있습니다.
   */
  스톱지정가: process.env["KIS_ORD_DVSN_STOP"] ?? "22",
} as const;

const CANCEL_PATH = "/uapi/domestic-stock/v1/trading/order-rvsecncl";
const TR_CANCEL = { real: "TTTC0013U", paper: "VTTC0013U" } as const;
const OPEN_ORDERS_PATH = "/uapi/domestic-stock/v1/trading/inquire-psbl-rvsecncl";
/** 정정취소가능주문조회. 모의투자는 지원하지 않는 API 입니다. */
const TR_OPEN_ORDERS = "TTTC0084R";

export type OpenOrder = {
  orderNo: string;
  orgNo: string;
  symbol: string;
  side: "buy" | "sell";
  /** 정정·취소 가능 수량(= 미체결 잔량) */
  remaining: number;
  /** 스톱지정가 조건가격. 스톱 주문이 아니면 0 */
  stopCondPrice: number;
};

type OpenOrdersResponse = {
  rt_cd: string;
  msg1?: string;
  output?: { odno?: string; ord_gno_brno?: string; pdno?: string; sll_buy_dvsn_cd?: string; psbl_qty?: string; stpm_cndt_pric?: string }[];
};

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

export type Fill = {
  /** 주문일자 YYYY-MM-DD */
  day: string;
  symbol: string;
  name: string;
  side: "buy" | "sell";
  /** 체결 수량. 미체결이면 0 */
  qty: number;
  /** 평균 체결가 */
  price: number;
  amount: number;
  /** 증권사 주문번호. 우리 기록과 맞추는 열쇠입니다 */
  orderNo: string;
};

type CcldRow = {
  ord_dt?: string;
  odno?: string;
  pdno?: string;
  prdt_name?: string;
  sll_buy_dvsn_cd?: string; // 01 매도 02 매수
  tot_ccld_qty?: string;
  avg_prvs?: string;
  tot_ccld_amt?: string;
};

type CcldResponse = { rt_cd: string; msg1?: string; output1?: CcldRow[] };

type PsblOrderResponse = {
  rt_cd: string;
  msg1?: string;
  output?: {
    /** 주문가능현금 */
    ord_psbl_cash?: string;
    /** 미수 없이 살 수 있는 금액 */
    nrcvb_buy_amt?: string;
    max_buy_amt?: string;
  };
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

/**
 * 매수가능조회 응답에서 주문에 쓸 금액을 고릅니다.
 *
 * `ord_psbl_cash` 는 결제된 현금만 셉니다. 판 지 이틀이 안 된 매도 대금(`ruse_psbl_amt`, 재사용 가능)이 빠져서,
 * 아침에 팔고 오후에 사는 종가매매가 매번 "살 돈 없음"이 됐습니다(2026-10-13 실제 응답:
 * ord_psbl_cash 18,838 · ruse_psbl_amt 431,657 · nrcvb_buy_amt 448,257). 미수 없이 살 수 있는 `nrcvb_buy_amt` 를 씁니다.
 * 그 값이 없거나 0 이면 더 작은 쪽인 `ord_psbl_cash` 로 떨어집니다(안전한 쪽).
 */
export function orderableFrom(o: { ord_psbl_cash?: string; nrcvb_buy_amt?: string } | undefined): number {
  const nrcvb = num(o?.nrcvb_buy_amt);
  return nrcvb > 0 ? nrcvb : num(o?.ord_psbl_cash);
}

export class KisBroker implements Broker {
  // 파라미터 프로퍼티는 node 의 타입 제거 실행에서 안 되므로 필드로 둡니다.
  readonly account: () => KisAccount;

  /** 계좌를 생략하면 D1 계좌입니다. 테마 스윙은 `new KisBroker(getSwingConfig)` 로 만듭니다. */
  constructor(account: () => KisAccount = getConfig) {
    this.account = account;
  }

  async getBalance(): Promise<Balance> {
    const c = this.account();
    const res = await kisRequest<BalanceResponse>({
      account: c,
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

    // 예수금 총액(dnca_tot_amt)은 **주문가능금액이 아닙니다.**
    // 오늘 매수한 금액이 아직 안 빠져 있어서, 그 값으로 수량을 계산하면
    // 살 수 없는 수량을 주문하게 됩니다.
    // 2026-10-01 에 예수금 500,912원으로 보였지만 실제 주문가능액은 6,689원이었습니다.
    return { cash: await this.orderableCash(), holdings };
  }

  /**
   * 기간 내 체결 내역.
   *
   * 주문을 보낸 뒤에는 체결가를 알 수 없습니다. 시간외 종가는 종가로,
   * 시초가 매도는 09:00 단일가로 체결되는데 둘 다 주문 시점에는 미정입니다.
   * 손익을 보려면 나중에 따로 받아와야 합니다.
   */
  async getFills(fromDay: string, toDay: string): Promise<Fill[]> {
    const c = this.account();
    const res = await kisRequest<CcldResponse>({
      account: c,
      method: "GET",
      path: CCLD_PATH,
      trId: TR_CCLD[c.mode],
      query: {
        CANO: c.accountNo,
        ACNT_PRDT_CD: c.accountProduct,
        INQR_STRT_DT: toCompact(fromDay),
        INQR_END_DT: toCompact(toDay),
        SLL_BUY_DVSN_CD: "00", // 전체
        INQR_DVSN: "00",
        PDNO: "",
        CCLD_DVSN: "01", // 체결된 것만
        ORD_GNO_BRNO: "",
        ODNO: "",
        INQR_DVSN_3: "00",
        INQR_DVSN_1: "",
        CTX_AREA_FK100: "",
        CTX_AREA_NK100: "",
      },
    });

    const out: Fill[] = [];
    for (const r of res.body.output1 ?? []) {
      const qty = num(r.tot_ccld_qty);
      if (!r.pdno || !r.ord_dt || qty <= 0) continue;
      const d = r.ord_dt;
      out.push({
        day: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
        symbol: r.pdno,
        name: r.prdt_name ?? "",
        side: r.sll_buy_dvsn_cd === "01" ? "sell" : "buy",
        qty,
        price: num(r.avg_prvs),
        amount: num(r.tot_ccld_amt),
        orderNo: r.odno ?? "",
      });
    }
    return out;
  }

  /**
   * 실제로 주문에 쓸 수 있는 현금.
   *
   * `inquire-balance` 응답에는 이 값이 없어서 별도 조회가 필요합니다.
   * 미수(외상)를 쓰지 않으므로 `nrcvb_buy_amt`(미수없는매수금액)를 씁니다. 값을 고르는 규칙은 `orderableFrom`.
   */
  async orderableCash(): Promise<number> {
    const c = this.account();
    const res = await kisRequest<PsblOrderResponse>({
      account: c,
      method: "GET",
      path: PSBL_ORDER_PATH,
      trId: TR_PSBL[c.mode],
      query: {
        CANO: c.accountNo,
        ACNT_PRDT_CD: c.accountProduct,
        // 종목·가격은 형식상 필요합니다. 현금 기준 값은 여기에 영향받지 않습니다.
        PDNO: "005930",
        ORD_UNPR: "0",
        ORD_DVSN: ORD_DVSN.시장가,
        CMA_EVLU_AMT_ICLD_YN: "N",
        OVRS_ICLD_YN: "N",
      },
    });
    return orderableFrom(res.body.output);
  }

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    const c = this.account();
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
      account: c,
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
        ...(req.condPrice !== undefined ? { CNDT_PRIC: String(req.condPrice) } : {}),
      },
    });

    const orderNo = res.body.output?.ODNO;
    if (!orderNo) {
      throw new Error(`주문번호가 응답에 없습니다: ${res.body.msg1 ?? "(메시지 없음)"}`);
    }
    return { orderNo, orgNo: res.body.output?.KRX_FWDG_ORD_ORGNO };
  }

  /** 미체결 잔량 전부 취소. 주문구분은 원주문과 같은 값을 넣어야 합니다. */
  async cancelOrder(o: { orderNo: string; orgNo: string; ordDvsn: string }): Promise<void> {
    const c = this.account();
    await kisRequest<OrderResponse>({
      account: c,
      method: "POST",
      path: CANCEL_PATH,
      trId: TR_CANCEL[c.mode],
      body: {
        CANO: c.accountNo,
        ACNT_PRDT_CD: c.accountProduct,
        KRX_FWDG_ORD_ORGNO: o.orgNo,
        ORGN_ODNO: o.orderNo,
        ORD_DVSN: o.ordDvsn,
        RVSE_CNCL_DVSN_CD: "02", // 취소
        ORD_QTY: "0",
        ORD_UNPR: "0",
        QTY_ALL_ORD_YN: "Y", // 잔량 전부
        EXCG_ID_DVSN_CD: "KRX",
      },
    });
  }

  /** 아직 체결되지 않은 주문(정정·취소 가능 주문). 스톱 주문이 살아 있는지 여기서 봅니다. */
  async openOrders(): Promise<OpenOrder[]> {
    const c = this.account();
    const res = await kisRequest<OpenOrdersResponse>({
      account: c,
      method: "GET",
      path: OPEN_ORDERS_PATH,
      trId: TR_OPEN_ORDERS,
      query: {
        CANO: c.accountNo,
        ACNT_PRDT_CD: c.accountProduct,
        INQR_DVSN_1: "0", // 주문순
        INQR_DVSN_2: "0", // 전체
        CTX_AREA_FK100: "",
        CTX_AREA_NK100: "",
      },
    });
    return (res.body.output ?? [])
      .filter((r) => r.odno && r.pdno)
      .map((r) => ({
        orderNo: r.odno!,
        orgNo: r.ord_gno_brno ?? "",
        symbol: r.pdno!,
        side: r.sll_buy_dvsn_cd === "01" ? "sell" : "buy",
        remaining: num(r.psbl_qty),
        stopCondPrice: num(r.stpm_cndt_pric),
      }));
  }
}
