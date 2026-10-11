// 테마 키워드와 가격대로 종목을 찾습니다(조회만, 주문 없음). 실행: npm run find:stock -- 발열 1300 1600
//
// 1) 최근 2주 네이버 뉴스에서 "<키워드> 관련주/테마/수혜주" 기사에 이름이 나온 종목
// 2) 마스터의 시가총액÷상장주식수로 가격대를 대충 거른 뒤, KIS 일봉으로 지난 1주 종가를 확인한 종목
// 두 목록을 보여 줍니다. 1)에서 가격대에 드는 종목에 ★ 를 붙입니다.
import { closeDb, db } from "../src/lib/db.ts";
import { kstDate } from "../src/lib/market.ts";
import { addDays } from "../src/modules/calendar/date.ts";
import { fetchNews } from "../src/modules/briefing/naver.ts";
import { fetchDailyPrices } from "../src/modules/backtest/prices.ts";

const [kw = "발열", minArg = "1300", maxArg = "1600"] = process.argv.slice(2);
const min = Number(minArg);
const max = Number(maxArg);
const today = kstDate();
const won = (v) => `${Math.round(v).toLocaleString("ko-KR")}원`;

/** 지난 1주 종가들. 실패하면 null */
async function weekCloses(code) {
  try {
    const bars = await fetchDailyPrices(code, addDays(today, -8), today);
    return bars.sort((a, b) => a.tradeDay.localeCompare(b.tradeDay)).map((b) => ({ d: b.tradeDay.slice(5), c: b.close }));
  } catch {
    return null;
  }
}
const inRange = (cs) => cs?.some((x) => x.c >= min && x.c <= max) ?? false;
const fmt = (cs) => (cs === null ? "시세 조회 실패" : cs.map((x) => `${x.d} ${x.c.toLocaleString("ko-KR")}`).join(" · "));

try {
  const sql = db();
  const stocks = await sql`
    select code, name, market, sector_s, market_cap, listed_shares from stocks
    where group_code = 'ST' and not is_etp and not is_spac and not is_preferred
  `;
  console.log(`키워드 "${kw}" · 가격대 ${won(min)}~${won(max)} · 기준일 ${today}\n`);

  // 1) 뉴스에 이름이 나온 종목
  const texts = [];
  for (const q of [`${kw} 관련주`, `${kw} 테마`, `${kw} 수혜주`, `${kw} 특징주`]) {
    try {
      for (const n of await fetchNews(q, today, { fromDay: addDays(today, -14), display: 100 })) texts.push(`${n.title} ${n.description}`);
    } catch (e) {
      console.log(`  뉴스 "${q}" 실패: ${e instanceof Error ? e.message : e}`);
    }
  }
  const hits = stocks
    .filter((s) => s.name.length >= 2)
    .map((s) => ({ ...s, n: texts.filter((t) => t.includes(s.name)).length }))
    .filter((s) => s.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 30);
  console.log(`[1] 최근 2주 "${kw}" 기사 ${texts.length}건에 이름이 나온 종목 (★ = 지난주 가격대 안)`);
  if (hits.length === 0) console.log("  없음");
  const naive = (s) => (s.market_cap && s.listed_shares ? (Number(s.market_cap) * 1e8) / Number(s.listed_shares) : null);
  const ratios = [];
  for (const s of hits) {
    const cs = await weekCloses(s.code);
    const p = naive(s);
    if (cs?.length && p) ratios.push(cs.at(-1).c / p);
    console.log(`  ${inRange(cs) ? "★" : " "} ${s.name} (${s.code} ${s.market}) 기사 ${s.n}건 · ${fmt(cs)}`);
  }

  // 2) 가격대 안 종목 전체. 마스터 가격은 오래됐을 수 있어 넓게 거른 뒤 일봉으로 확인합니다.
  // 마스터의 상장주식수 단위가 주가 아니라(천 주로 보임) 시총÷주식수가 실제 가격과 다릅니다.
  // 단위를 짐작하지 않고, [1]에서 실제 종가를 받은 종목들의 비율 중앙값으로 맞춥니다. 표본이 없으면 전 종목을 봅니다.
  ratios.sort((a, b) => a - b);
  const k = ratios.length >= 3 ? ratios[Math.floor(ratios.length / 2)] : null;
  const rough = stocks.filter((s) => {
    const p = naive(s);
    if (k === null || p === null) return true;
    return p * k >= min * 0.6 && p * k <= max * 1.6;
  });
  console.log(`\n[2] 지난주 종가가 ${won(min)}~${won(max)} 인 종목 (마스터로 ${rough.length}개 추린 뒤 일봉 확인, 1~2분 걸립니다)`);
  const found = [];
  for (const s of rough) {
    const cs = await weekCloses(s.code);
    if (inRange(cs)) found.push({ s, cs });
  }
  for (const { s, cs } of found.sort((a, b) => a.s.name.localeCompare(b.s.name, "ko"))) {
    console.log(`  ${s.name} (${s.code} ${s.market}) ${s.sector_s ?? ""} · ${fmt(cs)}`);
  }
  console.log(`  총 ${found.length}개`);
} finally {
  await closeDb();
}
