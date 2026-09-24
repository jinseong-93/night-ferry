# 구코드 발췌 — `reference/kis-autotrader/`

> 이전 작업물에서 **가져올 것**과 **고칠 것**을 추출한 문서입니다.
> 원본은 `reference/kis-autotrader/`에 있으나 `.gitignore`로 저장소에서 제외했습니다.
> 새 코드를 쓸 때는 원본 폴더를 뒤지지 말고 이 문서를 보세요. 다 옮기고 나면 이 문서와 원본 폴더를 함께 지웁니다.

원본 스택은 Next.js 15.1.6 / React 19 / TypeScript 5.7 / `@neondatabase/serverless` / npm 입니다. `next build`는 통과했지만 **실제 KIS 서버 호출은 검증되지 않았습니다.**

> 새 프로젝트는 **Next.js 16**입니다. 아래 코드 조각을 옮길 때 Next 관련 API는 16 기준으로 확인하세요. `lib/` 아래 코드는 Next에 의존하지 않아 그대로 씁니다.

---

## A. 그대로 가져올 것

### A1. KIS 토큰 DB 캐시 + 호출 간격 제어

`src/lib/kis/client.ts`. 이 프로젝트에서 가장 값어치 있는 부분입니다.

KIS는 **토큰 발급을 1분에 1회로 제한**하고 잦은 재발급에 제재가 있습니다. 서버리스는 인스턴스가 매번 새로 뜨므로 메모리 캐시가 소용없어, DB에 넣고 만료 10분 전까지 재사용합니다.

```ts
// 남은 유효시간이 10분을 넘으면 DB 캐시를 그대로 씁니다.
if (rows.length > 0) {
  const remaining = new Date(rows[0].expires_at).getTime() - Date.now();
  if (remaining > 10 * 60 * 1000) return rows[0].access_token;
}
// ... 발급 후 upsert
insert into kis_token (mode, access_token, expires_at) values (...)
on conflict (mode) do update set access_token = excluded.access_token, ...
```

호출 간격은 모드별로 다릅니다. 모의투자는 초당 한도가 낮습니다.

```ts
let lastCallAt = 0;
async function throttle(mode: KisMode) {
  const gap = mode === "paper" ? 550 : 80;   // ms
  const wait = lastCallAt + gap - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}
```

> ⚠️ `lastCallAt`은 모듈 전역이라 **같은 서버리스 인스턴스 안에서만** 동작합니다. 스크리닝처럼 수십~수백 회를 연속 호출하는 구간에서는 이것만으로 부족할 수 있습니다. 한 요청 안에서 순차 호출하도록 짜세요.

### A2. KIS 에러는 HTTP 200 본문에 담겨 온다

같은 파일. **이게 KIS API의 가장 큰 함정입니다.** `res.ok`만 보면 실패를 놓칩니다.

```ts
const data = await res.json().catch(() => ({ rt_cd: "-1", msg1: "응답 파싱 실패" }));
if (!res.ok || data.rt_cd !== "0") {
  throw new KisError(`KIS ${opts.trId} 실패: [${data.msg_cd ?? res.status}] ${data.msg1 ?? "알 수 없는 오류"}`, data);
}
```

`rt_cd === "0"`이 성공입니다. 공통 헤더는 `authorization` / `appkey` / `appsecret` / `tr_id` / `custtype: "P"` 입니다.

도메인은 모드별로 갈립니다.

```ts
const BASE_URL = {
  real:  "https://openapi.koreainvestment.com:9443",
  paper: "https://openapivts.koreainvestment.com:29443",
};
```

### A3. 안전한 쪽이 기본값인 설정 파싱

`src/lib/config.ts`. 이 한 줄이 핵심입니다.

```ts
// DRY_RUN 은 명시적으로 "false" 일 때만 꺼집니다.
const dryRun = process.env.DRY_RUN !== "false";
```

환경변수를 빠뜨리거나 오타가 나도 안전한 쪽(주문 안 나감)으로 떨어집니다. `Boolean(process.env.DRY_RUN)`처럼 쓰면 반대가 됩니다.

실전 이중 잠금도 그대로 가져옵니다.

```ts
export function canSendOrders(c: Config): { ok: boolean; why?: string } {
  if (c.dryRun) return { ok: false, why: "DRY_RUN=true (기록만 남김)" };
  if (c.mode === "real" && !c.realTradingUnlocked) {
    return { ok: false, why: "실전 모드이지만 ALLOW_REAL_TRADING=yes 가 아님" };
  }
  return { ok: true };
}
```

`why`를 함께 돌려주는 게 좋습니다. 텔레그램 알림에 "왜 주문이 안 나갔는지"를 그대로 실을 수 있습니다.

### A4. 주문 전 DB 선기록 + `idem_key` 멱등

`src/lib/engine.ts` 113~126행. **주문을 보내기 전에** DB에 `pending`으로 먼저 넣고, 유니크 충돌이면 건너뜁니다. 순서가 중요합니다. 주문을 먼저 보내고 기록하면 타임아웃 시 중복 주문이 납니다.

```ts
const inserted = await sql`
  insert into orders (idem_key, symbol, side, qty, ref_price, status, ...)
  values (${idemKey}, ..., 'pending', ...)
  on conflict (idem_key) do nothing
  returning id
`;
if (inserted.length === 0) { /* 오늘 이미 처리함 → 건너뜀 */ }
// 주문 성공 → status = 'sent' + broker_order_no
// 주문 실패 → status = 'failed' + error
// DRY_RUN  → status = 'dry_run'
```

상태 전이는 `pending → sent | failed | dry_run` 입니다. 그대로 씁니다.

### A5. Cron Bearer 인증

`src/app/api/cron/trade/route.ts`.

```ts
export const dynamic = "force-dynamic";
export const maxDuration = 60;   // Vercel Hobby 상한

const secret = process.env.CRON_SECRET;
if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}
```

`secret` 미설정 시 통과시키지 않고 **거부**하는 쪽이 맞습니다. 그대로 유지하세요.

### A6. KST 날짜·시간 유틸

`src/lib/market.ts`. `Intl.DateTimeFormat`에 `timeZone: "Asia/Seoul"`을 주고 `formatToParts`로 뽑습니다. 서버 타임존에 의존하지 않아 Vercel에서도 안전합니다.

```ts
const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false,
}).formatToParts(d);
```

`en-CA` 로케일이라 `YYYY-MM-DD`로 떨어지는 점을 이용합니다.

### A7. 실행 로그 (`writeLog`)

`src/lib/db.ts`. 로그 기록 실패가 본 작업을 죽이지 않도록 `try/catch`로 감쌉니다.

```ts
export async function writeLog(trigger: string, status: string, message: string) {
  try { await sql`insert into run_logs (trigger, status, message) values (...)`; }
  catch (e) { console.error("로그 기록 실패", e); }
}
```

### A8. 기존 테이블 4개

`db/schema.sql`. 그대로 가져가고 브리프 6장의 테이블을 추가합니다.

| 테이블 | 용도 | 비고 |
|---|---|---|
| `kis_token` | 모드별 토큰 캐시 | `mode` PK |
| `bot_settings` | 킬 스위치 | **기본값 `false`** (꺼짐) |
| `orders` | 주문 기록 | `idem_key` 유니크 |
| `run_logs` | 실행 로그 | |

---

## B. 구조는 참고하되 다시 써야 할 것

### B1. 게이트 순서 (`runCycle`)

`src/lib/engine.ts`의 실행 순서는 좋습니다. 이 **순서만** 가져옵니다.

```
킬 스위치 → 장 시간 → 잔고 조회 → 리스크 한도 → 멱등 체크 → 주문
```

하지만 "종목 목록을 돌며 전략에 물어본다"는 몸통은 종가매매와 맞지 않습니다. 종가매매는 두 단계로 쪼개집니다.

- **매수 사이클** — 승인된 후보 리스트를 받아 종가 구간에 주문
- **청산 사이클** — 익일 09:05~09:10, 보유 종목의 시초가 갭을 보고 청산

`SYMBOLS` 환경변수로 고정 종목을 도는 구조는 버립니다. 종목은 매일 `screener`가 정합니다.

### B2. `idem_key` 형식

현재는 전략 개념이 섞여 있습니다.

```ts
const idemKey = `${today}:${symbol}:${side}:${strategy.id}`;   // 구버전
```

종가매매에는 전략 ID가 없으므로 이렇게 바꿉니다.

```ts
`${krxDate}:${symbol}:buy`    // 종가 구간 매수
`${krxDate}:${symbol}:sell`   // 익일 청산 (krxDate는 매수일 기준)
```

### B3. 장 시간 체크 (`isMarketOpen`)

**가장 크게 고쳐야 할 부분입니다.** 현재는 정규장 하나만 봅니다.

```ts
return mins >= 9 * 60 && mins < 15 * 60 + 20;   // 09:00~15:20 만
```

문제가 셋입니다.

1. 종가매매는 **구간이 여럿**입니다. 스크리닝(15:00~15:30), 매수(15:40~16:00), 청산(09:05~09:10).
2. **공휴일을 판단하지 않습니다.** 원본 주석은 "휴장일엔 KIS가 주문을 거부한다"에 기대지만, 종가매매는 전날 15:40에 매수해 **다음 거래일** 아침에 팔아야 하므로 휴장일을 미리 알아야 합니다. `calendar` 모듈의 휴장일 데이터를 써야 합니다.
3. **2026-09-14 KRX 제도 변경**으로 시간외 단일가가 폐지됐습니다. 구코드의 시간 가정은 전부 재확인이 필요합니다.

새로 쓸 때는 boolean 하나가 아니라 **현재 구간을 돌려주는 함수**로 만드세요. Cron을 상태 기반으로 짜려면 이게 필요합니다.

```ts
type Phase = "closed" | "regular" | "screening" | "buy_window" | "exit_window" | "holiday";
function currentPhase(d = new Date()): Phase
```

### B4. `getConfig()`의 전략 관련 항목

`SYMBOLS` / `STRATEGY` / `MA_SHORT` / `MA_LONG` / `STOP_LOSS_PCT`는 버립니다.
`MAX_ORDER_KRW` / `MAX_ORDERS_PER_DAY`는 값만 바꿔 유지합니다 (`DECISIONS.md` D3).

**스크리닝 기준값과 청산 기준은 환경변수가 아니라 DB에 둡니다.** 백테스트로 자주 바뀌는 값이고, 저장소가 공개되므로 실제 수치를 코드에 남기지 않습니다.

---

## C. 버릴 것

| 대상 | 이유 |
|---|---|
| `src/lib/strategies/` (`maCross`, `dca`, `types`, `index`) | 종가매매로 전면 교체 |
| `src/components/Controls.tsx` | 웹 쓰기 기능 제거. 제어는 텔레그램으로만 |
| `src/app/api/settings/route.ts` | 〃 |
| `src/app/api/run-now/route.ts` | 〃 |
| `src/middleware.ts` (Basic Auth) | 공개 읽기 전용 웹으로 전환 |
| `vercel.json`의 `crons` 항목 | 현재 `0 5 * * 1-5` 하나. 종가매매 일정에 맞춰 재작성 |
| `package.json`의 `name: "kis-autotrader"` | `night-ferry` |

`src/app/page.tsx`와 `globals.css`는 새 화면을 그릴 때 CSS 변수만 참고하고 내용은 새로 씁니다.

---

## D. 확인되지 않은 것

- **실제 KIS 서버 호출 전체.** 구코드는 빌드만 통과했습니다. 토큰 발급, 일봉 조회, 잔고 조회, 주문 어느 것도 실서버에서 검증되지 않았습니다. 모의투자에서 하나씩 확인하세요.
- **주문 `tr_id`.** 브리프는 `TTTC0012U`(매수) / `TTTC0011U`(매도)로 적고 있고, 과거 자료의 `TTTC0802U` / `TTTC0801U`는 구버전입니다. 공식 문서로 다시 확인하세요.
- **종가 구간 주문구분 코드.** 2026-09-14 제도 변경 후 `06`이 유효한지 미확인입니다 (`DECISIONS.md` D5).
