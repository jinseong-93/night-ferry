// KIS Open API 저수준 클라이언트. 토큰 캐시와 호출 간격 제어를 담당합니다.
import { getConfig, type KisMode } from "@/lib/config";
import { db } from "@/lib/db";

const BASE_URL: Record<KisMode, string> = {
  real: "https://openapi.koreainvestment.com:9443",
  paper: "https://openapivts.koreainvestment.com:29443",
};

export class KisError extends Error {
  constructor(
    message: string,
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = "KisError";
  }
}

// 모의투자는 초당 호출 한도가 낮아서 호출 사이에 간격을 둡니다.
// 주의: 모듈 전역이라 같은 서버리스 인스턴스 안에서만 동작합니다.
// 스크리닝처럼 연속 호출이 많은 구간은 한 요청 안에서 순차로 돌리세요.
let lastCallAt = 0;
async function throttle(mode: KisMode) {
  const gap = mode === "paper" ? 550 : 80;
  const wait = lastCallAt + gap - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}

/**
 * 접근토큰 조회. DB에 캐시된 토큰이 10분 이상 남아 있으면 재사용합니다.
 * KIS는 토큰 발급을 1분에 1회로 제한하고, 잦은 재발급에 제재가 있을 수 있습니다.
 * 서버리스는 인스턴스가 매번 새로 뜨므로 메모리 캐시로는 부족합니다.
 */
export async function getAccessToken(): Promise<string> {
  const c = getConfig();
  const sql = db();
  const rows = (await sql`
    select access_token, expires_at from kis_token where mode = ${c.mode}
  `) as { access_token: string; expires_at: string }[];

  const cached = rows[0];
  if (cached) {
    const remaining = new Date(cached.expires_at).getTime() - Date.now();
    if (remaining > 10 * 60 * 1000) return cached.access_token;
  }

  await throttle(c.mode);
  const res = await fetch(`${BASE_URL[c.mode]}/oauth2/tokenP`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      appkey: c.appKey,
      appsecret: c.appSecret,
    }),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new KisError(`토큰 발급 실패: ${data.error_description ?? res.status}`, data);
  }

  const expiresAt = new Date(Date.now() + (Number(data.expires_in) || 86_400) * 1000);
  await sql`
    insert into kis_token (mode, access_token, expires_at)
    values (${c.mode}, ${data.access_token}, ${expiresAt.toISOString()})
    on conflict (mode) do update
      set access_token = excluded.access_token,
          expires_at   = excluded.expires_at,
          updated_at   = now()
  `;
  return data.access_token;
}

type KisResponse = { rt_cd: string; msg_cd?: string; msg1?: string; [k: string]: unknown };

/**
 * KIS API 호출.
 * 주의: KIS는 실패를 HTTP 200 본문에 담아 보냅니다. rt_cd === "0" 이 성공입니다.
 *
 * 연속조회(페이지네이션)가 있는 API는 요청에 trCont 를 넣고,
 * 응답의 trCont 가 "M" 또는 "F" 면 다음 페이지가 있습니다.
 */
export async function kisRequest<T extends KisResponse>(opts: {
  method: "GET" | "POST";
  path: string;
  trId: string;
  query?: Record<string, string>;
  body?: Record<string, string>;
  /** 연속조회 시 "N". 첫 호출은 비웁니다. */
  trCont?: string;
}): Promise<{ body: T; trCont: string }> {
  const c = getConfig();
  const token = await getAccessToken();
  const url = new URL(BASE_URL[c.mode] + opts.path);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) url.searchParams.set(k, v);
  }

  const init: RequestInit = {
    method: opts.method,
    headers: {
      "content-type": "application/json; charset=utf-8",
      authorization: `Bearer ${token}`,
      appkey: c.appKey,
      appsecret: c.appSecret,
      tr_id: opts.trId,
      custtype: "P",
      ...(opts.trCont ? { tr_cont: opts.trCont } : {}),
    },
    cache: "no-store",
  };
  // GET 에는 본문을 붙이지 않습니다.
  if (opts.method === "POST" && opts.body) init.body = JSON.stringify(opts.body);

  await throttle(c.mode);
  const res = await fetch(url, init);

  const data = (await res.json().catch(() => ({ rt_cd: "-1", msg1: "응답 파싱 실패" }))) as T;
  if (!res.ok || data.rt_cd !== "0") {
    throw new KisError(
      `KIS ${opts.trId} 실패: [${data.msg_cd ?? res.status}] ${data.msg1 ?? "알 수 없는 오류"}`,
      data,
    );
  }
  return { body: data, trCont: res.headers.get("tr_cont") ?? "" };
}
