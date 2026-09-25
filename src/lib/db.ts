// Supabase Postgres 연결과 실행 로그 기록.
import postgres from "postgres";

let sql: postgres.Sql | undefined;

export function db(): postgres.Sql {
  if (sql) return sql;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 환경변수가 설정되지 않았습니다.");

  sql = postgres(url, {
    // Supabase 풀러(Supavisor) 트랜잭션 모드는 prepared statement 를 지원하지 않습니다.
    // 이걸 켜두면 "prepared statement already exists" 로 간헐적으로 터집니다.
    prepare: false,
    // 서버리스는 인스턴스가 여러 개 뜨므로 인스턴스당 커넥션을 최소로 잡습니다.
    max: 1,
  });
  return sql;
}

/**
 * 커넥션을 닫습니다. 일회성 스크립트 끝에서 호출하세요.
 * 호출하지 않으면 커넥션이 살아 있어 프로세스가 종료되지 않습니다.
 * 서버리스 핸들러에서는 호출하지 마세요. 다음 요청이 재사용합니다.
 *
 * 타임아웃을 두는 이유: 네트워크가 끊긴 뒤(ECONNRESET) 커넥션이 망가지면
 * sql.end() 가 영원히 기다립니다. 그러면 top-level await 가 안 풀려
 * Node 가 exit 13 으로 죽습니다. 긴 배치에서 실제로 겪었습니다.
 */
export async function closeDb(timeoutSec = 5): Promise<void> {
  if (!sql) return;
  const s = sql;
  sql = undefined;
  try {
    await s.end({ timeout: timeoutSec });
  } catch (e) {
    console.error("DB 커넥션 종료 실패(무시하고 진행):", e instanceof Error ? e.message : e);
  }
}

/** 실행 로그. 로그 기록 실패가 본 작업을 죽이지 않도록 삼킵니다. */
export async function writeLog(trigger: string, status: string, message: string) {
  try {
    const s = db();
    await s`insert into run_logs (trigger, status, message) values (${trigger}, ${status}, ${message})`;
  } catch (e) {
    console.error("로그 기록 실패", e);
  }
}
