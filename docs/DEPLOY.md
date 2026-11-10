# 배포 가이드

Vercel + Supabase + cron-job.org. 순서대로 따라가면 됩니다.

**현재 배포 주소는 `https://night-ferry-alpha.vercel.app` 입니다.**
웹훅과 스케줄러는 반드시 이 프로덕션 도메인을 씁니다. 배포별 URL
(`night-ferry-<해시>-<팀>.vercel.app`)과 브랜치 URL 은 Deployment Protection
때문에 SSO 로그인으로 리다이렉트되어 외부에서 부를 수 없습니다.

> **첫 배포는 반드시 `DRY_RUN=true` 로 합니다.** 주문이 나가지 않고 DB 기록만
> 남습니다. 거래일에 한 번 돌려 스크리닝 결과와 텔레그램 메시지를 눈으로 확인한
> 뒤에 풀어야 합니다. `src/modules/screener/kisAdapter.ts` 는 아직 실제 응답으로
> 검증되지 않았습니다.

---

## 0. 배포 전 점검

```bash
npm run lint && npm test && npm run build
git status --porcelain          # 비어 있어야 합니다
git ls-files | grep -iE '\.env($|\.)'   # 결과가 .env.example 하나뿐이어야 합니다
```

`.gitignore` 가 `.env`, `.env.local`, `.env.*.local`, `/reference/` 를 덮는지
확인하세요. 저장소를 공개로 만들 계획이므로 여기서 실수하면 되돌릴 수 없습니다.
(GitHub 은 삭제 커밋 뒤에도 옛 커밋을 캐시합니다. 키가 한 번 올라가면 재발급이
유일한 해결책입니다.)

---

## 1. GitHub 저장소

```bash
gh repo create night-ferry --private --source=. --remote=origin --push
```

**커밋 작성자 이메일을 먼저 확인하세요.**

```bash
git config user.email    # 비어 있으면 안 됩니다
```

비어 있으면 커밋 작성자가 호스트명 기반 자동값(`이름@맥이름.local`)으로 찍히고,
Vercel 이 GitHub 계정을 못 찾아 **푸시 배포를 전부 `Blocked` 로 막습니다.**
대시보드에는 이유가 안 보이고 `vercel inspect <url>` 의 `reason` 에만 나옵니다.

```bash
git config user.email "<GitHub숫자id>+<username>@users.noreply.github.com"
```

저장소를 공개할 예정이므로 실제 이메일 대신 noreply 주소를 씁니다.

**처음에는 private 로 만드세요.** 포트폴리오용 공개 전환은 실제로 돌려보고
민감한 것이 남아 있지 않은지 확인한 뒤에 합니다.

---

## 2. Vercel 프로젝트

1. <https://vercel.com/new> → 방금 만든 저장소 Import
2. Framework 는 Next.js 로 자동 인식됩니다. 빌드 설정은 건드리지 않습니다.
3. 리전은 `vercel.json` 에 `icn1`(서울)로 이미 박혀 있습니다. KIS 서버가 국내에
   있어 지연이 줄고, 해외 IP 차단 가능성도 피합니다.

---

## 3. 환경변수

Vercel → Settings → Environment Variables. `.env.local` 의 값을 그대로 옮기되
**아래 두 개는 반드시 안전한 쪽으로** 둡니다.

| 키 | 첫 배포 값 |
|---|---|
| `DRY_RUN` | `true` |
| `ALLOW_REAL_TRADING` | `no` |
| `KIS_MODE` | `real` (조회 API 때문. 주문은 위 두 잠금이 막습니다) |
| `DATABASE_URL` | Supabase **Transaction pooler**(6543) 주소 |
| `KIS_APP_KEY` / `KIS_APP_SECRET` / `KIS_ACCOUNT_NO` / `KIS_ACCOUNT_PRODUCT` | `.env.local` 과 동일 |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` / `TELEGRAM_WEBHOOK_SECRET` | 동일 |
| `CRON_SECRET` | 동일 |
| `DART_API_KEY` | 동일 |
| `MAX_ORDER_KRW` / `MAX_ORDERS_PER_DAY` | 동일 |

Environment 는 기본값(Production and Preview) 그대로 두세요. Deployment Protection
이 켜져 있으면 Preview 배포는 SSO 없이 접근할 수 없어, 미리보기가 외부에서
불릴 여지가 이미 막혀 있습니다.

**한 번 저장한 변수는 편집하지 말고 지웠다 다시 넣으세요.** Sensitive 로 저장된
값은 다시 보여주지 않아, Edit 창의 빈 값 칸을 그대로 Save 하면 값이 지워집니다.

값이 빈 변수(`ANTHROPIC_API_KEY` 등 아직 안 쓰는 키)가 섞여 있으면 Vercel 이
저장을 거부합니다. 빼고 넣으세요.

```bash
sed -n '1,47p' .env.local | grep -vE '^[A-Za-z_]+=$' | pbcopy
```

`DATABASE_URL` 은 직결(5432)이 아니라 pooler(6543)여야 합니다. 서버리스는 요청마다
새 커넥션을 만들어 직결이면 금방 고갈됩니다.

---

## 4. 배포 확인

```bash
curl https://<배포주소>/api/health
```

```json
{"ok":true,"service":"night-ferry",
 "configured":{"db":true,"kis":true,"telegram":true,"cron":true,
               "dart":true,"naver":true,"anthropic":true},
 "locks":{"mode":"real","dryRun":"true","allowRealTrading":"no"}}
```

`dart` · `naver` · `anthropic` 은 4단계 briefing 과 실적 배치용입니다.
없어도 매매는 돌지만 사유 분석과 실적 일정이 빠집니다.

`configured` 가 전부 `true`, `locks` 가 위와 같아야 합니다. `false` 나 빈
문자열이 있으면 환경변수를 넣고 **재배포**하세요 — Vercel 은 환경변수를 바꿔도
기존 배포에 반영하지 않습니다.

값이 빈 문자열(`""`)로 나오면 이름만 등록되고 값이 안 들어간 것입니다.
Sensitive 값은 `vercel env pull` 로도 확인할 수 없으니, 지우고 다시 넣으세요.

---

## 5. 텔레그램 웹훅 등록

```bash
npm run webhook:set https://night-ferry-alpha.vercel.app
npm run webhook:info
```

`URL` 이 찍히고 `마지막 오류` 가 없으면 성공입니다.

확인: 텔레그램에서 `/status` 를 보냅니다. 응답이 오면 웹훅이 살아 있습니다.
이미 보내둔 후보 메시지의 버튼도 이제 반응합니다(대기 중이던 업데이트가 한꺼번에
들어옵니다).

> 오류가 난다면 `TELEGRAM_WEBHOOK_SECRET` 이 로컬과 Vercel 에서 같은 값인지
> 보세요. 다르면 웹훅 라우트가 전부 401 로 떨어지고, 텔레그램은 그걸
> `last_error_message` 로 알려줍니다.

---

## 6. 스케줄러 (D8 결정: cron-job.org)

Vercel Cron 은 Hobby 플랜에서 **작업 2개 · 하루 1회** 제한이 있습니다. 우리는
서로 다른 시각의 작업이 3개라 맞지 않습니다. 무료이고 분 단위 + 요일 지정이
되는 <https://cron-job.org> 를 씁니다.

세 개를 만듭니다. 전부 **평일(월–금)**, 타임존 **Asia/Seoul**, 메서드 GET,
헤더 `Authorization: Bearer <CRON_SECRET>`.

| 시각 | URL | 하는 일 |
|---|---|---|
| **08:40** | `/api/cron/exit` | 어제 산 것을 시초가에 매도 |
| **15:32** | `/api/cron/screen` | 후보를 뽑아 텔레그램으로 발송 |
| **15:50** | `/api/cron/buy` | 승인된 종목을 시간외 종가로 매수 |
| **월 19:00** | `/api/cron/earnings` | 미국 추적 기업 실적일 갱신 (5개씩 순환, 주 1회) |
| **금 16:30** | `/api/cron/weekly-report` | 주간 실전 점검 리포트 (D1 실거래·슬리피지·규칙 채점·테마 스윙·멈추는 기준) |
| **화–토 07:20, 07:35** | `/api/cron/us-scan` | 공개 메인 "미국 관찰" 탭 갱신. S&P500 을 훑어 이평선 눌림목 모양 종목 저장 (주문 없음) |

시각을 이렇게 잡은 이유:

- **08:40** — 시초가 동시호가 접수는 08:30~09:00 입니다. 09:00 이후에 넣으면
  시초가에 체결되지 않습니다 (D2 는 09:00 시초가 전량 매도).
- **15:32** — 종가 단일가가 15:30 에 끝나고 종가가 확정됩니다. 그 전에 돌리면
  "양봉 약함", "종가 상단 아님" 같은 2차 규칙이 확정되지 않은 가격으로 판정합니다.
- **15:50** — 시간외 종가 거래는 15:40~16:00 입니다. 15:32 발송 후 18분의 승인
  시간을 두고, 체결에 10분을 남깁니다. 승인이 없으면 이 작업은 그냥 아무것도
  하지 않습니다.
- **07:20·07:35 (화–토)** — 미국 장(월–금)이 끝난 다음 날 아침입니다(동부 16시 = 한국 06시, 서머타임이면 05시).
  KIS 를 500번 남짓 불러 한 번에 끝나지 않을 수 있어 두 번 둡니다. 두 번째는 첫 번째가 남긴 곳부터 이어 가고,
  이미 끝났으면 아무것도 하지 않습니다. 08:40 매도와 겹치지 않게 그 전에 끝냅니다.
  첫 실행은 종목마다 거래소를 찾느라 더 오래 걸려 그날은 두 번으로도 다 못 끝날 수 있습니다. 다음 날 이어서 끝납니다.
- **19:00** — 장 시간과 무관합니다. 웹 검색이 오래 걸려(5개에 2~3분) 스크리닝
  창을 피했습니다.

휴장일 판정은 서버가 합니다. 스케줄러는 평일마다 부르고, 라우트가 달력을 보고
스스로 건너뜁니다.

**cron-job.org 무료 플랜은 30초 안에 응답이 없으면 실패로 적습니다.** 스크리닝·실적일 갱신·테마 스윙 분석은 30초를 넘겨서,
받자마자 202 로 답하고 응답 뒤에 일합니다. 이 세 작업의 "성공"은 접수됐다는 뜻이고, 결과는 `run_logs` 와 텔레그램으로 봅니다
(`docs/troubleshooting/2026-10-07-cron-30초-타임아웃.md`).

---

## 7. 첫 거래일 점검 (DRY_RUN=true 상태)

1. **15:32** — 텔레그램에 후보 메시지가 오는가? 종목명·가격·수량이 그럴듯한가?
2. 후보가 0건이면 `/api/cron/screen` 응답의 `fetched` / `detailed` 를 봅니다.
   `fetched` 가 0 이면 KIS 순위 API 응답 파싱이 틀린 것입니다.
3. **승인 버튼**을 눌러 봅니다. 메시지가 "승인했습니다" 로 바뀌어야 합니다.
4. **15:50** — 매수 결과 메시지의 아이콘이 🧪(dry_run)인지 확인합니다.
   ✅(sent)가 나오면 잠금이 풀린 것이므로 즉시 멈추세요.
5. 다음 날 **08:40** — 매도 쪽도 같은 방식으로 확인합니다.

이 과정에서 나온 실제 KIS 응답과 오류는 `docs/troubleshooting/` 에 남깁니다.
특히 `ORD_DVSN` 시간외 종가 코드(`06` 으로 가정 중)는 여기서 확정해야 합니다.

---

## 8. ORD_DVSN 확정 — 1주 시험 주문

실전 전환 **전에** 해야 합니다. 시간외 종가 주문구분 코드가 `"06"` 으로 추정돼 있고
근거가 없습니다. 틀리면 주문이 거부되거나 의도와 다른 구간에 들어갑니다.

전체 자동매매를 풀지 않고 이것만 따로 시험할 수 있습니다.

```bash
# 15:40~16:00 사이에, 값싼 종목으로
npm run order:test -- 005930           # 무엇을 보낼지 보여주기만 함
npm run order:test -- 005930 --send    # 실제로 1주 보냄
```

이 스크립트는 `DRY_RUN` 을 보지 않습니다. `--send` 를 주면 실제 주문이 나갑니다.
접수되면 **HTS/MTS 에서 체결 구간과 가격을 확인**하세요. 시간외 종가(15:40~16:00)에
당일 종가로 체결됐으면 맞습니다.

거부되면 `KIS_ORD_DVSN_CLOSE` 환경변수로 다른 값을 넣어 다시 시험합니다.
결과는 `docs/troubleshooting/` 에 남기세요.

산 1주는 다음 날 아침에 파세요. `npm run order:test -- 005930 --send --sell` 로
시장가 매도할 수 있습니다.

---

## 9. 실전 전환

위 점검이 전부 통과하고, 실제 응답으로 어댑터를 검증한 뒤에만 합니다.

1. 실전 계좌에 **소액만** 입금합니다 (예: 100만원). 예수금 자체가 마지막 안전장치입니다.
2. `MAX_ORDER_KRW` 를 자리당 예산에 맞춥니다 (2자리 · 100만원이면 `500000`).
3. Vercel 환경변수에서 `DRY_RUN` → `false`, `ALLOW_REAL_TRADING` → `yes`.
4. **재배포**합니다.
5. 텔레그램에서 `/status` 로 자동매매가 켜져 있는지 확인합니다 (`/start` 로 켭니다).
6. 첫날은 1종목만 승인해 체결·수수료·세금이 계산과 맞는지 봅니다.

멈추고 싶으면 텔레그램에서 `/stop` 을 보냅니다. 환경변수를 되돌리는 것보다 빠르고,
재배포가 필요 없습니다.

---

## 10. 테마 스윙 (두 번째 매매법, docs/THEME_PLAN.md)

D1 과 계좌·앱키·잠금이 따로입니다. 아래 순서를 지키면 D1 에는 영향이 없습니다.

1. **운영 DB 에 `npm run db:init`** — `swing_*` 테이블 5개가 생기고 RLS 가 같이 켜집니다. 배포보다 먼저.
2. **Vercel 환경변수** (Production)

   | 이름 | 값 |
   |---|---|
   | `KIS_SWING_APP_KEY` · `KIS_SWING_APP_SECRET` | 테마 계좌용 실전 앱키 |
   | `KIS_SWING_ACCOUNT_NO` · `KIS_SWING_ACCOUNT_PRODUCT` | 테마 계좌 앞 8자리 · 뒤 2자리(보통 `01`) |
   | `SWING_DRY_RUN` | 처음엔 `true`. 08:00 추천이 정상인지 본 뒤 `false` |
   | `SWING_ALLOW_REAL_TRADING` | `yes` 여야 실제 주문이 나갑니다 |

   환경변수를 바꾼 뒤에는 **재배포**해야 반영됩니다.
3. **`/api/health`** — `configured.swing: true`, `locks.swingDryRun`·`swingAllowRealTrading` 확인.
4. **cron-job.org 에 세 개 추가** (평일, Asia/Seoul, GET, `Authorization: Bearer <CRON_SECRET>`)

   | 시각 | URL | 하는 일 |
   |---|---|---|
   | **08:02** | `/api/cron/swing-brief` | 기사·미국장 분석, 추천 발송 |
   | **09:00~15:55, 5분마다** | `/api/cron/swing-tick` | 매수·체결 확인·스톱·감시·목표가 알림·15:10 시간 청산 |
   | **15:42** | `/api/cron/swing-summary` | 보유·청산 요약 (없으면 안 보냄) |

   `swing-tick` 은 cron-job.org 의 사용자 지정 일정으로 "분 0,5,10,…,55 · 시 9–15 · 월–금" 입니다.
   15:20 이후 회차는 새 주문을 내지 않고 체결 확인만 합니다. D1 작업(08:40·15:32·15:50)과 시각이 겹쳐도 계좌가 달라 서로 막지 않습니다.
5. **테마 계좌에 입금** 후 `/swing` 명령으로 상태 확인. 정지는 `/swing_pause`, 재개는 `/swing_resume`.

**첫 실전 매매 뒤 확인할 것** — 스톱지정가 코드(`22`)가 받아들여졌는지. 거부되면 텔레그램에 "스톱 주문이 거부돼 5분 감시로
바꿨습니다"와 KIS 메시지가 옵니다. 그때 코드를 고치고 `KIS_ORD_DVSN_STOP` 으로 덮어씁니다(`docs/troubleshooting/` 에 기록).

---

## 롤백

| 상황 | 조치 |
|---|---|
| 봇이 이상한 주문을 낸다 | 텔레그램 `/stop` → 즉시 게이트가 닫힙니다 |
| 배포가 깨졌다 | Vercel → Deployments → 직전 배포 → Promote to Production |
| 웹훅을 끊고 싶다 | `npm run webhook:delete` |
| 전부 멈추고 싶다 | cron-job.org 에서 세 작업 비활성화 + `/stop` |
| 테마 스윙 신규 매수만 멈춤 | `/swing_pause`. 보유 종목 손절·시간 청산은 계속됩니다. D1 `/stop` 은 테마 스윙을 멈추지 않습니다 |
| 테마 스윙 주문을 전부 막기 | Vercel 에서 `SWING_DRY_RUN=true` → 재배포. 걸려 있는 스톱 주문은 한국투자 앱에서 취소 |
