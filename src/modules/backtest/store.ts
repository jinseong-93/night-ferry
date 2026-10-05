// 백테스트용 저장소. 종목 마스터와 일봉을 다룹니다.
import type postgres from "postgres";
import { db } from "@/lib/db";
import type { Market } from "@/modules/backtest/cost";
import type { Bar } from "@/modules/backtest/engine";
import type { StockRow } from "@/modules/backtest/stockMaster";
import type { StockMeta } from "@/modules/screener/backtestAdapter";

/** 종목 마스터를 저장합니다. 매번 전체를 덮어씁니다. */
export async function saveStocks(rows: readonly StockRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();
  // 한 번에 다 넣으면 파라미터 한도에 걸리므로 나눠 넣습니다.
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((s) => ({
      code: s.code,
      name: s.name,
      market: s.market,
      group_code: s.groupCode,
      sector_l: s.sectorL,
      sector_m: s.sectorM,
      sector_s: s.sectorS,
      is_spac: s.isSpac,
      is_preferred: s.isPreferred,
      is_etp: s.isEtp,
      is_managed: s.isManaged,
      is_suspended: s.isSuspended,
      is_liquidating: s.isLiquidating,
      warn_level: s.warnLevel,
      is_warn_pending: s.isWarnPending,
      is_unfaithful: s.isUnfaithful,
      is_overheated: s.isOverheated,
      listed_shares: s.listedShares,
      market_cap: s.marketCap,
      par_value: s.parValue,
      listed_date: s.listedDate,
    }));
    await sql`
      insert into stocks ${sql(chunk)}
      on conflict (code) do update set
        name = excluded.name, market = excluded.market, group_code = excluded.group_code,
        sector_l = excluded.sector_l, sector_m = excluded.sector_m, sector_s = excluded.sector_s,
        is_spac = excluded.is_spac, is_preferred = excluded.is_preferred, is_etp = excluded.is_etp,
        is_managed = excluded.is_managed, is_suspended = excluded.is_suspended,
        is_liquidating = excluded.is_liquidating, warn_level = excluded.warn_level,
        is_warn_pending = excluded.is_warn_pending, is_unfaithful = excluded.is_unfaithful,
        is_overheated = excluded.is_overheated, listed_shares = excluded.listed_shares,
        market_cap = excluded.market_cap, par_value = excluded.par_value,
        listed_date = excluded.listed_date, updated_at = now()
    `;
  }
  return rows.length;
}

export type UniverseStock = { code: string; market: Market };

/**
 * 일봉을 수집할 종목 목록.
 * 여기서는 증권그룹구분코드만 봅니다. 관리종목·경고 같은 상태 플래그는
 * "지금" 값이라 과거 시점에 그대로 적용할 수 없습니다. 수집은 넓게 하고,
 * 백테스트에서 걸러내는 편이 정확합니다.
 */
export async function loadUniverse(): Promise<UniverseStock[]> {
  const sql = db();
  const rows = await sql<{ code: string; market: Market }[]>`
    select code, market from stocks
    where group_code = 'ST' and not is_preferred and not is_spac
    order by code
  `;
  return rows;
}

/**
 * 백테스트용 일봉을 날짜별로 묶어 읽습니다.
 *
 * 월 단위로 끊어 읽습니다. 121만 행을 한 번에 요청하면 Supabase 의
 * statement timeout 에 걸립니다. 한 번에 다 받으려다 세 번 실패했습니다
 * (메모리 부족 2회, 타임아웃 1회).
 */
export async function loadBars(
  fromDay: string,
  toDay: string,
  opts: { excludeByMaster?: boolean } = {},
): Promise<{ days: string[]; barsByDay: Map<string, Bar[]> }> {
  const sql = db();
  const barsByDay = new Map<string, Bar[]>();

  // 실제 데이터 범위를 먼저 확인해 불필요한 구간을 돌지 않습니다.
  const [range] = await sql<{ a: string | null; b: string | null }[]>`
    select to_char(min(trade_day),'YYYY-MM-DD') a, to_char(max(trade_day),'YYYY-MM-DD') b
    from daily_prices where trade_day between ${fromDay} and ${toDay}
  `;
  if (!range?.a || !range?.b) return { days: [], barsByDay };

  const last: string = range.b;
  for (let cursor: string = range.a; cursor <= last; ) {
    // 한 달씩. 상한은 **배타적**입니다.
    // 포함으로 두면 경계 날짜가 두 청크에 모두 들어가 그날 일봉이 두 번 쌓입니다.
    // 마지막 청크는 toDay 를 넘을 수 있어 따로 막습니다. 빠뜨렸을 때 2024-09-23 까지로 준
    // 검증 구간에 2024-09-30 까지 섞여 들어갔습니다(2026-10-05).
    const d = new Date(`${cursor}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + 1);
    const next = d.toISOString().slice(0, 10);

    const rows = opts.excludeByMaster
      ? await sql<BarRow[]>`
          select p.code, s.market, to_char(p.trade_day,'YYYY-MM-DD') as trade_day,
                 p.open, p.high, p.low, p.close, p.volume, p.trade_value
          from daily_prices p join stocks s on s.code = p.code
          where p.trade_day >= ${cursor} and p.trade_day < ${next} and p.trade_day <= ${toDay}
            and s.group_code = 'ST' and not s.is_preferred and not s.is_spac
            and not s.is_managed and not s.is_suspended and not s.is_liquidating
            and s.warn_level is null`
      : await sql<BarRow[]>`
          select p.code, s.market, to_char(p.trade_day,'YYYY-MM-DD') as trade_day,
                 p.open, p.high, p.low, p.close, p.volume, p.trade_value
          from daily_prices p join stocks s on s.code = p.code
          where p.trade_day >= ${cursor} and p.trade_day < ${next} and p.trade_day <= ${toDay}
            and s.group_code = 'ST' and not s.is_preferred and not s.is_spac`;

    for (const r of rows) {
      const bar: Bar = {
        code: r.code, market: r.market, tradeDay: r.trade_day,
        open: Number(r.open), high: Number(r.high), low: Number(r.low),
        close: Number(r.close), volume: Number(r.volume), tradeValue: Number(r.trade_value),
      };
      const list = barsByDay.get(r.trade_day);
      if (list) list.push(bar);
      else barsByDay.set(r.trade_day, [bar]);
    }

    if (next > last) break;
    cursor = next;
  }

  return { days: [...barsByDay.keys()].sort(), barsByDay };
}

type BarRow = {
  code: string;
  market: Market;
  trade_day: string;
  open: string | number;
  high: string | number;
  low: string | number;
  close: string | number;
  volume: string | number;
  trade_value: string | number;
};

/**
 * D1 하드 제외 조건의 **유일한 정의**입니다.
 *
 * 백테스트와 실시간이 같은 식을 써야 합니다. 두 벌로 두면 한쪽만 고쳐져
 * 백테스트가 전략을 검증하지 못합니다. 실제로 실시간 쪽에 존재하지도 않는
 * 컬럼(is_alert·is_warning·is_liquidation)을 쓴 쿼리가 들어간 적이 있습니다.
 */
export function masterExcluded(sql: postgres.Sql) {
  return sql`(group_code <> 'ST' or is_preferred or is_spac or is_managed
              or is_suspended or is_liquidating or warn_level is not null
              or is_unfaithful)`;
}

/** 스크리닝에 필요한 종목 메타. 시총과 마스터 제외 여부입니다. */
export async function loadStockMeta(): Promise<Map<string, StockMeta>> {
  const sql = db();
  const rows = await sql<{
    code: string;
    market_cap: string | number | null;
    excluded: boolean;
  }[]>`
    select code, market_cap, ${masterExcluded(sql)} as excluded
    from stocks
  `;
  return new Map(
    rows.map((r) => [
      r.code,
      {
        marketCap: r.market_cap === null ? null : Number(r.market_cap),
        excludedByMaster: r.excluded,
      },
    ]),
  );
}

export type Sectors = { l: string | null; m: string | null; s: string | null };

/** 종목별 지수업종 대·중·소분류. 업종 동반 상승 연구에 씁니다. 지금 마스터 값입니다. */
export async function loadSectors(): Promise<Map<string, Sectors>> {
  const sql = db();
  const rows = await sql<{ code: string; l: string | null; m: string | null; s: string | null }[]>`
    select code, sector_l as l, sector_m as m, sector_s as s from stocks
  `;
  return new Map(rows.map((r) => [r.code, { l: r.l, m: r.m, s: r.s }]));
}
