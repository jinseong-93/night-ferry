// 운영 DB 의 사본이 필요한 테이블을 로컬 연구 DB 로 복사합니다. 실행: npm run research:sync
//
// 운영 DB 는 읽기만 합니다. 쓰는 쪽은 연구 DB 뿐입니다.
//
// 연구 스크립트는 일봉·분봉 말고도 종목 마스터, 공시, 과거 이력, 기준값을 읽습니다.
// 그 원본은 운영 DB 에서 매일 쌓이므로, 분석하기 전에 이걸 한 번 돌려 사본을 맞춥니다.
// 몇 번을 돌려도 결과가 같습니다(upsert).
import postgres from "postgres";

const opsUrl = process.env.DATABASE_URL;
const researchUrl = process.env.RESEARCH_DATABASE_URL;
if (!opsUrl || !researchUrl) {
  console.error("DATABASE_URL(운영)과 RESEARCH_DATABASE_URL(연구)이 둘 다 필요합니다.");
  process.exit(1);
}
if (opsUrl === researchUrl) {
  console.error("두 주소가 같습니다. RESEARCH_DATABASE_URL 에 로컬 연구 DB 주소를 넣으세요.");
  process.exit(1);
}

const ops = postgres(opsUrl, { prepare: false, max: 1 });
const research = postgres(researchUrl, { prepare: false, max: 1 });

/**
 * 복사할 테이블. key 는 충돌 판정 기준입니다.
 * `since` 가 있으면 그 날짜 컬럼 기준으로 이어 받습니다. 공시처럼 큰 표만 그렇게 합니다.
 * next_day_outcome 의 id 는 옮기지 않습니다. 자연키(krx_day, symbol)로 맞춥니다.
 */
const TABLES = [
  { name: "stocks", key: ["code"] },
  { name: "strategy_params", key: ["key"] },
  { name: "krx_calendar", key: ["krx_day"] },
  { name: "next_day_outcome", key: ["krx_day", "symbol"], skip: ["id"] },
  { name: "disclosure_progress", key: ["rcept_dt"] },
  // 시가가 다음 날 채워지는 것처럼, 늦게 들어온 공시를 놓치지 않으려고 사흘 겹쳐 받습니다.
  { name: "disclosures", key: ["rcept_no"], skip: ["created_at"], since: "rcept_dt", overlapDays: 3 },
];

const BATCH = 2000;

/** 운영 DB 에 있는 컬럼 순서대로. 연구 DB 도 같은 schema.sql 로 만들었으므로 같습니다. */
async function columnsOf(table, skip = []) {
  const rows = await ops`
    select column_name, data_type from information_schema.columns
    where table_schema = 'public' and table_name = ${table}
    order by ordinal_position
  `;
  return rows.filter((r) => !skip.includes(r.column_name));
}

/**
 * 값을 텍스트로 꺼내 한 묶음의 JSON 으로 넘기고, 서버가 컬럼 타입대로 풀게 합니다.
 *
 * postgres.js 로 그대로 옮기면 안 됩니다. 실제로 시험해 보니 두 가지가 깨졌습니다.
 *   - boolean 을 텍스트로 넘기면 'true' 가 false 로 저장됩니다 (관리종목 플래그가 꺼짐)
 *   - jsonb 를 텍스트로 넘기면 객체가 아니라 JSON 문자열로 저장됩니다
 * 드라이버가 컬럼 타입을 보고 직렬화하기 때문입니다. jsonb_populate_recordset 은
 * 각 값을 컬럼의 입력 함수로 해석하므로 date 의 시간대 밀림도 없습니다.
 * json·jsonb 컬럼만은 텍스트로 바꾸지 않습니다. 문자열로 넘기면 문자열로 저장됩니다.
 */
async function syncTable({ name, key, skip, since, overlapDays }) {
  const meta = await columnsOf(name, skip);
  const cols = meta.map((m) => m.column_name);
  const select = meta
    .map((m) => (m.data_type === "json" || m.data_type === "jsonb" ? m.column_name : `${m.column_name}::text as ${m.column_name}`))
    .join(", ");
  const updates = cols.filter((c) => !key.includes(c)).map((c) => `${c} = excluded.${c}`);
  const onConflict = updates.length
    ? `on conflict (${key.join(", ")}) do update set ${updates.join(", ")}`
    : `on conflict (${key.join(", ")}) do nothing`;

  let where = "";
  if (since) {
    const [{ last }] = await research.unsafe(`select max(${since})::text as last from ${name}`);
    if (last) where = `where ${since} >= date '${last}' - ${overlapDays}`;
  }

  let copied = 0;
  const cursor = ops.unsafe(`select ${select} from ${name} ${where}`).cursor(BATCH);
  for await (const rows of cursor) {
    await research.unsafe(
      `insert into ${name} (${cols.join(", ")})
       select ${cols.join(", ")} from jsonb_populate_recordset(null::${name}, $1::jsonb)
       ${onConflict}`,
      // 배열을 그대로 넘깁니다. 드라이버가 jsonb 로 한 번 직렬화합니다(직접 stringify 하면 두 번 됩니다).
      [rows],
    );
    copied += rows.length;
  }
  const [{ n }] = await research.unsafe(`select count(*)::int as n from ${name}`);
  console.log(`${name.padEnd(20)} 복사 ${copied.toLocaleString()}건 · 연구 DB 총 ${n.toLocaleString()}건${where ? ` (${where})` : ""}`);
}

try {
  for (const t of TABLES) await syncTable(t);
  console.log("동기화 완료");
} catch (e) {
  console.error("동기화 실패:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await Promise.all([ops.end({ timeout: 5 }), research.end({ timeout: 5 })]);
}
