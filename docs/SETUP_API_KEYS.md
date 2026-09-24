# API 키 발급 가이드

캘린더(로드맵 1단계)를 완성하려면 키 **4개**가 필요합니다.
이 문서는 2026-09-24에 각 서비스 공식 페이지를 확인해 작성했습니다. 절차가 바뀌면 이 문서도 고치세요.

## 요약

| 키 | 용도 | 소요 | 비용 |
|---|---|---|---|
| `DATABASE_URL` | 달력·일정을 저장할 곳. **없으면 아무것도 저장 안 됨** | 5분 | 무료 |
| `KIS_APP_KEY` / `KIS_APP_SECRET` / `KIS_ACCOUNT_NO` | 휴장일 조회(`chk-holiday`). 거래일 판정의 근거 | **1~3일** | 무료 |
| `DART_API_KEY` | 한국 실적 공시 일일 배치 | 10분 | 무료 |
| `ANTHROPIC_API_KEY` | 미국 실적 발표일 주 1회 배치 | 10분 | 종량제 |

**KIS가 가장 오래 걸립니다. 그것부터 신청해두고 기다리는 동안 나머지를 하세요.**

---

## 1. KIS (한국투자증권) — 먼저 시작하세요

거래일 달력의 유일한 출처입니다. 이게 없으면 `krx_calendar`가 비고, 모든 날이 `unknown`이 되어 매매가 일어나지 않습니다.

### 순서

**① 한국투자증권 계좌 개설** (없는 경우)
API 신청에는 계좌가 반드시 있어야 합니다. 실전이든 모의든 상관없습니다.
비대면 계좌개설은 MTS(한국투자 앱)에서 진행합니다. 신분증과 본인 명의 휴대폰이 필요합니다.

**② 모의투자 신청**
홈페이지 또는 MTS에서 모의투자 서비스를 신청해 **모의계좌번호**를 받습니다.
이걸 먼저 해야 모의투자용 API를 신청할 수 있습니다.

**③ 오픈API 이용 신청**
[apiportal.koreainvestment.com](https://apiportal.koreainvestment.com/intro) → API 신청 → 오픈API 이용 신청.
KIS Developers ID가 만들어지고 임시 비밀번호를 알림톡으로 받습니다.

**④ 승인 대기 — 보통 1~2일**
승인이 나면 `APP Key`와 `APP Secret`이 발급됩니다.

### ⚠️ 주의

- **모의투자 앱키와 실전투자 앱키는 별도로 발급됩니다.** 서로 바꿔 쓸 수 없습니다. 우리는 `KIS_MODE=paper`로 시작하므로 모의투자 키를 넣습니다.
- 계좌번호는 앞 8자리가 `KIS_ACCOUNT_NO`, 뒤 2자리가 `KIS_ACCOUNT_PRODUCT`(보통 `01`)입니다.
- 토큰 발급은 **1분에 1회** 제한입니다. 우리 코드는 DB에 캐시하므로 신경 쓸 필요 없지만, 수동으로 테스트할 때 연속 호출하지 마세요.

### 넣을 값

```
KIS_MODE=paper
KIS_APP_KEY=발급받은 앱키
KIS_APP_SECRET=발급받은 시크릿
KIS_ACCOUNT_NO=계좌번호 앞 8자리
KIS_ACCOUNT_PRODUCT=01
```

### 확인 방법

```bash
npm run calendar:sync
```

**이게 이 프로젝트에서 KIS 실서버를 처음 때리는 순간입니다.** 지금까지 쓴 KIS 코드는 전부 미검증이므로, 여기서 실패하면 `src/lib/kis/client.ts`와 `src/modules/calendar/holidays.ts`를 의심하세요. 응답과 해결 과정은 `docs/troubleshooting/`에 남기세요.

---

## 2. Neon (Postgres) — 5분

### 순서

1. [neon.tech](https://neon.tech) 가입 (GitHub 계정으로 가능)
2. 프로젝트 생성. **리전은 `Asia Pacific (Singapore)`** 를 고르세요. 서울 리전이 있으면 그쪽이 낫습니다.
3. Connection string 복사. `postgresql://...` 형태입니다.

### 넣을 값

```
DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require
```

### 확인 방법

```bash
npm run db:init
```

`스키마 적용 완료 (N개 구문)`이 나오면 성공입니다.

> Vercel Marketplace에서 Neon을 붙이면 `DATABASE_URL`이 자동 주입되므로, 배포 단계에서는 따로 넣지 않아도 됩니다.

---

## 3. DART (금융감독원 전자공시) — 10분, 즉시 발급

한국 기업의 실적 공시(IR 개최, 잠정실적 공정공시, 분기보고서)를 매일 수집합니다.

### 순서

1. [opendart.fss.or.kr](https://opendart.fss.or.kr/) → 상단 **인증키 신청/관리** → **인증키 신청**
2. 약관 동의, 사용자 구분(개인), 이메일, 비밀번호, API 사용용도 입력 후 등록
3. **개인회원은 즉시 발급됩니다.** 결과가 메일로 오고, 마이페이지 → 오픈API 이용현황에서 **40자 인증키**를 확인합니다.

일일 호출 한도는 20,000건입니다. 하루 후보 40개 기준으로도 한도의 1% 미만이라 넉넉합니다.

### 넣을 값

```
DART_API_KEY=40자 인증키
```

---

## 4. Anthropic — 10분

미국 실적 발표일을 주 1회 웹 검색으로 갱신합니다(`tracked_companies.next_earnings`, 25개 기업).
4단계 briefing의 사유 분석에도 같은 키를 씁니다.

### 순서

1. [console.anthropic.com](https://console.anthropic.com) 가입
2. **Billing에서 결제수단 등록 + 크레딧 충전.** 종량제라 충전이 없으면 호출이 실패합니다.
3. API Keys → Create Key

### 비용

`docs/DECISIONS.md` D7 기준 briefing이 월 ~$15입니다. 캘린더의 주 1회 배치는 그보다 훨씬 작습니다.
**Usage limits에서 월 상한을 걸어두세요.** 코드 버그로 루프가 돌면 청구가 커집니다.

### 넣을 값

```
ANTHROPIC_API_KEY=sk-ant-...
```

---

## 넣는 곳

로컬은 프로젝트 루트에 `.env.local`을 만들고 `.env.example`을 복사해 채웁니다.

```bash
cp .env.example .env.local
```

`.gitignore`가 `.env*.local`을 막고 있어 커밋되지 않습니다. **`.env.example`에는 실제 값을 절대 넣지 마세요.**

배포 시에는 Vercel 프로젝트 설정 → Environment Variables에 같은 값을 넣습니다.

---

## 다 넣은 뒤 순서

```bash
npm run db:init         # 스키마 생성
npm run calendar:sync   # KIS에서 거래일 달력 받기  ← 실서버 첫 호출
npm run events:seed     # 고정 일정 + 동시만기 + 추적 기업
```

`calendar:sync`는 **1일 1회**만 도세요. KIS 공식 문서가 그렇게 요청합니다(원장서비스 연관).

---

## 캘린더에 필요 없는 키

- **네이버 검색 API** — 4단계 briefing의 뉴스 수집용입니다. 캘린더에는 필요 없습니다.
- **텔레그램 봇 토큰** — 5단계 notifier용입니다.
- **`CRON_SECRET`** — 스케줄러를 붙일 때(D8 미정) 필요합니다. 지금은 아무 랜덤 문자열이나 넣어두면 됩니다.
