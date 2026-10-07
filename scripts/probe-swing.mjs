// 테마 스윙 S0 probe — 테마 계좌 키 확인 · 간밤 미국 지수 · 스톱지정가 주문. 실행: npm run probe:swing
//
//   npm run probe:swing                          ← 키·계좌 확인 + 미국 지수 (조회만)
//   npm run probe:swing -- 000000                ← 스톱 주문으로 무엇을 보낼지 보여주기만 함
//   npm run probe:swing -- 000000 --send         ← 실제로 보내고 바로 취소 (정규장 09:00~15:15 에만)
//   npm run probe:swing -- 000000 --send --code 22   ← 주문구분 코드를 바꿔 시험
//
// D1 과 섞이지 않게 KIS_SWING_* 만 쓰고, 토큰은 메모리에만 둡니다(운영 DB 의 kis_token 을 건드리지 않음).
//
// 스톱 주문 시험이 체결되지 않게 만든 방법.
//   매수 1주 · 조건가격 = 상한가 · 주문단가 = 하한가.
//   스톱지정가로 받아들여지면 상한가에 닿아야 주문이 살아나고, 살아나도 하한가 지정가라 체결되지 않습니다.
//   코드가 스톱이 아니라 다른 지정가류로 해석돼도 하한가 지정가라 체결되지 않습니다.
//   체결될 수 있는 경우는 코드가 시장가류(01·03·04)일 때뿐이라 그 코드는 막아 둡니다.
//   주문단가(하한가) × 1주 만큼 현금이 잠깐 묶이므로 싼 종목으로 하세요.

const BASE = "https://openapi.koreainvestment.com:9443"; // 실전 서버만. 테마 계좌는 실전 키입니다
const env = (k) => process.env[k];
const KEY = env("KIS_SWING_APP_KEY");
const SECRET = env("KIS_SWING_APP_SECRET");
const CANO = env("KIS_SWING_ACCOUNT_NO");
const PRDT = env("KIS_SWING_ACCOUNT_PRODUCT") ?? "01";
if (!KEY || !SECRET || !CANO) {
  console.error("KIS_SWING_APP_KEY · KIS_SWING_APP_SECRET · KIS_SWING_ACCOUNT_NO 를 .env.local 에 넣으세요.");
  process.exit(1);
}
if (KEY === env("KIS_APP_KEY") || CANO === env("KIS_ACCOUNT_NO")) {
  console.error("테마 계좌 값이 D1 값과 같습니다. 새 계좌의 앱키·계좌번호인지 확인하세요.");
  process.exit(1);
}

const args = process.argv.slice(2);
const symbol = args.find((a) => /^\d{6}$/.test(a));
const send = args.includes("--send");
const codeIdx = args.indexOf("--code");
const STOP_CODE = codeIdx >= 0 ? args[codeIdx + 1] : "22";
if (["01", "03", "04"].includes(STOP_CODE)) {
  console.error(`주문구분 ${STOP_CODE} 는 시장가류라 체결될 수 있어 시험하지 않습니다.`);
  process.exit(1);
}

const won = (v) => `${Number(v).toLocaleString("ko-KR")}원`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kstHm = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
const ymd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(d).replaceAll("-", "");

let token = "";
async function call(method, path, trId, params) {
  await sleep(300);
  const url = new URL(BASE + path);
  if (method === "GET") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json; charset=utf-8", authorization: `Bearer ${token}`, appkey: KEY, appsecret: SECRET, tr_id: trId, custtype: "P" },
    ...(method === "POST" ? { body: JSON.stringify(params) } : {}),
  });
  const body = await res.json().catch(() => ({ rt_cd: "-1", msg1: `응답 파싱 실패 (HTTP ${res.status})` }));
  return { ok: res.ok && body.rt_cd === "0", body, why: `[${body.msg_cd ?? res.status}] ${body.msg1 ?? ""}` };
}

// ── 1. 토큰 · 계좌 ─────────────────────────────────────────────
const t = await fetch(`${BASE}/oauth2/tokenP`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ grant_type: "client_credentials", appkey: KEY, appsecret: SECRET }),
});
const tj = await t.json().catch(() => ({}));
if (!tj.access_token) {
  console.error(`토큰 발급 실패: ${tj.error_description ?? t.status}. 1분 안에 다시 실행했다면 1분 뒤에 다시 하세요.`);
  process.exit(1);
}
token = tj.access_token;
console.log(`[1] 토큰 발급 성공 · 실전 서버 · ${kstHm()} KST`);

const acct = { CANO, ACNT_PRDT_CD: PRDT };
const psbl = await call("GET", "/uapi/domestic-stock/v1/trading/inquire-psbl-order", "TTTC8908R",
  { ...acct, PDNO: "005930", ORD_UNPR: "0", ORD_DVSN: "01", CMA_EVLU_AMT_ICLD_YN: "N", OVRS_ICLD_YN: "N" });
console.log(psbl.ok
  ? `    이 키로 테마 계좌 조회 성공 · 주문가능현금 ${won(psbl.body.output?.ord_psbl_cash ?? 0)}`
  : `    테마 계좌 조회 실패 ${psbl.why} — 앱키가 이 계좌에 연결돼 있는지 KIS Developers 에서 확인하세요.`);

// ── 2. 간밤 미국 지수 ──────────────────────────────────────────
console.log("\n[2] 미국 지수 (해외지수 기간별시세 FHKST03030100, 최근 7일)");
const to = new Date();
const from = new Date(to.getTime() - 7 * 86_400_000);
for (const code of [".DJI", "SPX", ".SPX", "COMP", ".IXIC", "NDX", ".NDX", "SOX", ".SOX", "VIX", ".VIX"]) {
  const r = await call("GET", "/uapi/overseas-price/v1/quotations/inquire-daily-chartprice", "FHKST03030100",
    { FID_COND_MRKT_DIV_CODE: "N", FID_INPUT_ISCD: code, FID_INPUT_DATE_1: ymd(from), FID_INPUT_DATE_2: ymd(to), FID_PERIOD_DIV_CODE: "D" });
  const o1 = r.body.output1 ?? {};
  const last = (r.body.output2 ?? [])[0];
  if (!r.ok) console.log(`    ${code.padEnd(7)} 실패 ${r.why}`);
  else if (!o1.hts_kor_isnm && !last?.stck_bsop_date) console.log(`    ${code.padEnd(7)} 응답은 성공인데 비어 있음`);
  else console.log(`    ${code.padEnd(7)} ${String(o1.hts_kor_isnm ?? "").padEnd(14)} 현재 ${o1.ovrs_nmix_prpr ?? "-"} (${o1.prdy_ctrt ?? "-"}%) · 마지막 일봉 ${last?.stck_bsop_date ?? "-"} 종가 ${last?.ovrs_nmix_prpr ?? "-"}`);
}

// ── 3. 스톱지정가 ──────────────────────────────────────────────
if (!symbol) {
  console.log("\n[3] 스톱 주문 시험은 종목코드를 주면 합니다. 예) npm run probe:swing -- 000000");
  process.exit(0);
}
const q = await call("GET", "/uapi/domestic-stock/v1/quotations/inquire-price", "FHKST01010100",
  { FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: symbol });
if (!q.ok) {
  console.error(`\n[3] 시세 조회 실패 ${q.why}`);
  process.exit(1);
}
const price = Number(q.body.output?.stck_prpr);
const upper = Number(q.body.output?.stck_mxpr);
const lower = Number(q.body.output?.stck_llam);
const order = {
  ...acct, PDNO: symbol, ORD_DVSN: STOP_CODE, ORD_QTY: "1", ORD_UNPR: String(lower),
  EXCG_ID_DVSN_CD: "KRX", CNDT_PRIC: String(upper),
};
console.log(`\n[3] 스톱지정가 시험 — ${symbol} 현재가 ${won(price)} · 상한가 ${won(upper)} · 하한가 ${won(lower)}`);
console.log(`    매수 1주 · 주문구분 ${STOP_CODE} · 조건가격 ${won(upper)}(상한가) · 주문단가 ${won(lower)}(하한가) · 묶이는 현금 약 ${won(lower)}`);
if (!send) {
  console.log("    보내지 않았습니다. 실제로 보내려면 --send 를 붙이세요(정규장 09:00~15:15).");
  process.exit(0);
}
const hm = kstHm();
if (hm < "09:00" || hm > "15:15") {
  console.error(`    지금 ${hm} KST 입니다. 정규장(09:00~15:15)에만 보냅니다.`);
  process.exit(1);
}

const placed = await call("POST", "/uapi/domestic-stock/v1/trading/order-cash", "TTTC0012U", order);
if (!placed.ok) {
  console.log(`    주문 거부 ${placed.why}`);
  console.log("    거부 메시지가 코드의 뜻을 알려 줍니다. 결과를 그대로 붙여 주세요.");
  process.exit(0);
}
const odno = placed.body.output?.ODNO;
const orgno = placed.body.output?.KRX_FWDG_ORD_ORGNO;
console.log(`    접수됨 · 주문번호 ${odno} · 접수 ${placed.body.output?.ORD_TMD ?? "-"}`);

await sleep(1500);
const open = await call("GET", "/uapi/domestic-stock/v1/trading/inquire-psbl-rvsecncl", "TTTC0084R",
  { ...acct, INQR_DVSN_1: "0", INQR_DVSN_2: "0", CTX_AREA_FK100: "", CTX_AREA_NK100: "" });
const row = (open.body.output ?? []).find((r) => r.odno === odno);
if (row) {
  console.log("    미체결 조회에서 찾은 이 주문");
  for (const k of ["ord_dvsn_name", "ord_dvsn_cd", "ord_unpr", "ord_qty", "psbl_qty", "tot_ccld_qty", "stpm_cndt_pric", "stpm_efct_occr_yn", "excg_id_dvsn_cd"]) {
    if (row[k] !== undefined) console.log(`      ${k.padEnd(18)} ${row[k]}`);
  }
} else {
  console.log(`    미체결 조회에서 이 주문을 못 찾았습니다 ${open.ok ? "" : open.why}`);
}

const cancel = await call("POST", "/uapi/domestic-stock/v1/trading/order-rvsecncl", "TTTC0013U", {
  ...acct, KRX_FWDG_ORD_ORGNO: orgno ?? "", ORGN_ODNO: odno ?? "", ORD_DVSN: STOP_CODE,
  RVSE_CNCL_DVSN_CD: "02", ORD_QTY: "0", ORD_UNPR: "0", QTY_ALL_ORD_YN: "Y", EXCG_ID_DVSN_CD: "KRX",
});
if (cancel.ok) {
  console.log(`    취소 성공 · 취소 주문번호 ${cancel.body.output?.ODNO ?? "-"}`);
} else {
  console.log(`    ⚠️ 취소 실패 ${cancel.why}`);
  console.log(`    ⚠️ 한국투자 앱에서 주문번호 ${odno} 를 직접 취소하세요. 하한가 지정가라 체결되지는 않습니다.`);
}
