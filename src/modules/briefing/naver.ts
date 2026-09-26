// 네이버 뉴스 검색. 종목이 왜 올랐는지 찾을 재료를 모읍니다.
//
// 공시로는 안 잡히는 이유가 많습니다. 정책 수혜, 테마 확산, 해외 동종기업
// 급등 같은 것들입니다. 백테스트에서 호재 공시가 하루 0.59건뿐이었던 이유이고,
// 뉴스가 필요한 이유입니다.
//
// ⚠️ 여기서 가져온 문자열은 전부 **신뢰할 수 없는 외부 입력**입니다.
//    LLM 프롬프트에 들어가므로 프롬프트 인젝션을 전제해야 합니다.
//    판단은 LLM 이 아니라 trading 모듈의 규칙이 합니다(CLAUDE.md 안전 규칙 1).
const API = "https://openapi.naver.com/v1/search/news.json";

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

/**
 * 한 종목의 당일 뉴스를 받습니다.
 *
 * 최신순으로 받아 당일 것만 남깁니다. 전날 기사가 섞이면 "오늘 오른 이유"가
 * 아니라 "어제 있었던 일"을 근거로 삼게 됩니다.
 */
export async function fetchNews(
  name: string,
  day: string,
  opts: { display?: number } = {},
): Promise<NewsItem[]> {
  const id = process.env["NAVER_CLIENT_ID"];
  const secret = process.env["NAVER_CLIENT_SECRET"];
  if (!id || !secret) throw new Error("NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 환경변수가 설정되지 않았습니다.");

  const url = new URL(API);
  url.searchParams.set("query", name);
  url.searchParams.set("display", String(opts.display ?? 30));
  url.searchParams.set("sort", "date");

  const res = await fetch(url, {
    headers: { "X-Naver-Client-Id": id, "X-Naver-Client-Secret": secret },
    cache: "no-store",
  });
  if (!res.ok) throw new NaverError(res.status, await res.text());

  const data = (await res.json()) as { items?: RawItem[] };
  const out: NewsItem[] = [];
  for (const it of data.items ?? []) {
    if (!it.title || !it.pubDate) continue;
    if (toKstDay(it.pubDate) !== day) continue;
    out.push({
      title: clean(it.title),
      description: clean(it.description ?? ""),
      link: it.originallink || it.link || "",
      day,
    });
  }
  return out;
}
