// ORD_DVSN 확정용 1주 시험 주문.
//
//   npm run order:test -- 005930           ← 무엇을 보낼지 보여주기만 함
//   npm run order:test -- 005930 --send    ← 실제로 보냄
//
// 왜 필요한가.
//   시간외 종가 주문구분 코드가 "06" 으로 추정돼 있고 근거가 없습니다.
//   2026-09-14 제도 변경 후 값을 공식 문서로 확인하지 못했습니다.
//   틀리면 주문이 거부되거나 의도와 다른 구간에 들어갈 수 있습니다.
//   실제로 한 번 보내보는 것 외에 확인할 방법이 없습니다.
//
// ⚠️ 이 스크립트는 DRY_RUN 을 보지 않습니다. --send 를 주면 실제 주문이 나갑니다.
//    전체 자동매매를 풀지 않고 이것만 시험하기 위해서입니다.
//    값싼 종목으로 하세요. 1주라도 실제 체결되고 매도할 때 세금이 붙습니다.
import { closeDb, writeLog } from "../src/lib/db.ts";
import { KisBroker, ORD_DVSN } from "../src/lib/broker/kis.ts";
import { getConfig } from "../src/lib/config.ts";
import { kstDate, currentWindow } from "../src/lib/market.ts";
import { markFailed, markSent, reserveOrder } from "../src/modules/trading/orders.ts";

const symbol = process.argv[2];
const send = process.argv.includes("--send");
const side = process.argv.includes("--sell") ? "sell" : "buy";

if (!symbol || !/^\d{6}$/.test(symbol)) {
  console.error("사용법: npm run order:test -- <6자리 종목코드> [--send] [--sell]");
  process.exit(1);
}

const c = getConfig();
const today = kstDate();
const win = currentWindow();
const ordDvsn = side === "buy" ? ORD_DVSN.시간외종가 : ORD_DVSN.시장가;

console.log("─".repeat(58));
console.log(`계좌        ${c.accountNo}-${c.accountProduct}  (${c.mode})`);
console.log(`종목        ${symbol}`);
console.log(`방향        ${side === "buy" ? "매수" : "매도"}  1주`);
console.log(`주문구분    ${ordDvsn}  ${side === "buy" ? "(시간외 종가로 추정)" : "(시장가)"}`);
console.log(`현재 구간   ${win}`);
console.log("─".repeat(58));

if (side === "buy" && win !== "buy") {
  console.log("⚠️ 지금은 시간외 종가 구간(15:40~16:00)이 아닙니다.");
  console.log("   구간 밖에서 내면 거부되거나 다음 구간으로 넘어갑니다.");
  console.log("   코드값을 확인하려면 구간 안에서 보내야 의미가 있습니다.\n");
}

if (!send) {
  console.log("실제로 보내려면 --send 를 붙이세요. 지금은 아무것도 보내지 않았습니다.");
  await closeDb();
  process.exit(0);
}

// 주문 전에 기록합니다. 보내고 나서 기록하면 네트워크가 끊겼을 때
// 실제로 나갔는지 알 수 없습니다(CLAUDE.md 안전 규칙 3).
const id = await reserveOrder(
  { krxDay: today, symbol, side, qty: 1, refPrice: null, reason: `ORD_DVSN 시험 (${ordDvsn})` },
  c.mode,
  false,
);
if (id === null) {
  console.error(`오늘 ${symbol} ${side} 주문이 이미 기록돼 있습니다. 중복을 막았습니다.`);
  await closeDb();
  process.exit(1);
}

try {
  const r = await new KisBroker().placeOrder({ symbol, side, qty: 1, ordDvsn });
  await markSent(id, r.orderNo ?? "");
  await writeLog("order_test", "done", `${symbol} ${side} ORD_DVSN=${ordDvsn} 접수 ${r.orderNo ?? ""}`);
  console.log(`\n✅ 접수됨. 주문번호 ${r.orderNo ?? "(없음)"}`);
  console.log(`   ORD_DVSN="${ordDvsn}" 이 받아들여졌습니다.`);
  console.log("   체결 구간과 가격을 HTS/MTS 에서 확인하고 docs/troubleshooting/ 에 남기세요.");
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  await markFailed(id, msg);
  await writeLog("order_test", "error", `${symbol} ${side} ORD_DVSN=${ordDvsn} 실패: ${msg}`);
  console.log(`\n❌ 실패: ${msg}`);
  console.log(`   ORD_DVSN="${ordDvsn}" 가 틀렸을 수 있습니다.`);
  console.log("   KIS_ORD_DVSN_CLOSE 환경변수로 다른 값을 넣어 다시 시험할 수 있습니다.");
}

await closeDb();
