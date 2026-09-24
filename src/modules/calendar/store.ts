// krx_calendar 조회. DB 행을 tradingDay.ts 가 쓰는 Calendar 맵으로 바꿉니다.
import { db } from "@/lib/db";
import type { Calendar } from "@/modules/calendar/tradingDay";

type Row = { krx_day: string; is_open: boolean };

/**
 * 주어진 범위의 달력을 읽습니다.
 * 범위 밖이나 데이터가 없는 날은 맵에 없고, 판정 시 "모름"으로 취급됩니다.
 */
export async function loadCalendar(fromDay: string, toDay: string): Promise<Calendar> {
  const sql = db();
  const rows = (await sql`
    select to_char(krx_day, 'YYYY-MM-DD') as krx_day, is_open
    from krx_calendar
    where krx_day between ${fromDay} and ${toDay}
  `) as Row[];
  return new Map(rows.map((r) => [r.krx_day, r.is_open]));
}
