// KIS 실시간 데이터를 ScreenInput 으로 바꿉니다.
//
// ⚠️ 미검증입니다. 작성 시점(2026-09-24)이 추석 휴장일이라 실시간 응답을
//    확인하지 못했습니다. 거래일에 반드시 실제 응답으로 검증하고, 결과를
//    docs/troubleshooting/ 에 남기세요.
//
// 두 단계로 나눠 부릅니다.
//   1. 거래량순위(volume-rank) 1회 — 순위·현재가·상승률·거래량·거래대금
//   2. 살아남은 종목만 현재가 조회 — 고가
//
// volume-rank 응답에 고가가 없어서 2단계가 필요합니다. 1차에서 200개를
// 20~50개로 줄인 뒤 부르므로 호출 수가 크게 줄어듭니다.
import { kisRequest } from "@/lib/kis/client";
import type { Market } from "@/modules/backtest/cost";
import type { ScreenInput } from "@/modules/screener/types";

const RANK_PATH = "/uapi/domestic-stock/v1/quotations/volume-rank";
const RANK_TR = "FHPST01710000";
const PRICE_PATH = "/uapi/domestic-stock/v1/quotations/inquire-price";
const PRICE_TR = "FHKST01010100";

/**
 * 대상 제외 구분 코드. 10자리이며 각 자리가 1이면 제외입니다.
 * 차례대로 투자위험 / 투자경고 / 투자주의 / 관리종목 / 정리매매 /
 *         불성실공시 / 우선주 / 거래정지 / ETF / ETN
 *
 * D1 하드 제외 대부분이 이 파라미터 하나로 처리됩니다.
 */
export const EXCLUDE_ALL = "1111111111";

type RankRow = {
  mksc_shrn_iscd?: string; // 종목코드
  hts_kor_isnm?: string; // 종목명
  data_rank?: string; // 순위
  stck_prpr?: string; // 현재가
  prdy_ctrt?: string; // 전일 대비율(%)
  acml_vol?: string; // 거래량
  prdy_vol?: string; // 전일 거래량
  acml_tr_pbmn?: string; // 거래대금
  lstn_stcn?: string; // 상장주식수
};

type RankResponse = { rt_cd: string; msg1?: string; output?: RankRow[] };

type PriceOutput = {
  stck_oprc?: string; // 시가
  stck_hgpr?: string; // 고가
  stck_lwpr?: string; // 저가
  stck_prpr?: string; // 현재가
  stck_sdpr?: string; // 기준가(전일 종가)
  hts_avls?: string; // 시가총액(억)
};
type PriceResponse = { rt_cd: string; msg1?: string; output?: PriceOutput };

const num = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export type RankedStock = {
  code: string;
  name: string;
  rank: number;
  close: number;
  changeRate: number;
  volume: number;
  prevVolume: number;
  tradeValue: number;
  listedShares: number;
};

/**
 * 거래대금 순위 상위 종목을 받습니다.
 *
 * 가격 범위는 걸지 않습니다. D1 에서 주가 상한 조건을 뺐습니다
 * (자금 규모 제약이었고 자리 수를 2개로 줄여 필요가 없어졌습니다).
 */
export async function fetchTradeValueRank(): Promise<RankedStock[]> {
  const res = await kisRequest<RankResponse>({
    method: "GET",
    path: RANK_PATH,
    trId: RANK_TR,
    query: {
      FID_COND_MRKT_DIV_CODE: "UN", // KOSPI+KOSDAQ 통합
      FID_COND_SCR_DIV_CODE: "20171",
      FID_INPUT_ISCD: "0000", // 전체
      FID_DIV_CLS_CODE: "1", // 보통주만
      FID_BLNG_CLS_CODE: "3", // 거래금액순
      FID_TRGT_CLS_CODE: "111111111",
      FID_TRGT_EXLS_CLS_CODE: EXCLUDE_ALL,
      FID_INPUT_PRICE_1: "",
      FID_INPUT_PRICE_2: "",
      FID_VOL_CNT: "",
      FID_INPUT_DATE_1: "",
    },
  });

  return (res.body.output ?? [])
    .filter((r) => r.mksc_shrn_iscd)
    .map((r) => ({
      code: r.mksc_shrn_iscd!,
      name: r.hts_kor_isnm ?? "",
      rank: num(r.data_rank),
      close: num(r.stck_prpr),
      changeRate: num(r.prdy_ctrt) / 100,
      volume: num(r.acml_vol),
      prevVolume: num(r.prdy_vol),
      tradeValue: num(r.acml_tr_pbmn),
      listedShares: num(r.lstn_stcn),
    }));
}

export type DayQuote = {
  open: number;
  high: number;
  low: number;
  close: number;
  prevClose: number;
  /** 억원. 0 이면 못 받은 것으로 보고 null 로 둡니다. */
  marketCap: number | null;
};

/**
 * 한 종목의 당일 시·고·저·종가와 시가총액.
 *
 * volume-rank 응답에 시가·고가·저가가 없어서 따로 부릅니다.
 * 이 셋이 없으면 "양봉 약함" · "종가 상단 아님" · "변동폭" 세 규칙이
 * 전부 건너뛰어 2차 선별이 사실상 사라집니다. 생략하면 안 됩니다.
 */
export async function fetchDayQuote(code: string): Promise<DayQuote> {
  const res = await kisRequest<PriceResponse>({
    method: "GET",
    path: PRICE_PATH,
    trId: PRICE_TR,
    query: { FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: code },
  });
  const o = res.body.output ?? {};
  const cap = num(o.hts_avls);
  return {
    open: num(o.stck_oprc),
    high: num(o.stck_hgpr),
    low: num(o.stck_lwpr),
    close: num(o.stck_prpr),
    prevClose: num(o.stck_sdpr),
    marketCap: cap > 0 ? cap : null,
  };
}

/**
 * 순위 응답을 ScreenInput 으로 바꿉니다.
 * 고가·시총은 별도 조회한 값을 받아 채웁니다. 없으면 null 로 두어
 * 해당 규칙이 건너뛰게 합니다.
 */
export function toScreenInput(
  s: RankedStock,
  market: Market,
  extra: {
    open?: number;
    high?: number;
    low?: number;
    prevClose?: number;
    marketCap?: number | null;
    /** 그날 이 종목의 공시 제목 */
    disclosureTitles?: readonly string[];
    /** 이 종목의 과거 유사 상황 성과 */
    pastOutcomes?: readonly number[];
    hasVi?: boolean | null;
  } = {},
  excludedByMaster = false,
): ScreenInput {
  // 상승률로 전일 종가를 역산합니다. 별도 조회값이 있으면 그쪽이 정확합니다.
  const prevClose =
    extra.prevClose && extra.prevClose > 0
      ? extra.prevClose
      : s.changeRate > -1
        ? Math.round(s.close / (1 + s.changeRate))
        : 0;

  // 시가·고가·저가는 volume-rank 응답에 없습니다. 2단계 조회로 채워야
  // "양봉 약함", "종가 상단 아님", "변동폭" 규칙이 작동합니다.
  // 없으면 종가와 같게 둬 규칙이 건너뛰거나 통과하게 합니다.
  const high = extra.high && extra.high > 0 ? extra.high : s.close;
  const low = extra.low && extra.low > 0 ? extra.low : s.close;

  return {
    code: s.code,
    name: s.name,
    market,
    open: extra.open && extra.open > 0 ? extra.open : s.close,
    high,
    low,
    close: s.close,
    prevClose,
    tradeValue: s.tradeValue,
    tradeValueRank: s.rank,
    volume: s.volume,
    prevVolume: s.prevVolume,
    marketCap: extra.marketCap ?? null,
    excludedByMaster,
    pastOutcomes: extra.pastOutcomes,
    disclosureTitles: extra.disclosureTitles,
    hasVi: extra.hasVi ?? null,
  };
}
