// DB 스키마를 적용합니다. 실행: npm run db:init
import { readFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL 환경변수가 설정되지 않았습니다.");
  process.exit(1);
}

const sql = neon(url);
const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");

// 세미콜론으로 나눠 순서대로 실행합니다. 스키마에 함수 본문이 없어 안전합니다.
const statements = schema
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s && !s.split("\n").every((line) => line.trim().startsWith("--")));

for (const stmt of statements) {
  try {
    await sql.query(stmt);
  } catch (e) {
    console.error("실패한 구문:\n", stmt, "\n", e.message);
    process.exit(1);
  }
}
console.log(`스키마 적용 완료 (${statements.length}개 구문)`);
