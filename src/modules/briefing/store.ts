// 사유 분석 결과 저장. 공개 웹(7단계)이 읽을 자료이기도 합니다.
import { asJson, db } from "@/lib/db";
import type { Rationale } from "@/modules/briefing/analyze";

export type Selection = {
  symbol: string;
  name: string | null;
  rationale: Rationale | null;
  approved: boolean | null;
};

export async function saveSelections(
  krxDay: string,
  rows: readonly { symbol: string; name: string; rationale: Rationale | null }[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();
  for (const r of rows) {
    await sql`
      insert into selections (krx_day, symbol, name, rationale)
      values (${krxDay}, ${r.symbol}, ${r.name}, ${r.rationale ? sql.json(r.rationale) : null})
      on conflict (krx_day, symbol) do update
        set name = excluded.name, rationale = excluded.rationale
    `;
  }
  return rows.length;
}

export async function loadSelections(krxDay: string): Promise<Selection[]> {
  const sql = db();
  const rows = await sql<{ symbol: string; name: string | null; rationale: unknown; approved: boolean | null }[]>`
    select symbol, name, rationale, approved from selections
    where krx_day = ${krxDay} order by symbol
  `;
  return rows.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    rationale: asJson<Rationale>(r.rationale),
    approved: r.approved,
  }));
}
