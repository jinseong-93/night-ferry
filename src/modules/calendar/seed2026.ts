// 2026년 남은 고정 일정. 전부 공식 출처에서 확인한 값입니다.
//
// ⚠️ 이 파일의 날짜를 추측으로 고치지 마세요. 반드시 아래 출처에서 확인하고 고치세요.
//   FOMC        https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
//   CPI·고용    https://www.bls.gov/schedule/news_release/cpi.htm
//               https://www.bls.gov/schedule/news_release/empsit.htm
//   금통위      https://www.bok.or.kr/portal/singl/crncyPolicyDrcMtg/listYear.do?mtgSe=A&menuNo=200755
//
// 확인일: 2026-09-24. 미국 일정은 전부 동부시간 기준이며 서머타임은 코드가 변환합니다.
// (2026-11-01 서머타임 종료 → 그 뒤 발표는 한국 시간이 1시간 늦어집니다.)
import { etToInstant, kstToInstant } from "@/modules/calendar/timezone";
import type { Importance, MarketEvent } from "@/modules/calendar/events";

type Seed = {
  name: string;
  country: "US" | "KR";
  category: string;
  importance: Importance;
  /** 미국은 동부시간, 한국은 한국시간 벽시계 */
  day: string;
  hour: number;
  minute: number;
  sourceUrl: string;
};

const FOMC_SRC = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const CPI_SRC = "https://www.bls.gov/schedule/news_release/cpi.htm";
const EMP_SRC = "https://www.bls.gov/schedule/news_release/empsit.htm";
const BOK_SRC = "https://www.bok.or.kr/portal/singl/crncyPolicyDrcMtg/listYear.do?mtgSe=A&menuNo=200755";

/** 2026년 10월 이후 남은 일정. */
export const SEED_2026: readonly Seed[] = [
  // ── FOMC (성명 발표 14:00 ET, 회의 둘째 날) ─────────────────
  { name: "FOMC 금리결정", country: "US", category: "금리", importance: 3, day: "2026-10-28", hour: 14, minute: 0, sourceUrl: FOMC_SRC },
  { name: "FOMC 금리결정", country: "US", category: "금리", importance: 3, day: "2026-12-09", hour: 14, minute: 0, sourceUrl: FOMC_SRC },

  // ── 미국 CPI (08:30 ET) ─────────────────────────────────────
  { name: "미국 CPI (9월분)", country: "US", category: "물가", importance: 3, day: "2026-10-14", hour: 8, minute: 30, sourceUrl: CPI_SRC },
  { name: "미국 CPI (10월분)", country: "US", category: "물가", importance: 3, day: "2026-11-10", hour: 8, minute: 30, sourceUrl: CPI_SRC },
  { name: "미국 CPI (11월분)", country: "US", category: "물가", importance: 3, day: "2026-12-10", hour: 8, minute: 30, sourceUrl: CPI_SRC },

  // ── 미국 고용보고서 (08:30 ET) ──────────────────────────────
  { name: "미국 고용보고서 (9월분)", country: "US", category: "고용", importance: 3, day: "2026-10-02", hour: 8, minute: 30, sourceUrl: EMP_SRC },
  { name: "미국 고용보고서 (10월분)", country: "US", category: "고용", importance: 3, day: "2026-11-06", hour: 8, minute: 30, sourceUrl: EMP_SRC },
  { name: "미국 고용보고서 (11월분)", country: "US", category: "고용", importance: 3, day: "2026-12-04", hour: 8, minute: 30, sourceUrl: EMP_SRC },

  // ── 한국 금통위 (통화정책방향 결정회의) ─────────────────────
  // 발표는 오전 중입니다. 우리는 09:10 에 청산을 끝내므로 보유 구간 밖이지만,
  // 브리핑 표시용으로 넣습니다. 정확한 발표 시각은 확인되지 않아 10:00 으로 둡니다.
  { name: "한국 금통위", country: "KR", category: "금리", importance: 3, day: "2026-10-22", hour: 10, minute: 0, sourceUrl: BOK_SRC },
  { name: "한국 금통위", country: "KR", category: "금리", importance: 3, day: "2026-11-26", hour: 10, minute: 0, sourceUrl: BOK_SRC },
];

/** 시드를 MarketEvent 로 변환합니다. 타임존 변환은 여기서 한 번만 일어납니다. */
export function seedEvents(seeds: readonly Seed[] = SEED_2026): MarketEvent[] {
  return seeds.map((s) => ({
    name: s.name,
    country: s.country,
    category: s.category,
    importance: s.importance,
    at: s.country === "US"
      ? etToInstant(s.day, s.hour, s.minute)
      : kstToInstant(s.day, s.hour, s.minute),
    sourceUrl: s.sourceUrl,
  }));
}
