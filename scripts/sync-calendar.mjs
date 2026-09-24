// 거래일 달력을 KIS에서 받아 DB에 저장합니다. 실행: node scripts/sync-calendar.mjs [YYYY-MM-DD]
//
// ★ KIS 국내휴장일조회는 "가급적 1일 1회" 호출해야 합니다.
//   이 스크립트는 force 로 동작하므로 반복 실행하지 마세요.
//   운영 경로에서는 syncCalendar() 를 force 없이 호출해 하루 1회 제한이 걸리게 하세요.
import { syncCalendar } from "../src/modules/calendar/holidays.ts";
import { closeDb } from "../src/lib/db.ts";

const fromDay = process.argv[2] ?? new Date().toISOString().slice(0, 10);

if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay)) {
  console.error(`날짜 형식이 YYYY-MM-DD 가 아닙니다: ${fromDay}`);
  process.exit(1);
}

for (const name of ["DATABASE_URL", "KIS_APP_KEY", "KIS_APP_SECRET", "KIS_ACCOUNT_NO"]) {
  if (!process.env[name]) {
    console.error(`환경변수 ${name} 가 설정되지 않았습니다.`);
    process.exit(1);
  }
}

try {
  const r = await syncCalendar(fromDay, { force: true });
  console.log(`${fromDay} 기준 ${r.count}일 저장 완료`);
} catch (e) {
  console.error("동기화 실패:", e.message);
  process.exit(1);
}

await closeDb();
