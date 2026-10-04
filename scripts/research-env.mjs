// 연구 스크립트가 운영 DB 대신 로컬 연구 DB 를 보게 합니다. node --import 로 먼저 불립니다.
//
// db() 는 DATABASE_URL 만 읽으므로, 여기서 그 값을 RESEARCH_DATABASE_URL 로 바꿔치기합니다.
// 소스 쪽 코드는 손대지 않습니다. 백테스트와 실전이 같은 규칙 함수를 쓰는 구조를 지키기 위해서입니다.
//
// RESEARCH_DATABASE_URL 이 없으면 운영 DB 로 떨어지지 않고 멈춥니다.
// 떨어지게 두면 2020년치 일봉 같은 연구 데이터가 다시 운영 DB 를 채워 한도를 넘깁니다.
const research = process.env.RESEARCH_DATABASE_URL;

if (!research) {
  console.error("RESEARCH_DATABASE_URL 이 없습니다. 연구 스크립트는 로컬 연구 DB 에서만 돕니다.");
  console.error("예: RESEARCH_DATABASE_URL=postgresql://postgres:<비밀번호>@localhost:5432/nightferry_research");
  process.exit(1);
}
if (research === process.env.DATABASE_URL) {
  console.error("RESEARCH_DATABASE_URL 이 운영 DATABASE_URL 과 같습니다. 로컬 연구 DB 주소를 넣으세요.");
  process.exit(1);
}

process.env.OPS_DATABASE_URL = process.env.DATABASE_URL ?? "";
process.env.DATABASE_URL = research;
process.env.NF_DB_TARGET = "research";
