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
 * 하룻밤 순수익. 총수익이 아닙니다.
 *
 * D1 의 "과거 평균 +0.5% 이상" 기준값이 백테스트에서 순수익으로 보정된
 * 값이라, 총수익과 비교하면 왕복 비용(약 0.23%p)만큼 규칙이 느슨해집니다.
 *
 * qty 는 1 로 둡니다. 백테스트가 그렇게 계산했고, 수수료가 원 단위 절사라
 * 수량에 따라 값이 미세하게 달라집니다. 기준값을 보정한 조건과 맞춰야 합니다.
 */
export function outcomeNetReturn(
  close: number,
  nextOpen: number | null,
  market: Market,
): number | null {
  if (nextOpen === null || nextOpen <= 0 || close <= 0) return null;
  return settle({ buyPrice: close, sellPrice: nextOpen, qty: 1, market }, DEFAULT_COST).netReturn;
}

/** 순수익을 계산해 upsert 합니다. */
export async function saveOutcomes(rows: readonly OutcomeRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();

  const values = rows.map((r) => {
    const net = outcomeNetReturn(r.close, r.nextOpen, r.market);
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

/**
 * 오늘 기본 조건을 통과한 종목을 이력에 올려둡니다. 시가는 아직 모르므로 null 입니다.
 * 다음 거래일에 fillOpens 가 채웁니다.
 */
export async function recordScreenDay(
  krxDay: string,
  passers: readonly { symbol: string; market: Market; close: number }[],
): Promise<number> {
  return saveOutcomes(
    passers.map((p) => ({ krxDay, symbol: p.symbol, market: p.market, close: p.close, nextOpen: null })),
  );
}

/** 시가를 기다리는 행. 보통 직전 거래일치입니다. */
export async function pendingOutcomes(
  krxDay: string,
): Promise<{ symbol: string; close: number }[]> {
  const sql = db();
  const rows = await sql<{ symbol: string; close_price: string }[]>`
    select symbol, close_price from next_day_outcome
    where krx_day = ${krxDay} and open_price is null
  `;
  return rows.map((r) => ({ symbol: r.symbol, close: Number(r.close_price) }));
}

/**
 * 직전 거래일 행의 시가를 오늘 값으로 채웁니다.
 *
 * 시가를 모르는 종목은 그냥 둡니다. 0 이나 종가로 메우면 "변동 없음"이라는
 * 가짜 이력이 쌓여 규칙 판정이 조용히 틀어집니다.
 */
export async function fillOpens(
  krxDay: string,
  marketOf: (symbol: string) => Market,
  fetchOpen: (symbol: string) => Promise<number>,
  limit = 80,
): Promise<{ pending: number; filled: number }> {
  const pending = await pendingOutcomes(krxDay);
  const rows: OutcomeRow[] = [];

  for (const p of pending.slice(0, limit)) {
    let open: number;
    try {
      open = await fetchOpen(p.symbol);
    } catch {
      continue;
    }
    if (!(open > 0)) continue;
    rows.push({ krxDay, symbol: p.symbol, market: marketOf(p.symbol), close: p.close, nextOpen: open });
  }

  await saveOutcomes(rows);
  return { pending: pending.length, filled: rows.length };
}
