// 테마 스윙 08:00 분석에 넣을 자료를 모읍니다. 미국 지수·최근 기사·호재 공시·거래대금 상위·보유 종목·종목 정보.
//
// 하나가 실패해도 나머지로 분석합니다. 빠진 자료는 프롬프트에 "받지 못함"으로 들어가고 로그에 남습니다.
import { db } from "@/lib/db";
import { getSwingConfig } from "@/lib/config";
import { kisRequest } from "@/lib/kis/client";
import { masterExcluded } from "@/modules/backtest/store";
import { fetchDailyPrices } from "@/modules/backtest/prices";
import { classifyReason } from "@/modules/briefing/reason";
import { fetchNews } from "@/modules/briefing/naver";
import { addDays, toCompact } from "@/modules/calendar/date";
import { loadEvents } from "@/modules/calendar/store";
import { fetchTradeValueRank } from "@/modules/screener/kisAdapter";
import type { BriefInput } from "@/modules/swing/analyze";
import type { Facts } from "@/modules/swing/plan";

/** probe(2026-10-07)로 응답을 확인한 코드. 앞에 점이 붙은 코드는 빈 응답이었습니다. */
const US_INDICES = [".DJI", "SPX", "COMP", "NDX", "SOX", "VIX"] as const;

/** 시장 전체 흐름을 잡는 검색어. 종목명 검색이 아니라 시황·테마 기사를 모읍니다. */
const NEWS_QUERIES = ["특징주", "관련주", "수혜주", "테마주", "증시 전망", "코스닥 상승"] as const;
const MAX_NEWS = 60;
const MAX_DISCLOSURES = 40;
const MAX_MOVERS = 30;

type ChartRow = { stck_bsop_date?: string; ovrs_nmix_prpr?: string };
type ChartResponse = { rt_cd: string; output1?: { hts_kor_isnm?: string }; output2?: ChartRow[] };

/**
 * 간밤 미국 지수. 일봉 마지막 두 개로 종가와 등락률을 냅니다.
 * 현재가 필드는 다우(.DJI)에서 0 이 와서 쓰지 않습니다(probe 2026-10-07).
 */
export async function fetchUsIndices(today: string): Promise<BriefInput["us"]> {
  const account = getSwingConfig();
  const out: BriefInput["us"][number][] = [];
  for (const code of US_INDICES) {
    const r = await kisRequest<ChartResponse>({
      method: "GET", path: "/uapi/overseas-price/v1/quotations/inquire-daily-chartprice", trId: "FHKST03030100", account,
      query: {
        FID_COND_MRKT_DIV_CODE: "N", FID_INPUT_ISCD: code,
        FID_INPUT_DATE_1: toCompact(addDays(today, -10)), FID_INPUT_DATE_2: toCompact(today), FID_PERIOD_DIV_CODE: "D",
      },
    });
    const rows = (r.body.output2 ?? []).filter((x) => Number(x.ovrs_nmix_prpr) > 0);
    const last = rows[0];
    if (!last?.stck_bsop_date) continue;
    const close = Number(last.ovrs_nmix_prpr);
    const prev = Number(rows[1]?.ovrs_nmix_prpr);
    const d = last.stck_bsop_date;
    out.push({
      name: r.body.output1?.hts_kor_isnm || code,
      close,
      changeRate: prev > 0 ? close / prev - 1 : null,
      day: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
    });
  }
  return out;
}

/** 최근 3일 시황·테마 기사. 링크로 중복을 지우고 최신순으로 자릅니다. */
export async function fetchMarketNews(today: string): Promise<{ title: string; description: string; day: string; link: string }[]> {
  const seen = new Set<string>();
  const all: { title: string; description: string; day: string; link: string }[] = [];
  for (const q of NEWS_QUERIES) {
    for (const n of await fetchNews(q, today, { fromDay: addDays(today, -3), display: 50 })) {
      const key = n.link || n.title;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ title: n.title, description: n.description.slice(0, 160), day: n.day, link: n.link });
    }
  }
  return all.sort((a, b) => b.day.localeCompare(a.day)).slice(0, MAX_NEWS);
}

/** 최근 3일 공시 중 키워드 분류가 "호재"인 제목만. 운영 DB 에 15:32 마다 쌓이는 것을 읽습니다. */
export async function loadGoodDisclosures(today: string): Promise<BriefInput["disclosures"]> {
  const sql = db();
  const rows = await sql<{ d: string; code: string; name: string; title: string }[]>`
    select to_char(x.rcept_dt, 'YYYY-MM-DD') as d, x.stock_code as code, s.name, x.report_nm as title
    from disclosures x join stocks s on s.code = x.stock_code
    where x.rcept_dt between ${addDays(today, -3)} and ${today}
    order by x.rcept_dt desc
  `;
  return rows
    .filter((r) => classifyReason([r.title]).kind === "호재")
    .slice(0, MAX_DISCLOSURES)
    .map((r) => ({ name: r.name, symbol: r.code, title: r.title, day: r.d }));
}

/** 거래대금 상위. 장 시작 전에 부르므로 직전 거래일 값입니다. */
export async function fetchMovers(): Promise<BriefInput["movers"]> {
  const ranked = await fetchTradeValueRank();
  return ranked.slice(0, MAX_MOVERS).map((r) => ({
    name: r.name, symbol: r.code, close: r.close, changeRate: r.changeRate, tradeValue: r.tradeValue,
  }));
}

/**
 * LLM 이 고른 종목의 정보. 마스터(이름·시총·제외)와 직전 거래일 일봉(종가·거래대금).
 * 마스터에 없는 코드는 결과에 넣지 않습니다 — plan 이 "지어낸 코드"로 버립니다.
 */
export async function loadFacts(symbols: readonly string[], today: string): Promise<Map<string, Facts>> {
  const out = new Map<string, Facts>();
  const codes = [...new Set(symbols)].filter((s) => /^\d{6}$/.test(s));
  if (codes.length === 0) return out;
  const sql = db();
  const rows = await sql<{ code: string; name: string; market_cap: string | number | null; excluded: boolean }[]>`
    select code, name, market_cap, ${masterExcluded(sql)} as excluded from stocks where code in ${sql(codes)}
  `;
  for (const r of rows) {
    // 오늘 이전의 마지막 일봉. 장 시작 전이라 오늘 봉은 없거나 미완성입니다.
    const bars = (await fetchDailyPrices(r.code, addDays(today, -10), addDays(today, -1))).filter((b) => b.tradeDay < today);
    const last = bars.sort((a, b) => b.tradeDay.localeCompare(a.tradeDay))[0];
    out.set(r.code, {
      symbol: r.code,
      name: r.name,
      excludedByMaster: r.excluded,
      marketCap: r.market_cap === null ? null : Number(r.market_cap),
      prevClose: last?.close ?? 0,
      prevTradeValue: last ? last.tradeValue : null,
    });
  }
  return out;
}

/**
 * 앞으로 7일 일정. 월요일 실적일 갱신(웹 검색)과 매크로 시드가 쌓은 market_events 를 읽습니다. 추가 API 호출 없음.
 * 판단 재료로만 넣습니다. 테마 스윙은 일정으로 매수를 막지 않습니다(D1 의 D4 와 다름).
 */
export async function loadUpcomingEvents(today: string): Promise<BriefInput["events"]> {
  const fmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  return (await loadEvents(today, addDays(today, 7))).map((e) => ({
    name: e.name, kst: fmt.format(e.at), importance: e.importance, sectors: e.relatedSectors ?? [],
  }));
}
