// 테마 스윙 하루 기록을 한 화면에 모읍니다(조회만, 주문 없음). 실행: npm run probe:swing-day [-- YYYY-MM-DD]
//
// "승인했는데 매수가 안 됐다"를 추측하지 않고 보려고 만들었습니다(2026-10-13).
// 정지 상태 · 그날 추천과 응답 · 보유 · 주문 기록 · 장중 관리 로그 · 추천 종목의 실제 일봉(전일 종가·당일 시가)을 차례로 찍습니다.
// 잠금(SWING_DRY_RUN·SWING_ALLOW_REAL_TRADING)은 Vercel 값이라 여기서 보이지 않습니다 — /api/health 의 locks 를 보세요.
import { closeDb, db } from "../src/lib/db.ts";
import { kstDate } from "../src/lib/market.ts";
import { addDays } from "../src/modules/calendar/date.ts";
import { fetchDailyPrices } from "../src/modules/backtest/prices.ts";

const day = process.argv[2] ?? kstDate();
const t = (d) => (d ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(d) : "-");
const won = (v) => (v === null || v === undefined ? "-" : Number(v).toLocaleString("ko-KR"));

try {
  const sql = db();
  console.log(`테마 스윙 ${day}\n`);

  const [s] = await sql`select paused, paused_reason, updated_at from swing_settings where id = 1`;
  console.log(`[1] 정지 상태: ${s ? (s.paused ? `정지 중 — ${s.paused_reason} (${t(s.updated_at)} 에 바뀜)` : "켜짐") : "swing_settings 없음"}`);

  const [b] = await sql`select status, created_at, message_id from swing_briefs where krx_day = ${day}`;
  console.log(`\n[2] 08:02 분석: ${b ? `${b.status} · ${t(b.created_at)} · 메시지 ${b.message_id ?? "-"}` : "없음"}`);

  const picks = await sql`select id, symbol, name, buy_high, stop, target, qty, response, responded_at, created_at from swing_picks where krx_day = ${day} order by id`;
  console.log(`\n[3] 추천 ${picks.length}건`);
  for (const p of picks) {
    console.log(`  #${p.id} ${p.name} (${p.symbol}) 매수≤${won(p.buy_high)} × ${p.qty}주 · 손절 ${won(p.stop)} · 목표 ${won(p.target)} · 응답 ${p.response}${p.responded_at ? ` @ ${t(p.responded_at)}` : ""}`);
  }

  const pos = await sql`select s.id, s.pick_id, s.symbol, s.status, s.qty, s.buy_price, s.buy_order_no, s.created_at from swing_positions s join swing_picks p on p.id = s.pick_id where p.krx_day = ${day} order by s.id`;
  console.log(`\n[4] 보유 기록 ${pos.length}건`);
  for (const p of pos) console.log(`  포지션 #${p.id} (추천 #${p.pick_id}) ${p.symbol} ${p.status} · ${p.qty}주 · 체결가 ${won(p.buy_price)} · 주문번호 ${p.buy_order_no ?? "-"} · ${t(p.created_at)}`);

  const orders = await sql`select created_at, symbol, kind, qty, price, cond_price, status, dry_run, broker_order_no, error from swing_orders where krx_day = ${day} order by created_at`;
  console.log(`\n[5] 주문 기록 ${orders.length}건`);
  for (const o of orders) console.log(`  ${t(o.created_at)} ${o.symbol} ${o.kind} ${won(o.price)} × ${o.qty} · ${o.status}${o.dry_run ? " (모의)" : ""} · 주문번호 ${o.broker_order_no ?? "-"}${o.error ? ` · 오류: ${o.error}` : ""}`);

  const logs = await sql`select created_at, trigger, status, message from run_logs where trigger in ('swing_tick', 'swing_brief') and created_at >= ${day}::date - interval '9 hours' and created_at < ${day}::date + interval '15 hours' order by created_at`;
  console.log(`\n[6] 장중 관리·분석 로그 ${logs.length}건 (할 일 없던 회차는 남지 않습니다)`);
  for (const l of logs) console.log(`  ${t(l.created_at)} ${l.trigger} ${l.status}: ${l.message.slice(0, 200)}`);

  console.log(`\n[7] 추천 종목 실제 일봉 (전일 종가 → 당일 시가·고가·저가·종가)`);
  for (const p of picks) {
    try {
      const bars = (await fetchDailyPrices(p.symbol, addDays(day, -7), day)).sort((a, c) => a.tradeDay.localeCompare(c.tradeDay));
      const prev = bars.filter((x) => x.tradeDay < day).at(-1);
      const cur = bars.find((x) => x.tradeDay === day);
      const gap = prev && cur ? ` · 시가 갭 ${(((cur.open / prev.close) - 1) * 100).toFixed(1)}%` : "";
      console.log(`  ${p.name}: 전일(${prev?.tradeDay ?? "-"}) 종가 ${won(prev?.close)} → 당일 시 ${won(cur?.open)} 고 ${won(cur?.high)} 저 ${won(cur?.low)} 종 ${won(cur?.close)}${gap}`);
      if (cur) console.log(`    매수 상한 ${won(p.buy_high)} ${cur.low <= p.buy_high ? "— 장중 저가가 상한 이하로 내려옴(체결 가능했음)" : "— 하루 종일 상한 위(지정가 체결 불가)"}`);
    } catch (e) {
      console.log(`  ${p.name}: 일봉 조회 실패 ${e instanceof Error ? e.message : e}`);
    }
  }
} finally {
  await closeDb();
}
