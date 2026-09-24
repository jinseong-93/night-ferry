// 백테스트용 저장소. 종목 마스터와 일봉을 다룹니다.
import { db } from "@/lib/db";
import type { Market } from "@/modules/backtest/cost";
import type { StockRow } from "@/modules/backtest/stockMaster";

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
