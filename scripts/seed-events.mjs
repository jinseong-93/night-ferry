// 고정 일정·동시만기·추적 기업을 DB에 넣습니다. 실행: npm run events:seed
//
// affected_krx_day 계산에 거래일 달력이 필요하므로 krx_calendar 가 먼저 채워져 있어야 합니다.
// 순서: npm run db:init → npm run calendar:sync → npm run events:seed
import { quadWitchingEvents } from "../src/modules/calendar/expiry.ts";
import { seedEvents } from "../src/modules/calendar/seed2026.ts";
import { saveEventCoverage } from "../src/modules/calendar/coverage.ts";
import { loadCalendar, saveEvents, saveTrackedCompanies } from "../src/modules/calendar/store.ts";
import { TRACKED_COMPANIES } from "../src/modules/calendar/trackedCompanies.ts";
import { closeDb } from "../src/lib/db.ts";

if (!process.env.DATABASE_URL) {
  console.error("환경변수 DATABASE_URL 이 설정되지 않았습니다.");
  process.exit(1);
}

const year = Number(process.argv[2] ?? new Date().getFullYear());
const events = [...seedEvents(), ...quadWitchingEvents(year)];

const days = events.map((e) => e.at.toISOString().slice(0, 10)).sort();
const from = days[0];
const lastEventDay = days[days.length - 1];

// affected_krx_day 는 "이 이벤트 다음에 열리는 거래일"이라 마지막 이벤트 날짜보다
// 뒤를 봐야 합니다. 범위를 이벤트 날짜까지만 잡으면 마지막 이벤트가 달력 밖을
// 가리켜 통째로 건너뛰게 됩니다. 연휴를 덮도록 넉넉히 늘립니다.
const to = new Date(Date.parse(`${lastEventDay}T00:00:00Z`) + 21 * 86_400_000)
  .toISOString()
  .slice(0, 10);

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

// 어디까지 채웠는지 기록합니다. 이게 없으면 시드가 끝나는 날 이후로
// "이벤트 없음"과 "모름"을 구분하지 못해 D4 가 조용히 무력화됩니다.
await saveEventCoverage(lastEventDay, `events:seed ${year}`);
console.log(`이벤트 커버리지 ${lastEventDay} 까지로 기록`);
console.log(`→ 청산일이 이 날짜를 넘으면 매수를 건너뜁니다. 다음 해 일정을 넣으면 함께 갱신됩니다.`);

await closeDb();
