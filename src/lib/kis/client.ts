// KIS Open API 저수준 클라이언트. 토큰 캐시와 호출 간격 제어를 담당합니다.
import { getConfig, type KisAccount, type KisMode } from "@/lib/config";
import { db } from "@/lib/db";

const BASE_URL: Record<KisMode, string> = {
  real: "https://openapi.koreainvestment.com:9443",
  paper: "https://openapivts.koreainvestment.com:29443",
};

export class KisError extends Error {
  // 파라미터 프로퍼티(constructor(public x)) 는 node 의 타입 제거 실행 모드에서
  // 지원되지 않습니다. 필드를 따로 선언해 대입합니다.
  readonly detail: unknown;

  constructor(message: string, detail?: unknown) {
    super(message);
    this.name = "KisError";
    this.detail = detail;
  }
}

// 호출 사이에 간격을 둡니다. 모의투자는 한도가 더 낮습니다.
// 실전 250ms(=4회/초)는 공식 한도(20회/초)보다 보수적인데, 실제로는
// 그보다 먼저 EGW00201 이 나는 API 가 있어서 여유를 뒀습니다.
//
// 주의: 모듈 전역이라 같은 서버리스 인스턴스 안에서만 동작합니다.
// 스크리닝처럼 연속 호출이 많은 구간은 한 요청 안에서 순차로 돌리세요.
let lastCallAt = 0;
async function throttle(mode: KisMode) {
  const gap = mode === "paper" ? 550 : 250;
  const wait = lastCallAt + gap - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 초당 거래건수 초과. 잠시 쉬면 풀리므로 재시도 대상입니다. */
const RATE_LIMIT_CODE = "EGW00201";

/** 재시도 대기 시간(ms). 짧게 시작해 늘립니다. */
const BACKOFF_MS = [300, 800, 2000, 4000] as const;

/** 초당 한도에 걸려 재시도한 횟수. 수집 배치에서 간격 조정 판단에 씁니다. */
let rateLimitHits = 0;
export function getRateLimitHits(): number {
  return rateLimitHits;
}

/**
 * 접근토큰 조회. DB에 캐시된 토큰이 10분 이상 남아 있으면 재사용합니다.
 * KIS는 토큰 발급을 1분에 1회로 제한하고, 잦은 재발급에 제재가 있을 수 있습니다.
 * 서버리스는 인스턴스가 매번 새로 뜨므로 메모리 캐시로는 부족합니다.
 */
async function getAccessToken(c: KisAccount): Promise<string> {
  const sql = db();
  // 캐시 키는 계좌별입니다. 컬럼 이름이 mode 인 것은 계좌가 하나이던 때의 흔적입니다.
  const rows = await sql<{ access_token: string; expires_at: string }[]>`
    select access_token, expires_at from kis_token where mode = ${c.tokenKey}
  `;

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
    values (${c.tokenKey}, ${data.access_token}, ${expiresAt.toISOString()})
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
  /** 초당 한도(EGW00201)에 걸렸을 때 재시도 횟수. */
  retries?: number;
  /** 어느 계좌로 붙을지. 생략하면 D1 계좌(getConfig)입니다. */
  account?: KisAccount;
}): Promise<{ body: T; trCont: string }> {
  const maxRetries = opts.retries ?? 4;
  for (let attempt = 0; ; attempt++) {
    try {
      return await kisRequestOnce<T>(opts);
    } catch (e) {
      const rateLimited = e instanceof KisError && String(e.message).includes(RATE_LIMIT_CODE);
      if (!rateLimited || attempt >= maxRetries) throw e;
      rateLimitHits++;
      // 첫 재시도를 짧게 잡습니다. KIS 의 초당 한도는 1초 미만 창으로 보여
      // 300ms 만 쉬어도 대개 풀립니다. 1초부터 시작하면 대기가 수집 시간의
      // 절반을 넘게 잡아먹습니다. 안 풀리면 800ms, 2s, 4s 로 늘립니다.
      await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!);
    }
  }
}

async function kisRequestOnce<T extends KisResponse>(opts: {
  method: "GET" | "POST";
  path: string;
  trId: string;
  query?: Record<string, string>;
  body?: Record<string, string>;
  trCont?: string;
  account?: KisAccount;
}): Promise<{ body: T; trCont: string }> {
  const c = opts.account ?? getConfig();
  const token = await getAccessToken(c);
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
