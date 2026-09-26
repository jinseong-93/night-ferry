// 과거 이력(next_day_outcome) 기록.
//
// D1 의 "과거 이력" 조건이 읽는 표입니다. 조사 노트 기준 단일 기여도 1위입니다.
//
// 무엇을 쌓는가가 핵심입니다. **기본 조건(passesBase)을 통과한 날만** 쌓습니다.
// 매일 모든 종목을 쌓으면 "이 종목이 비슷한 상황이었을 때 어땠나"가
// "그냥 이 종목 평균"으로 바뀌어 다른 지표가 됩니다.
// 백테스트 engine.ts 의 screenerSelector 가 하던 것과 같은 정의입니다.
import { db } from "@/lib/db";
import { DEFAULT_COST, settle, type Market } from "@/modules/backtest/cost";

export type OutcomeRow = {
  krxDay: string;
  symbol: string;
  market: Market;
  /** 그날 종가 = 매수가 */
  close: number;
  /** 다음 거래일 시가 = 매도가. 아직 모르면 null */
  nextOpen: number | null;
};

/**
 * 순수익을 계산해 upsert 합니다.
 *
 * qty 는 1 로 둡니다. 백테스트가 그렇게 계산했고, 수수료가 원 단위 절사라
 * 수량에 따라 값이 미세하게 달라집니다. 기준값을 보정한 조건과 맞춰야 합니다.
 */
export async function saveOutcomes(rows: readonly OutcomeRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();

  const values = rows.map((r) => {
    const net =
      r.nextOpen !== null && r.nextOpen > 0 && r.close > 0
        ? settle({ buyPrice: r.close, sellPrice: r.nextOpen, qty: 1, market: r.market }, DEFAULT_COST)
            .netReturn
        : null;
    return {
      krx_day: r.krxDay,
      symbol: r.symbol,
      close_price: r.close,
      open_price: r.nextOpen,
      net_return: net,
      traded: false,
    };
  });

  // 500행씩 끊습니다. 파라미터 수 제한과 메모리 양쪽을 고려한 값입니다.
  let n = 0;
  for (let i = 0; i < values.length; i += 500) {
    const chunk = values.slice(i, i + 500);
    await sql`
      insert into next_day_outcome ${sql(chunk, "krx_day", "symbol", "close_price", "open_price", "net_return", "traded")}
      on conflict (krx_day, symbol) do update
        set close_price = excluded.close_price,
            open_price  = excluded.open_price,
            net_return  = excluded.net_return
    `;
    n += chunk.length;
  }
  return n;
}

/**
 * 종목별 과거 순수익 목록. 오래된 것부터입니다.
 *
 * beforeDay 를 주면 그 날보다 앞선 것만 읽습니다. 미래를 보지 않기 위한 것이고,
 * 실시간 경로에서는 당일 기록이 아직 없으므로 생략해도 같습니다.
 */
export async function loadPastOutcomes(
  codes: readonly string[],
  beforeDay?: string,
): Promise<Map<string, number[]>> {
  if (codes.length === 0) return new Map();
  const sql = db();
  const rows = await sql<{ symbol: string; net_return: string }[]>`
    select symbol, net_return from next_day_outcome
    where symbol in ${sql([...codes])}
      and net_return is not null
      ${beforeDay ? sql`and krx_day < ${beforeDay}` : sql``}
    order by krx_day
  `;
  const map = new Map<string, number[]>();
  for (const r of rows) {
    const v = Number(r.net_return);
    if (!Number.isFinite(v)) continue;
    const list = map.get(r.symbol);
    if (list) list.push(v);
    else map.set(r.symbol, [v]);
  }
  return map;
}
