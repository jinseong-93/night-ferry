// KIS 실시간 데이터를 ScreenInput 으로 바꿉니다.
//
// ⚠️ 미검증입니다. 작성 시점(2026-09-24)이 추석 휴장일이라 실시간 응답을
//    확인하지 못했습니다. 거래일에 반드시 실제 응답으로 검증하고, 결과를
//    docs/troubleshooting/ 에 남기세요.
//
// 두 단계로 나눠 부릅니다.
//   1. 거래량순위(volume-rank) 12회 — 가격대별로 나눠 부릅니다(PRICE_BANDS)
//   2. 1차를 통과한 종목만 현재가 조회 — 시가·고가·저가
//
// 1단계를 여러 번 부르는 이유는 이 API 가 **한 번에 30건만** 주기 때문입니다.
// 2단계가 따로 필요한 이유는 순위 응답에 시가·고가·저가가 없기 때문입니다.
import { kisRequest } from "@/lib/kis/client";
import type { Market } from "@/modules/backtest/cost";
import type { ScreenInput } from "@/modules/screener/types";

const RANK_PATH = "/uapi/domestic-stock/v1/quotations/volume-rank";
const RANK_TR = "FHPST01710000";
const PRICE_PATH = "/uapi/domestic-stock/v1/quotations/inquire-price";
const PRICE_TR = "FHKST01010100";

/**
 * 대상 제외 구분 코드. 10자리이며 각 자리가 1이면 제외입니다.
 * 차례대로 투자위험·경고·주의 / 관리종목 / 정리매매 / 불성실공시 / 우선주 /
 *         거래정지 / ETF / ETN / **신용주문불가** / 스팩
 *
 * 9번째(신용주문불가)만 0 입니다. 나머지는 D1 하드 제외 목록과 일치합니다.
 *
 * 처음에 10자리를 전부 1 로 뒀다가 **거래대금 100억 이상 종목이 175개밖에
 * 안 잡히는 것**을 보고 잡았습니다. 같은 시기 과거 데이터는 250개 전후였습니다.
 * 9번째를 끄니 252개로 맞았습니다 — 77개를 신용주문불가가 날리고 있었습니다.
 *
 * 신용주문불가는 "빚내서 살 수 없는 종목"이라는 뜻이고 종목의 질과 무관합니다.
 * 우리는 현금으로 삽니다. 백테스트 유니버스도 이걸 거르지 않았으므로,
 * 켜 두면 **실시간만 백테스트보다 빡빡해집니다.**
 */
export const EXCLUDE_TARGETS = "1111111101";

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
 * 종가가 API 에 반영될 때까지 기다립니다.
 *
 * 종가는 15:30 종가 단일가로 확정되는데 KIS API 가 즉시 주지 않습니다.
 * 2026-09-30 에 15:32 조회값이 47,650, 실제 종가는 48,200 이었습니다(1.15% 차이).
 * 그 값으로 상승률·종가위치를 판정하면 후보 선정이 틀어집니다.
 *
 * "몇 분 뒤에 반영된다"를 알아내 시각을 옮기는 대신, **값이 멈출 때까지 기다립니다.**
 * 반영 시각이 날마다 달라도, 제도가 또 바뀌어도 알아서 맞습니다.
 *
 * 거래가 활발한 종목 몇 개를 짧은 간격으로 두 번 읽어 같으면 확정으로 봅니다.
 * 한 종목만 보면 그 종목이 우연히 안 움직였을 때 속습니다.
 */
const SETTLE_WATCH = ["005930", "000660", "035420"]; // 삼성전자 · SK하이닉스 · NAVER

export type SettleResult = {
  settled: boolean;
  /** 기다린 시간(초) */
  waitedSec: number;
  /** 확인한 종목의 마지막 값. 로그용입니다. */
  prices: Record<string, number>;
};

export async function waitForSettledClose(opts: {
  /** 최대 대기(초). 라우트 제한 안에서 잡으세요 */
  maxWaitSec: number;
  /** 확인 간격(초) */
  intervalSec?: number;
} ): Promise<SettleResult> {
  const interval = (opts.intervalSec ?? 20) * 1000;
  const started = Date.now();
  let prev: Record<string, number> | null = null;

  for (;;) {
    const now: Record<string, number> = {};
    for (const code of SETTLE_WATCH) {
      try {
        now[code] = (await fetchDayQuote(code)).close;
      } catch {
        // 한 종목 실패는 무시합니다. 나머지로 판단합니다.
      }
    }

    const waitedSec = Math.round((Date.now() - started) / 1000);
    if (Object.keys(now).length === 0) {
      // 전부 실패했습니다. 기다려도 나아질 것이 없습니다.
      return { settled: false, waitedSec, prices: {} };
    }

    const same = prev !== null && SETTLE_WATCH.every((c) => prev![c] === now[c]);
    if (same) return { settled: true, waitedSec, prices: now };

    if (waitedSec + (opts.intervalSec ?? 20) > opts.maxWaitSec) {
      // 시간이 다 됐습니다. 확정을 못 봤다고 알리고 그대로 진행합니다.
      // 멈추면 그날 매매가 없어지는데, 값이 조금 이르더라도 판정하는 편이 낫습니다.
      return { settled: false, waitedSec, prices: now };
    }

    prev = now;
    await new Promise((r) => setTimeout(r, interval));
  }
}

/**
 * 가격대 구간. 순위 조회를 이 구간별로 나눠 부릅니다.
 *
 * **거래량순위 API 는 한 번에 30건만 줍니다.** 200건을 준다고 잘못 알고 있었습니다.
 * 상위 30개만 보면 우리 후보의 84% 를 놓칩니다 — 2년치로 재 보니 후보의
 * 거래대금 순위 중앙값이 125위였습니다. 하루 1.4건이 0.22건이 됩니다.
 *
 * 가격 범위(FID_INPUT_PRICE_1/2)로 구간을 쪼개면 구간마다 상위 30개를 받습니다.
 * 구간 경계는 실측으로 정했습니다. **각 구간의 30번째 거래대금이 D1 하한(100억)
 * 아래로 내려가야** 그 구간을 전량 본 것입니다. 2026-09-28 기준 12구간에서
 * 포화 구간이 0 이고 거래대금 100억 이상을 전량 잡았습니다.
 *
 * 종목 수가 늘어 특정 구간이 다시 포화되면(30건이면서 하한이 100억 이상) 쪼개세요.
 */
const PRICE_BANDS: readonly (readonly [string, string])[] = [
  ["0", "5000"],
  ["5000", "10000"],
  ["10000", "20000"],
  ["20000", "30000"],
  ["30000", "50000"],
  ["50000", "80000"],
  ["80000", "120000"],
  ["120000", "150000"],
  ["150000", "200000"],
  ["200000", "280000"],
  ["280000", "400000"],
  ["400000", "0"], // 0 은 상한 없음
];

/**
 * 거래대금 순위 종목을 받습니다. 가격대별로 나눠 12회 부릅니다.
 *
 * D1 의 거래대금 하한(100억) 이상을 전량 보는 것이 목표입니다.
 * 한 번만 부르면 상위 30개뿐이라 후보의 84% 를 놓칩니다.
 */
export async function fetchTradeValueRank(): Promise<RankedStock[]> {
  const byCode = new Map<string, RankedStock>();

  for (const [lo, hi] of PRICE_BANDS) {
    const res = await kisRequest<RankResponse>({
      method: "GET",
      path: RANK_PATH,
      trId: RANK_TR,
      query: {
        // "J"=KRX "NX"=NXT "UN"=통합 "W"=ELW.
        //
        // "UN"(통합)을 먼저 썼는데 서버가 거부했습니다.
        //   [OPSQ2001] Error invalid fid_cond_mrkt_div_code
        // 공식 SDK 문서에는 유효값으로 적혀 있지만 실제 응답은 다릅니다.
        // 예제 코드 자체도 "J" 를 씁니다.
        //
        // ⚠️ "J" 는 KRX 만입니다. 넥스트레이드(NXT) 체결분이 빠져
        //    양쪽에서 거래되는 종목은 거래대금이 실제보다 작게 잡힙니다.
        //    나중에 "UN" 이 열리면 환경변수로 바꿀 수 있게 열어 둡니다.
        FID_COND_MRKT_DIV_CODE: process.env["KIS_MRKT_DIV_CODE"] ?? "J",
        FID_COND_SCR_DIV_CODE: "20171",
        FID_INPUT_ISCD: "0000", // 전체
        FID_DIV_CLS_CODE: "1", // 보통주만
        FID_BLNG_CLS_CODE: "3", // 거래금액순
        FID_TRGT_CLS_CODE: "111111111",
        FID_TRGT_EXLS_CLS_CODE: EXCLUDE_TARGETS,
        FID_INPUT_PRICE_1: lo,
        FID_INPUT_PRICE_2: hi,
        FID_VOL_CNT: "",
        FID_INPUT_DATE_1: "",
      },
    });

    for (const r of res.body.output ?? []) {
      if (!r.mksc_shrn_iscd) continue;
      // 구간 경계에서 같은 종목이 두 번 올 수 있습니다. 먼저 온 것을 남깁니다.
      if (byCode.has(r.mksc_shrn_iscd)) continue;
      byCode.set(r.mksc_shrn_iscd, {
        code: r.mksc_shrn_iscd,
        name: r.hts_kor_isnm ?? "",
        rank: 0, // 구간별 순위라 아래에서 전체 기준으로 다시 매깁니다
        close: num(r.stck_prpr),
        changeRate: num(r.prdy_ctrt) / 100,
        volume: num(r.acml_vol),
        prevVolume: num(r.prdy_vol),
        tradeValue: num(r.acml_tr_pbmn),
        listedShares: num(r.lstn_stcn),
      });
    }
  }

  return [...byCode.values()]
    .sort((a, b) => b.tradeValue - a.tradeValue)
    .map((s, i) => ({ ...s, rank: i + 1 }));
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
