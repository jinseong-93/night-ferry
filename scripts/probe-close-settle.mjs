// 종가가 API 에 언제 반영되는지 잽니다. 실행: npm run probe:close
//
// 종가는 15:30 종가 단일가로 확정되는데, KIS API 가 그 결과를 즉시 주지 않습니다.
// 2026-09-30 에 15:32 조회값이 47,650 이었고 실제 종가는 48,200 이었습니다(1.15% 차이).
// 잘못된 가격으로 상승률·종가위치를 판정하면 후보 선정이 틀어집니다.
//
// 15:25 쯤 실행해 두면 15:45 까지 1분마다 찍습니다.
// 값이 더 이상 변하지 않는 시각이 "반영 완료" 시각입니다.
import { closeDb } from "../src/lib/db.ts";
import { kisRequest } from "../src/lib/kis/client.ts";

// 관심 종목 몇 개만 봅니다. 순위 전체를 매분 부르면 한도에 걸립니다.
const CODES = process.argv.slice(2);
if (CODES.length === 0) {
  console.error("사용법: npm run probe:close -- 005290 452280 [...]");
  process.exit(1);
}

const hhmm = () =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date());

const price = async (code) => {
  const r = await kisRequest({
    method: "GET", path: "/uapi/domestic-stock/v1/quotations/inquire-price", trId: "FHKST01010100",
    query: { FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: code },
  });
  const o = r.body.output ?? {};
  return { px: Number(o.stck_prpr), chg: Number(o.prdy_ctrt), tv: Number(o.acml_tr_pbmn) };
};

console.log(`종목 ${CODES.join(", ")}\n`);
console.log("시각      " + CODES.map((c) => c.padEnd(26)).join(""));

const last = new Map();
const stableSince = new Map();

for (let i = 0; i < 40; i++) {
  const cells = [];
  for (const code of CODES) {
    try {
      const { px, chg, tv } = await price(code);
      const prev = last.get(code);
      const changed = prev !== undefined && prev !== px;
      if (changed || prev === undefined) stableSince.set(code, hhmm());
      last.set(code, px);
      cells.push(`${px.toLocaleString()} ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}% ${Math.round(tv / 1e8)}억${changed ? " ←변함" : ""}`.padEnd(26));
    } catch (e) {
      // 한 번 실패해도 계속 찍습니다. 반영 시각을 보는 게 목적이라
      // 중간에 구멍이 나도 앞뒤로 판단할 수 있습니다.
      cells.push(`(실패: ${e instanceof Error ? e.message.slice(0, 14) : "?"})`.padEnd(26));
    }
  }
  console.log(`${hhmm()}  ${cells.join("")}`);
  await new Promise((r) => setTimeout(r, 60_000));
}

console.log("\n마지막으로 값이 변한 시각:");
for (const [code, t] of stableSince) console.log(`  ${code}  ${t}`);
await closeDb();
