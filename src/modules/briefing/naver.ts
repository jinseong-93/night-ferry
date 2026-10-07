// 네이버 뉴스 검색. 종목이 왜 올랐는지 찾을 재료를 모읍니다.
//
// 공시로는 안 잡히는 이유가 많습니다. 정책 수혜, 테마 확산, 해외 동종기업
// 급등 같은 것들입니다. 백테스트에서 호재 공시가 하루 0.59건뿐이었던 이유이고,
// 뉴스가 필요한 이유입니다.
//
// ★ NAVER API HUB(네이버클라우드)를 씁니다. developers.naver.com 은
//   2026-07-31 부터 검색 API 신규 신청을 받지 않습니다. 기존 개발자센터 키는
//   2027-06-30 에 막히므로 새로 만들 수 없고, 이관된 쪽만 남았습니다.
//   구 엔드포인트(openapi.naver.com)로 부르면 401 "Scope Status Invalid" 입니다.
//   응답 구조는 같고 주소와 인증 헤더만 다릅니다.
//   https://api.ncloud-docs.com/docs/naver-api-hub-search-news
//
// ⚠️ 여기서 가져온 문자열은 전부 **신뢰할 수 없는 외부 입력**입니다.
//    LLM 프롬프트에 들어가므로 프롬프트 인젝션을 전제해야 합니다.
//    판단은 LLM 이 아니라 trading 모듈의 규칙이 합니다(CLAUDE.md 안전 규칙 1).
const API = "https://naverapihub.apigw.ntruss.com/search/v1/news";

export type NewsItem = {
  title: string;
  description: string;
  link: string;
  /** YYYY-MM-DD (KST) */
  day: string;
};

export class NaverError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(`네이버 검색 실패 (${status}): ${message}`);
    this.name = "NaverError";
    this.status = status;
  }
}

type RawItem = {
  title?: string;
  description?: string;
  originallink?: string;
  link?: string;
  pubDate?: string;
};

/**
 * 네이버가 검색어를 <b> 로 감싸고 HTML 엔티티를 그대로 보냅니다.
 * 태그를 남기면 LLM 에 넣을 때 잡음이고, 엔티티는 사람이 읽기 나쁩니다.
 */
export function clean(s: string): string {
  return s
    .replace(/<[^>]*>/g, "")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .trim();
}

/** RFC 1123 형식의 pubDate 를 KST 날짜로 바꿉니다. */
export function toKstDay(pubDate: string): string | null {
  const t = Date.parse(pubDate);
  if (Number.isNaN(t)) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(t));
}

/** 기사 날짜가 받을 범위 안인가. fromDay 가 없으면 day 하루만입니다. */
export function inRange(d: string | null, day: string, fromDay?: string): boolean {
  if (d === null) return false;
  return fromDay ? d >= fromDay && d <= day : d === day;
}

/**
 * 한 종목의 당일 뉴스를 받습니다.
 *
 * 최신순으로 받아 당일 것만 남깁니다. 전날 기사가 섞이면 "오늘 오른 이유"가
 * 아니라 "어제 있었던 일"을 근거로 삼게 됩니다.
 *
 * 그래서 **오늘이 아닌 날짜로 부르면 보통 0건입니다.** 최신 30건 안에
 * 과거 기사가 남아 있을 리 없기 때문입니다. 운영 경로는 항상 당일이라
 * 문제가 없지만, 과거 날짜로 시험하면 "수집이 안 된다"로 오해하기 쉽습니다.
 */
export async function fetchNews(
  name: string,
  day: string,
  opts: {
    display?: number;
    /** 주면 이 날부터 day 까지의 기사를 받습니다(테마 스윙 08:00 분석은 최근 3일). 생략하면 day 하루. */
    fromDay?: string;
  } = {},
): Promise<NewsItem[]> {
  const id = process.env["NAVER_CLIENT_ID"];
  const secret = process.env["NAVER_CLIENT_SECRET"];
  if (!id || !secret) throw new Error("NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 환경변수가 설정되지 않았습니다.");

  const url = new URL(API);
  url.searchParams.set("query", name);
  url.searchParams.set("display", String(opts.display ?? 30));
  url.searchParams.set("sort", "date");
  url.searchParams.set("format", "json");

  const res = await fetch(url, {
    headers: {
      "X-NCP-APIGW-API-KEY-ID": id,
      "X-NCP-APIGW-API-KEY": secret,
    },
    cache: "no-store",
  });
  if (!res.ok) throw new NaverError(res.status, await res.text());

  const data = (await res.json()) as { items?: RawItem[] };
  const out: NewsItem[] = [];
  for (const it of data.items ?? []) {
    if (!it.title || !it.pubDate) continue;
    const d = toKstDay(it.pubDate);
    if (!inRange(d, day, opts.fromDay)) continue;
    out.push({
      title: clean(it.title),
      description: clean(it.description ?? ""),
      link: it.originallink || it.link || "",
      day: d ?? day,
    });
  }
  return out;
}
