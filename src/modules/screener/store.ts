// 스크리닝 결과 저장. 통과한 종목뿐 아니라 탈락한 종목과 사유도 전부 남깁니다.
//
// 브리프 6장의 원칙입니다. 규칙 개선의 근거이자 향후 ML 학습 데이터이고,
// 공개 웹의 "1차 N개 → 제외 후 M개 → 최종 K개" 표시에도 쓰입니다.
import { db } from "@/lib/db";
import type { ScreenResult } from "@/modules/screener/types";

export type CandidateStage = "screened" | "filtered" | "selected";

/**
 * 하루치 스크리닝 결과를 저장합니다.
 *
 * stage 는 깔때기의 어느 단계인지입니다.
 *   screened — 1차 수급 스크리닝을 통과
 *   filtered — 2차 정성 필터(briefing)까지 통과
 *   selected — 최종 선정
 */
export async function saveCandidates(
  krxDay: string,
  results: readonly ScreenResult[],
  nameByCode?: ReadonlyMap<string, string>,
): Promise<{ total: number; passed: number }> {
  if (results.length === 0) return { total: 0, passed: 0 };
  const sql = db();

  const rows = results.map((r) => ({
    krx_day: krxDay,
    symbol: r.code,
    name: nameByCode?.get(r.code) ?? null,
    metrics: JSON.stringify({
      ...r.metrics,
      // 어느 규칙이 데이터 부족으로 건너뛰었는지도 남깁니다.
      // 나중에 "그때는 수급 조건 없이 돌았다"를 알 수 있어야 합니다.
      skipped: r.skipped,
      // 탈락시킨 규칙 이름. 주간 리포트가 "이 규칙으로만 떨어진 종목의 다음 날 결과"를 셉니다.
      failed: r.failed,
    }),
    // 이 함수는 1차 스크리닝 결과만 압니다. 최종 선정은 selections 에 남습니다.
    // 통과 여부는 excluded_by 가 null 인지로 봅니다.
    stage: "screened",
    excluded_by: r.passed ? null : r.reasons.join(" / "),
  }));

  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await sql`
      insert into candidates ${sql(rows.slice(i, i + CHUNK))}
      on conflict (krx_day, symbol) do update set
        name = excluded.name, metrics = excluded.metrics,
        stage = excluded.stage, excluded_by = excluded.excluded_by
    `;
  }

  return { total: results.length, passed: results.filter((r) => r.passed).length };
}

export type FunnelDay = {
  krxDay: string;
  total: number;
  passed: number;
};

/** 날짜별 추림 과정. 공개 웹과 분석에 씁니다. */
export async function loadFunnel(fromDay: string, toDay: string): Promise<FunnelDay[]> {
  const sql = db();
  const rows = await sql<{ krx_day: string; total: number; passed: number }[]>`
    select to_char(krx_day,'YYYY-MM-DD') as krx_day,
           count(*)::int as total,
           count(*) filter (where excluded_by is null)::int as passed
    from candidates
    where krx_day between ${fromDay} and ${toDay}
    group by krx_day order by krx_day
  `;
  return rows.map((r) => ({ krxDay: r.krx_day, total: r.total, passed: r.passed }));
}

/** 탈락 사유별 집계. 어느 조건이 실제로 걸러내는지 봅니다. */
export async function loadExclusionStats(
  fromDay: string,
  toDay: string,
): Promise<{ reason: string; count: number }[]> {
  const sql = db();
  // 사유는 " / " 로 이어 붙여 저장하므로 첫 번째(주된 사유)만 셉니다.
  const rows = await sql<{ reason: string; count: number }[]>`
    select split_part(excluded_by, ' / ', 1) as reason, count(*)::int as count
    from candidates
    where krx_day between ${fromDay} and ${toDay} and excluded_by is not null
    group by 1 order by count desc
  `;
  return rows;
}
