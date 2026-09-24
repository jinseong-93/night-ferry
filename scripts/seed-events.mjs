// 고정 일정·동시만기·추적 기업을 DB에 넣습니다. 실행: npm run events:seed
//
// affected_krx_day 계산에 거래일 달력이 필요하므로 krx_calendar 가 먼저 채워져 있어야 합니다.
// 순서: npm run db:init → npm run calendar:sync → npm run events:seed
import { quadWitchingEvents } from "../src/modules/calendar/expiry.ts";
import { seedEvents } from "../src/modules/calendar/seed2026.ts";
import { loadCalendar, saveEvents, saveTrackedCompanies } from "../src/modules/calendar/store.ts";
import { TRACKED_COMPANIES } from "../src/modules/calendar/trackedCompanies.ts";

if (!process.env.DATABASE_URL) {
  console.error("환경변수 DATABASE_URL 이 설정되지 않았습니다.");
  process.exit(1);
}

const year = Number(process.argv[2] ?? new Date().getFullYear());
const events = [...seedEvents(), ...quadWitchingEvents(year)];

const days = events.map((e) => e.at.toISOString().slice(0, 10)).sort();
const from = days[0];
const to = days[days.length - 1];

const cal = await loadCalendar(from, to);
if (cal.size === 0) {
  console.error(`krx_calendar 가 비어 있습니다 (${from} ~ ${to}).`);
  console.error("먼저 npm run calendar:sync 를 실행하세요.");
  process.exit(1);
}

const saved = await saveEvents(events, cal);
const skipped = events.length - saved;
console.log(`이벤트 ${saved}건 저장${skipped > 0 ? `, ${skipped}건 건너뜀 (달력 범위 밖)` : ""}`);

const companies = await saveTrackedCompanies(TRACKED_COMPANIES);
console.log(`추적 기업 ${companies}개 저장`);
