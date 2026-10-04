// 사유 분석 결과 저장. 공개 웹(7단계)이 읽을 자료이기도 합니다.
import { asJson, db } from "@/lib/db";
import type { Rationale } from "@/modules/briefing/analyze";
import type { NewsItem } from "@/modules/briefing/naver";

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

/**
 * 사유 분석에 넣은 뉴스를 남깁니다. 같은 기사는 한 번만 들어갑니다.
 * 네이버는 최신 30건만 주므로 지금 남기지 않으면 나중에 다시 받을 수 없습니다.
 */
export async function saveNews(krxDay: string, symbol: string, items: readonly NewsItem[]): Promise<number> {
  const rows = items
    .filter((n) => n.link)
    .map((n) => ({ krx_day: krxDay, symbol, title: n.title, description: n.description, link: n.link }));
  if (rows.length === 0) return 0;
  const sql = db();
  await sql`insert into news_items ${sql(rows)} on conflict (krx_day, symbol, link) do nothing`;
  return rows.length;
}
