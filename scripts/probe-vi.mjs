// VI(변동성완화장치) 발동 현황 API 의 실제 응답을 찍어 봅니다. 실행: npm run probe:vi [-- YYYY-MM-DD ... 종목코드 ...]
//
// VI 규칙은 코드에 있지만 데이터를 넘기는 곳이 없어 건너뛰고 있습니다.
// 저장 코드를 쓰기 전에 응답 필드와 건수를 먼저 봅니다. 문서만 보고 짰다가
// "순위 API 가 200개를 준다"가 실제로는 30개였던 일이 있습니다(context-notes 2026-09-28).
//
// 경로·tr_id·파라미터는 KIS 공식 저장소 예제(examples_llm/domestic_stock/inquire_vi_status)
// 에서 읽은 값입니다. 응답 필드 이름은 예제에 없습니다.
//
// 확인할 것
//   1. 성공하는가 (rt_cd, msg1)
//   2. 행 하나에 어떤 필드가 있는가 — 종목코드·발동 시각·정적/동적 구분·발동가
//   3. 한 번에 몇 건을 주고 연속조회(tr_cont)가 되는가
//   4. 과거 날짜를 넣어도 주는가 — 주면 VI 규칙을 백테스트할 수 있습니다
//
// 2026-10-04 실측: 과거 날짜도 줍니다. 하지만 한 번에 30건이고 연속조회가 없으며,
// 최신순이라 30건이 전부 장 마감 뒤(18:00~20:00 넥스트레이드) VI 였습니다. 정규장 VI 가
// 잘려 나갑니다. 그래서 종목코드를 넣어 종목별로 조회하는 경로를 확인합니다.
//
// 조회만 합니다. DB 에는 KIS 토큰 캐시 말고 아무것도 쓰지 않습니다.
import { closeDb } from "../src/lib/db.ts";
import { kisRequest } from "../src/lib/kis/client.ts";
import { addDays, toCompact } from "../src/modules/calendar/date.ts";
import { kstDate } from "../src/lib/market.ts";

const PATH = "/uapi/domestic-stock/v1/quotations/inquire-vi-status";
const TR_ID = "FHPST01390000";
/** 연속조회를 끝없이 따라가지 않도록 둔 상한입니다. */
const MAX_PAGES = 10;

// 인자가 없으면 오늘과 1년 전 같은 날을 봅니다. 휴장일이면 0건이 정상입니다.
// 6자리 종목코드를 함께 넣으면 날짜마다 그 종목만 조회합니다.
const today = kstDate();
const args = process.argv.slice(2);
const argDays = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const codes = args.filter((a) => /^[0-9A-Z]{6}$/.test(a));
const days = argDays.length > 0 ? argDays : [today, addDays(today, -364)];

async function probe(day, code) {
  console.log(`\n${"=".repeat(72)}\n${day}${code ? ` · ${code}` : " · 전체"}\n${"=".repeat(72)}`);
  const rows = [];
  let trCont = "";
  for (let page = 1; page <= MAX_PAGES; page++) {
    let res;
    try {
      res = await kisRequest({
        method: "GET",
        path: PATH,
        trId: TR_ID,
        trCont,
        query: {
          FID_DIV_CLS_CODE: "0", // 0 전체 · 1 상승 · 2 하락
          FID_COND_SCR_DIV_CODE: "20139",
          FID_MRKT_CLS_CODE: "0", // 0 전체 · K 거래소 · Q 코스닥
          FID_INPUT_ISCD: code,
          FID_RANK_SORT_CLS_CODE: "0", // 0 전체 · 1 정적 · 2 동적 · 3 정적+동적
          FID_INPUT_DATE_1: toCompact(day),
          FID_TRGT_CLS_CODE: "",
          FID_TRGT_EXLS_CLS_CODE: "",
        },
      });
    } catch (e) {
      console.log(`실패 (페이지 ${page}): ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const { body } = res;
    const out = Array.isArray(body.output) ? body.output : body.output ? [body.output] : [];
    console.log(`페이지 ${page}: rt_cd=${body.rt_cd} msg_cd=${body.msg_cd ?? ""} msg1=${body.msg1 ?? ""} · ${out.length}건 · tr_cont=${res.trCont || "(없음)"}`);
    if (page === 1) console.log(`응답 최상위 키: ${Object.keys(body).join(", ")}`);
    rows.push(...out);
    if (res.trCont !== "M" && res.trCont !== "F") break;
    trCont = "N";
  }

  console.log(`합계 ${rows.length}건`);
  if (rows.length === 0) return;
  console.log(`필드: ${Object.keys(rows[0]).join(", ")}`);
  // 종목별 조회는 전부, 전체 조회는 앞 3건만 찍습니다.
  console.log(code ? "전체 원본:" : "앞 3건 원본:");
  for (const r of code ? rows : rows.slice(0, 3)) console.log(JSON.stringify(r));
}

try {
  for (const d of days) {
    if (codes.length === 0) await probe(d, "");
    for (const c of codes) await probe(d, c);
  }
} finally {
  await closeDb();
}
