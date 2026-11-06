// KIS 해외주식 일봉 API 의 실제 응답을 보여 줍니다(조회만, 주문 없음). 실행: npm run probe:us [-- 티커 거래소]
//
// 미국 일봉 수집 스크립트를 짜기 전에 확인합니다(CLAUDE.md 행동 지침 8·10 — 문서와 실제 응답이 다를 수 있음).
// 확인할 것
//   1) 어느 API 가 되는지 — 해외주식 기간별시세(HHDFS76240000) / 해외주식 종목·지수 기간별시세(FHKST03030100)
//   2) 필드 이름과 값 형식(날짜·시가·고가·저가·종가·거래량·거래대금)
//   3) 한 번에 몇 건, 기준일을 바꿔 과거로 넘어가는 방법
//   4) 수정주가 — AAPL 은 2020-08-31 에 4:1 분할. 수정주가면 8/28 종가가 약 125달러, 아니면 약 499달러
// 계좌번호·토큰은 찍지 않습니다.
import { closeDb } from "../src/lib/db.ts";
import { getConfig } from "../src/lib/config.ts";
import { kisRequest } from "../src/lib/kis/client.ts";

const [symbol = "AAPL", exch = "NAS"] = process.argv.slice(2);
const c = getConfig();

/** 응답 한 덩어리를 보기 좋게. 행이 많으면 앞뒤 3줄만. */
function show(label, body) {
  console.log(`\n--- ${label} ---`);
  console.log(`rt_cd=${body.rt_cd} msg_cd=${body.msg_cd ?? ""} msg1=${body.msg1 ?? ""}`);
  if (body.output1) console.log("output1:", JSON.stringify(body.output1));
  const rows = Array.isArray(body.output2) ? body.output2 : [];
  console.log(`output2 행 수: ${rows.length}`);
  if (rows.length) {
    console.log("필드:", Object.keys(rows[0]).join(", "));
    for (const r of rows.slice(0, 3)) console.log("  ", JSON.stringify(r));
    if (rows.length > 6) console.log("   ...");
    for (const r of rows.slice(-3)) console.log("  ", JSON.stringify(r));
  }
  return rows;
}

async function call(label, opts) {
  try {
    const { body, trCont } = await kisRequest({ method: "GET", ...opts });
    const rows = show(label, body);
    console.log(`응답 헤더 tr_cont=${trCont || "(없음)"}`);
    return rows;
  } catch (e) {
    console.log(`\n--- ${label} ---\n실패: ${e instanceof Error ? e.message : e}`);
    return [];
  }
}

/** 2020-08-28 행의 종가 찾기(필드 이름을 모르니 날짜가 들어간 행을 통째로 찾습니다). */
function findDay(rows, ymd) {
  return rows.find((r) => Object.values(r).includes(ymd));
}

try {
  console.log(`모드 ${c.mode} · 종목 ${symbol} · 거래소 ${exch} (NAS 나스닥 / NYS 뉴욕 / AMS 아멕스)`);

  // A) 해외주식 기간별시세 — 기준일(BYMD)부터 과거로 최대 100건. MODP 1 = 수정주가 반영
  const PATH_A = "/uapi/overseas-price/v1/quotations/dailyprice";
  const a1 = await call("A1 기간별시세 · 최근 · 수정주가", { path: PATH_A, trId: "HHDFS76240000",
    query: { AUTH: "", EXCD: exch, SYMB: symbol, GUBN: "0", BYMD: "", MODP: "1" } });
  const a2 = await call("A2 기간별시세 · 기준일 2020-09-01 · 수정주가", { path: PATH_A, trId: "HHDFS76240000",
    query: { AUTH: "", EXCD: exch, SYMB: symbol, GUBN: "0", BYMD: "20200901", MODP: "1" } });
  const a3 = await call("A3 기간별시세 · 기준일 2020-09-01 · 원주가", { path: PATH_A, trId: "HHDFS76240000",
    query: { AUTH: "", EXCD: exch, SYMB: symbol, GUBN: "0", BYMD: "20200901", MODP: "0" } });

  // B) 해외주식 종목/지수/환율 기간별시세 — 시작일·종료일 지정
  const PATH_B = "/uapi/overseas-price/v1/quotations/inquire-daily-chartprice";
  const b1 = await call("B1 종목·지수 기간별시세 · 2020-08-01~2020-09-30", { path: PATH_B, trId: "FHKST03030100",
    query: { FID_COND_MRKT_DIV_CODE: "N", FID_INPUT_ISCD: symbol, FID_INPUT_DATE_1: "20200801", FID_INPUT_DATE_2: "20200930", FID_PERIOD_DIV_CODE: "D" } });
  // 시장 필터용 지수(S&P500)도 받을 수 있는지
  await call("B2 지수 S&P500(SPX) · 2026-09", { path: PATH_B, trId: "FHKST03030100",
    query: { FID_COND_MRKT_DIV_CODE: "N", FID_INPUT_ISCD: "SPX", FID_INPUT_DATE_1: "20260901", FID_INPUT_DATE_2: "20260930", FID_PERIOD_DIV_CODE: "D" } });

  console.log("\n=== 요약 ===");
  console.log(`A1 최근 ${a1.length}건 · A2 과거 ${a2.length}건 · A3 원주가 ${a3.length}건 · B1 ${b1.length}건`);
  if (symbol === "AAPL") {
    console.log("2020-08-28 행 (수정주가면 종가 약 125, 원주가면 약 499)");
    console.log("  A2 수정:", JSON.stringify(findDay(a2, "20200828") ?? "없음"));
    console.log("  A3 원주:", JSON.stringify(findDay(a3, "20200828") ?? "없음"));
    console.log("  B1     :", JSON.stringify(findDay(b1, "20200828") ?? "없음"));
  }
  console.log("\n이 출력 전체를 복사해서 보내 주세요. 필드 이름·건수·수정주가 여부를 보고 수집 스크립트를 짭니다.");
} finally {
  await closeDb();
}
