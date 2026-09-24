// 종목 마스터를 받아 DB에 저장합니다. 실행: npm run stocks:sync
//
// KIS 공개 CDN 의 zip 파일을 받습니다. API 키가 필요 없습니다.
import { closeDb } from "../src/lib/db.ts";
import { fetchMaster, isExcludedByMaster } from "../src/modules/backtest/stockMaster.ts";
import { saveStocks } from "../src/modules/backtest/store.ts";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL 환경변수가 설정되지 않았습니다.");
  process.exit(1);
}

try {
  let total = 0;
  for (const market of ["KOSPI", "KOSDAQ"]) {
    const rows = await fetchMaster(market);
    await saveStocks(rows);
    const st = rows.filter((r) => r.groupCode === "ST").length;
    const ok = rows.filter((r) => !isExcludedByMaster(r)).length;
    console.log(`${market}: ${rows.length}건 저장 (주식 ${st}, 하드 제외 후 ${ok})`);
    total += rows.length;
  }
  console.log(`합계 ${total}건`);
} finally {
  await closeDb();
}
