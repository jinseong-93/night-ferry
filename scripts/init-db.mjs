// DB 스키마를 적용합니다. 운영: npm run db:init / 연구: npm run db:init:research
import { readFile } from "node:fs/promises";
import { closeDb, db } from "../src/lib/db.ts";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL 환경변수가 설정되지 않았습니다.");
  process.exit(1);
}

const sql = db();
// 연구 DB 에는 운영 스키마도 함께 적용합니다. 연구 스크립트가 운영 테이블의 사본
// (stocks·disclosures·next_day_outcome 등)을 읽기 때문입니다. 반대로 운영 DB 에는
// research.sql 을 적용하지 않습니다. 무료 한도를 넘겨 옮긴 테이블이 다시 생깁니다.
const files = ["schema.sql"];
if (process.env.NF_DB_TARGET === "research") files.push("research.sql");
let schema = "";
for (const f of files) schema += (await readFile(new URL(`../db/${f}`, import.meta.url), "utf8")) + "\n;\n";

// 세미콜론으로 나눠 순서대로 실행합니다. 스키마에 함수 본문이 없어 안전합니다.
const statements = schema
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s && !s.split("\n").every((line) => line.trim().startsWith("--")));

let applied = 0;
try {
  for (const stmt of statements) {
    try {
      await sql.unsafe(stmt);
      applied++;
    } catch (e) {
      console.error("실패한 구문:\n", stmt, "\n", e.message);
      process.exitCode = 1;
      break;
    }
  }
} finally {
  await closeDb();
}

if (process.exitCode !== 1) console.log(`스키마 적용 완료 — ${files.join(" + ")} (${applied}개 구문)`);
