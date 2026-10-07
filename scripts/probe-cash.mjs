// D1 계좌의 현금 관련 응답을 그대로 보여 줍니다(조회만, 주문 없음). 실행: npm run probe:cash
//
// 2026-10-06 15:32 스크리닝 메시지에 "가용 0원" 이 찍혔는데 계좌에는 예수금이 있었습니다.
// 원인을 추측하지 않으려고, 우리가 쓰는 값(ord_psbl_cash)과 다른 현금 필드, 주문구분별 값,
// 최근 스크리닝 로그를 한 화면에 모읍니다. 계좌번호·토큰은 찍지 않습니다.
import { closeDb, db } from "../src/lib/db.ts";
import { kisRequest } from "../src/lib/kis/client.ts";
import { getConfig } from "../src/lib/config.ts";
import { KisBroker } from "../src/lib/broker/kis.ts";

const c = getConfig();
const acct = { CANO: c.accountNo, ACNT_PRDT_CD: c.accountProduct };
const won = (v) => (v === undefined ? "-" : `${Number(v).toLocaleString("ko-KR")}원`);
const now = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "medium" }).format(new Date());

try {
  console.log(`조회 시각 ${now} (KST) · 모드 ${c.mode}\n`);

  console.log("[1] 잔고조회 output2 의 현금 필드 (inquire-balance)");
  const bal = await kisRequest({
    method: "GET", path: "/uapi/domestic-stock/v1/trading/inquire-balance", trId: c.mode === "real" ? "TTTC8434R" : "VTTC8434R",
    query: { ...acct, AFHR_FLPR_YN: "N", OFL_YN: "", INQR_DVSN: "02", UNPR_DVSN: "01", FUND_STTL_ICLD_YN: "N",
      FNCG_AMT_AUTO_RDPT_YN: "N", PRCS_DVSN: "00", CTX_AREA_FK100: "", CTX_AREA_NK100: "" },
  });
  const o2 = bal.body.output2?.[0] ?? {};
  for (const [k, label] of [["dnca_tot_amt", "예수금총금액"], ["nxdy_excc_amt", "익일정산금액(D+1)"], ["prvs_rcdl_excc_amt", "가수도정산금액(D+2)"],
    ["thdt_buy_amt", "금일매수금액"], ["thdt_sll_amt", "금일매도금액"], ["scts_evlu_amt", "유가평가금액"], ["tot_evlu_amt", "총평가금액"]]) {
    console.log(`  ${label.padEnd(16)} ${k.padEnd(20)} ${won(o2[k])}`);
  }
  console.log(`  보유 종목 ${(bal.body.output1 ?? []).filter((r) => Number(r.hldg_qty) > 0).length}개`);

  console.log("\n[2] 매수가능조회 (inquire-psbl-order) — 우리가 쓰는 값은 ord_psbl_cash");
  for (const [dvsn, label, unpr] of [["01", "시장가", "0"], ["00", "지정가", "50000"], ["06", "장후 시간외", "0"]]) {
    try {
      const r = await kisRequest({
        method: "GET", path: "/uapi/domestic-stock/v1/trading/inquire-psbl-order", trId: c.mode === "real" ? "TTTC8908R" : "VTTC8908R",
        query: { ...acct, PDNO: "005930", ORD_UNPR: unpr, ORD_DVSN: dvsn, CMA_EVLU_AMT_ICLD_YN: "N", OVRS_ICLD_YN: "N" },
      });
      const o = r.body.output ?? {};
      console.log(`  ${dvsn} ${label.padEnd(8)} ord_psbl_cash ${won(o.ord_psbl_cash)} · nrcvb_buy_amt ${won(o.nrcvb_buy_amt)} · max_buy_amt ${won(o.max_buy_amt)}`);
    } catch (e) {
      console.log(`  ${dvsn} ${label.padEnd(8)} 실패 — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  console.log("\n[3] 최근 3일 스크리닝·매수·매도 로그");
  const logs = await db()`
    select created_at, trigger, status, message from run_logs
    where created_at > now() - interval '3 days' and trigger in ('cron_screen', 'cron_buy', 'cron_exit')
    order by created_at
  `;
  for (const l of logs) {
    const t = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(l.created_at);
    console.log(`  ${t} ${l.trigger.padEnd(12)} ${l.status.padEnd(6)} ${String(l.message).slice(0, 140)}`);
  }

  console.log("\n[4] 봇 주문 기록 (orders, 2026-09-28 이후)");
  const orders = await db()`
    select krx_day::text as day, symbol, side, qty, ref_price, status, dry_run, filled_qty, filled_price, error, created_at
    from orders where krx_day >= '2026-09-28' order by created_at
  `;
  if (orders.length === 0) console.log("  없음");
  for (const o of orders) {
    const t = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(o.created_at);
    console.log(`  ${o.day} ${t} ${o.side.padEnd(4)} ${o.symbol} ${String(o.qty).padStart(4)}주 ${o.status.padEnd(9)}${o.dry_run ? " dry" : ""} 체결 ${o.filled_qty ?? "-"}주 @ ${o.filled_price ?? "-"}${o.error ? ` · ${String(o.error).slice(0, 80)}` : ""}`);
  }

  console.log("\n[5] 증권사 체결 내역 (2026-09-28 ~ 오늘, 봇·수동 모두)");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const fills = await new KisBroker().getFills("2026-09-28", today);
  if (fills.length === 0) console.log("  없음");
  for (const f of fills) console.log(`  ${f.day} ${f.side.padEnd(4)} ${f.symbol} ${f.name.slice(0, 10).padEnd(10)} ${String(f.qty).padStart(4)}주 @ ${won(f.price)} = ${won(f.amount)}`);

  console.log("\n[6] 승인 상태 (approvals, 최근 7건)");
  const ap = await db()`select krx_day::text as day, status, jsonb_array_length(candidates) as n, approved, decided_at from approvals order by krx_day desc limit 7`;
  for (const a of ap) console.log(`  ${a.day} ${a.status.padEnd(9)} 후보 ${a.n} · 승인 ${a.approved ? JSON.stringify(a.approved) : "-"}`);
} finally {
  await closeDb();
}
