// Neon Postgres 연결과 실행 로그 기록.
import { neon } from "@neondatabase/serverless";

export function db() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 환경변수가 설정되지 않았습니다.");
  return neon(url);
}

/** 실행 로그. 로그 기록 실패가 본 작업을 죽이지 않도록 삼킵니다. */
export async function writeLog(trigger: string, status: string, message: string) {
  try {
    const sql = db();
    await sql`insert into run_logs (trigger, status, message) values (${trigger}, ${status}, ${message})`;
  } catch (e) {
    console.error("로그 기록 실패", e);
  }
}
