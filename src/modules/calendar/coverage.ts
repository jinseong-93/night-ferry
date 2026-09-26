// 경제 이벤트를 어디까지 채웠는가.
//
// market_events 가 비어 있는 것과 "그날 이벤트가 없다"는 다릅니다.
// 이 값을 따로 들고 있지 않으면 시드가 끝나는 순간 D4 가 조용히 무력화됩니다.
// 배치가 일정을 채울 때마다 함께 갱신합니다.
import { asJson, db } from "@/lib/db";

const KEY = "event_coverage";

type Stored = { until: string; note?: string; updatedAt?: string };

/** 채워둔 마지막 날. 없으면 null 이고, 호출부는 그걸 "모름"으로 다뤄야 합니다. */
export async function loadEventCoverage(): Promise<string | null> {
  const sql = db();
  const rows = await sql<{ value: unknown }[]>`
    select value from strategy_params where key = ${KEY}
  `;
  return asJson<Stored>(rows[0]?.value)?.until ?? null;
}

export async function saveEventCoverage(until: string, note?: string): Promise<void> {
  const sql = db();
  const value: Stored = { until, note, updatedAt: new Date().toISOString() };
  await sql`
    insert into strategy_params (key, value, note)
    values (${KEY}, ${sql.json(value)}, ${note ?? null})
    on conflict (key) do update
      set value = excluded.value, note = excluded.note, updated_at = now()
  `;
}
