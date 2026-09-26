// 1차 스크리닝 기준값.
//
// 실제 운영 값은 DB(strategy_params)에 둡니다. 저장소가 공개되고,
// 백테스트로 바뀔 수 있는 값이기 때문입니다.
//
// 아래는 docs/DECISIONS.md D1 의 **확정값**입니다(2026-09-25).
// 2년 데이터로 검증했고 out-of-sample 을 통과했습니다.
import { asJson, db } from "@/lib/db";

export type ScreenParams = {
  /** 거래대금 하한(원) */
  minTradeValue: number;
  /** 상승률 하한 (0.02 = +2%) */
  minChangeRate: number;
  /** 상승률 상한 (0.22 = +22%). 상한가는 매수 자체가 불가능해 자연히 제외됩니다. */
  maxChangeRate: number;
  /** 전일 대비 거래량 배수 하한 */
  minVolumeRatio: number;
  /** 시가총액 하한(억원) */
  minMarketCap: number;
  /** 시가 대비 종가 상한 (0.02 = +2% 이내). 장중 급등한 종목을 뺍니다. */
  maxBodyRate: number;
  /** 종가 위치 상한 (0.7 = 저가~고가 중 70% 아래). 고가권 마감을 뺍니다. */
  maxClosePosition: number;
  /** 당일 변동폭 상한 (0.10 = 전일 종가의 10%) */
  maxVolatility: number;
  /** 과거 유사 상황 최소 횟수 */
  minPastCount: number;
  /** 과거 평균 순수익 하한 (0.005 = +0.5%) */
  minPastAvg: number;
};

/** docs/DECISIONS.md D1 확정값 */
export const DEFAULT_PARAMS: ScreenParams = {
  minTradeValue: 10_000_000_000, // 100억
  minChangeRate: 0.02,
  maxChangeRate: 0.22,
  minVolumeRatio: 1.5,
  minMarketCap: 1_000, // 1000억
  maxBodyRate: 0.02,
  maxClosePosition: 0.7,
  maxVolatility: 0.10,
  minPastCount: 3,
  minPastAvg: 0.005,
};

const KEY = "screen_params";

/** DB 에 저장된 기준값을 읽습니다. 없으면 기본값을 씁니다. */
export async function loadParams(): Promise<ScreenParams> {
  const sql = db();
  const rows = await sql<{ value: unknown }[]>`
    select value from strategy_params where key = ${KEY}
  `;
  return { ...DEFAULT_PARAMS, ...asJson<Partial<ScreenParams>>(rows[0]?.value) };
}

export async function saveParams(p: Partial<ScreenParams>, note?: string): Promise<void> {
  const sql = db();
  const merged = { ...DEFAULT_PARAMS, ...p };
  await sql`
    insert into strategy_params (key, value, note)
    values (${KEY}, ${sql.json(merged)}, ${note ?? null})
    on conflict (key) do update
      set value = excluded.value, note = excluded.note, updated_at = now()
  `;
}
