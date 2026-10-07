// 환경변수 파싱. 기본값은 항상 안전한 쪽(주문이 나가지 않는 쪽)으로 떨어집니다.

export type KisMode = "paper" | "real";

/**
 * 환경변수는 반드시 이 함수로 읽습니다. `process.env.FOO` 로 쓰지 마세요.
 *
 * Next.js 는 빌드할 때 `process.env.FOO` 를 그 시점의 값으로 치환합니다.
 * 잠금 값이 번들에 박히면 나중에 Vercel 에서 DRY_RUN 을 true 로 되돌려도
 * 빌드 캐시가 재사용되는 한 계속 false 로 동작합니다. 멈추려고 껐는데
 * 주문이 계속 나가는 상황이라, 안전 규칙 5 와 정면으로 어긋납니다.
 * 대괄호 접근은 치환 대상이 아니라 요청 시점에 실제 값을 읽습니다.
 */
const env = (name: string): string | undefined => process.env[name];

function required(name: string): string {
  const v = env(name);
  if (!v) throw new Error(`환경변수 ${name} 가 설정되지 않았습니다.`);
  return v;
}

function num(name: string, fallback: number): number {
  const v = env(name);
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`환경변수 ${name} 는 숫자여야 합니다: ${v}`);
  return n;
}

export function getConfig() {
  const mode = (env("KIS_MODE") ?? "paper") as KisMode;
  if (mode !== "paper" && mode !== "real") {
    throw new Error(`KIS_MODE 는 paper 또는 real 이어야 합니다: ${mode}`);
  }
  // 명시적으로 "false" 일 때만 꺼집니다. 오타나 미설정은 켜진 것으로 봅니다.
  const dryRun = env("DRY_RUN") !== "false";
  const realTradingUnlocked = env("ALLOW_REAL_TRADING") === "yes";

  return {
    mode,
    dryRun,
    realTradingUnlocked,
    appKey: required("KIS_APP_KEY"),
    appSecret: required("KIS_APP_SECRET"),
    accountNo: required("KIS_ACCOUNT_NO"),
    accountProduct: env("KIS_ACCOUNT_PRODUCT") ?? "01",
    /** 토큰 캐시 키(`kis_token.mode`). D1 은 예전처럼 모드 이름 그대로입니다. */
    tokenKey: mode as string,
    maxOrderKrw: num("MAX_ORDER_KRW", 330_000),
    maxOrdersPerDay: num("MAX_ORDERS_PER_DAY", 6),
  };
}

export type Config = ReturnType<typeof getConfig>;

/** KIS 에 붙는 데 필요한 것. D1 계좌와 테마 스윙 계좌가 같은 모양을 씁니다. */
export type KisAccount = Pick<Config, "mode" | "appKey" | "appSecret" | "accountNo" | "accountProduct" | "tokenKey">;

/**
 * 테마 스윙 계좌(docs/THEME_PLAN.md). D1 과 계좌·앱키·잠금이 전부 따로입니다.
 *
 * 실전 키만 발급받아서 모드는 real 고정입니다. 잠금은 D1 과 같은 규칙으로 따로 둡니다.
 * 테마 쪽 잠금을 풀어도 D1 잠금에는 영향이 없고, 그 반대도 마찬가지입니다.
 * 토큰 캐시 키를 따로 둡니다. 같은 키(`real`)를 쓰면 서로의 토큰을 덮어씁니다.
 */
export function getSwingConfig() {
  return {
    mode: "real" as KisMode,
    dryRun: env("SWING_DRY_RUN") !== "false",
    realTradingUnlocked: env("SWING_ALLOW_REAL_TRADING") === "yes",
    appKey: required("KIS_SWING_APP_KEY"),
    appSecret: required("KIS_SWING_APP_SECRET"),
    accountNo: required("KIS_SWING_ACCOUNT_NO"),
    accountProduct: env("KIS_SWING_ACCOUNT_PRODUCT") ?? "01",
    tokenKey: "swing-real",
  };
}

export type SwingConfig = ReturnType<typeof getSwingConfig>;

/**
 * 실제로 증권사에 주문을 보내도 되는 상태인지.
 * 막힌 이유(why)를 함께 돌려줍니다. 텔레그램 알림에 그대로 실을 수 있게 하기 위해서입니다.
 */
export function canSendOrders(c: Pick<Config, "dryRun" | "mode" | "realTradingUnlocked">): {
  ok: boolean;
  why?: string;
} {
  if (c.dryRun) return { ok: false, why: "DRY_RUN=true (기록만 남김)" };
  if (c.mode === "real" && !c.realTradingUnlocked) {
    return { ok: false, why: "실전 모드이지만 ALLOW_REAL_TRADING=yes 가 아님" };
  }
  return { ok: true };
}
