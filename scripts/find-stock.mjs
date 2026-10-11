// 테마 키워드와 가격대로 종목을 찾습니다(조회만, 주문 없음). 실행: npm run find:stock -- 발열 1300 1600
//
// 1) 최근 2주 네이버 뉴스에서 "<키워드> 관련주/테마/수혜주" 기사에 이름이 나온 종목
// 2) 마스터의 시가총액÷상장주식수로 가격대를 대충 거른 뒤, KIS 일봉으로 지난 1주 종가를 확인한 종목
// 3) 2)의 종목마다 "종목명 + 키워드" 로 최근 30일 기사를 찾아, 기사가 있는 종목
// 1)에서 가격대에 드는 종목에 ★ 를 붙입니다. 2)는 개수만 보여 주고, 실제 후보는 3)에 나옵니다.
import { closeDb, db } from "../src/lib/db.ts";
import { kstDate } from "../src/lib/market.ts";
import { addDays } from "../src/modules/calendar/date.ts";
import { fetchNews } from "../src/modules/briefing/naver.ts";
import { fetchDailyPrices } from "../src/modules/backtest/prices.ts";

// 숫자가 아닌 인자는 전부 키워드로 붙입니다. "HBM 방열" 을 따옴표 없이 써도 됩니다.
const args = process.argv.slice(2);
const nums = args.filter((a) => /^\d+$/.test(a)).map(Number);
const kw = args.filter((a) => !/^\d+$/.test(a)).join(" ") || "발열";
const [min = 1300, max = 1600] = nums;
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
  // 3) 가격대 안 종목마다 "종목명 + 키워드" 로 최근 30일 기사를 찾습니다. 종목명과 키워드(여러 단어면 그중 하나)가 같이 들어간 기사만 셉니다.
  const words = kw.split(/\s+/);
  for (const f of found) {
    try {
      const items = await fetchNews(`${f.s.name} ${kw}`, today, { fromDay: addDays(today, -30), display: 30 });
      f.news = items.filter((n) => {
        const t = `${n.title} ${n.description}`;
        return t.includes(f.s.name) && words.some((w) => t.includes(w));
      });
    } catch {
      f.news = null;
    }
  }
  const withNews = found.filter((f) => f.news?.length).sort((a, b) => b.news.length - a.news.length);
  console.log(`  총 ${found.length}개\n\n[3] 위 ${found.length}개 중 최근 30일 "${kw}" 기사에 함께 나온 종목`);
  if (withNews.length === 0) console.log("  없음");
  for (const { s, cs, news } of withNews) {
    console.log(`  ${s.name} (${s.code} ${s.market}) 기사 ${news.length}건 · ${fmt(cs)}`);
    for (const n of news.slice(0, 2)) console.log(`      ${n.day} ${n.title}`);
  }
} finally {
  await closeDb();
}
