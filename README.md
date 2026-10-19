# 밤배 (Night Ferry)

한국투자증권 KIS Open API 로 국내주식 **종가매매**를 반자동화하는 개인용 도구입니다.

장 마감 무렵 거래가 몰린 종목 중 "왜 올랐는지 설명되고, 장중에 과열되지 않은" 것을
**시간외 종가에 사서 다음 날 09:00 시초가에 전량 팝니다.** 보유 시간은 약 17시간이고
그중 장이 열려 있는 시간은 0분입니다.

조건은 추측이 아니라 **2년치 일봉 121만 행으로 검증**했고, 앞 1년으로 조건을 정한 뒤
손대지 않은 뒤 1년으로 다시 확인했습니다.

- 전략의 근거와 한계 → **[docs/STRATEGY.md](docs/STRATEGY.md)**
- 규칙이 어떻게 바뀌어 왔나 → **[규칙 변천사](https://night-ferry-alpha.vercel.app/rules)**
- 공개 기록 → https://night-ferry-alpha.vercel.app (읽기 전용)

---

## 구조

```mermaid
flowchart LR
  subgraph V["Vercel (icn1)"]
    API["API 라우트"]
    WEB["공개 웹 · 읽기 전용"]
  end

  subgraph M["모듈"]
    SCR["screener · 규칙 11개"]
    BRF["briefing · 공시·뉴스·LLM"]
    TRD["trading · 주문·한도"]
    CAL["calendar · 거래일·이벤트"]
  end

  CRON["cron-job.org"] -->|Bearer| API
  TG["텔레그램 봇"] <-->|웹훅| API

  API --> SCR
  API --> BRF
  API --> TRD
  API --> CAL

  SCR --> DB[("Supabase Postgres")]
  BRF --> DB
  TRD --> DB
  CAL --> DB
  WEB --> DB

  SCR --> KIS["KIS Open API"]
  TRD --> KIS
  CAL --> KIS
  BRF --> DART["DART 공시"]
  BRF --> NAVER["네이버 뉴스"]
  BRF --> LLM["Claude Opus 5"]
```

의존 방향은 한쪽으로만 흐릅니다. `calendar` 는 다른 모듈을 모르고,
**다른 모듈이 `trading` 을 호출하지 않습니다** — `trading` 이 필요한 것을 가져다 씁니다.

---

## 하루 흐름

```
08:40  어제 산 것을 시장가로 매도 주문 (장 시작 동시호가 접수)
09:00  시초가에 체결. 포지션 없음
       ─────────────────────────── 낮 동안 아무것도 하지 않습니다
15:30  종가 확정
15:32  거래량순위 조회 → 규칙 판정 → 공시 수집 → 뉴스 + LLM 사유 분석
       → 텔레그램 발송
15:50  승인된 종목만 시간외 종가로 매수
19:00  미국 추적 기업 실적일 갱신
```

### 텔레그램에서 보는 화면

```
📋 종가매매 (15:32)
   가용 500,000원 · 자리당 250,000원

■ 오늘 결론
✅ 매수 가능 1종목 — 승인하면 15:40~16:00 시간외 종가로 삽니다

⚠️ 내일 영향 이벤트
   마이크론 실적

■ 후보 종목
1. 삼성전자 (005930)
   선정: +5.2% · 거래대금 320억 · 거래량 2.4배 · 순위 12위
   💡 이유: 수주·계약 · 확신 높음 — 대형 공급계약을 공시했습니다.
   70,000원 × 3주 = 약 210,000원

내일 09:00 시초가에 전량 매도합니다.

  [ ✅ 전체 승인 ]  [ 🛑 오늘 쉬기 ]
```

**버튼을 누르지 않으면 사지 않습니다.** 기본값은 "안 사는 쪽"입니다.

---

## 검증

| | |
|---|---|
| 측정 기간 | 487 거래일 (2024-09 ~ 2026-09) |
| 측정 대상 | 2,570 종목 · 일봉 1,218,877 행 · 공시 519,475 건 · 분봉 178,811 개 |
| 승률 | 60.2% |
| 하루 평균 후보 | 1.4 종목 |
| 왕복 비용 | 0.228% (2026년 거래세 인상 반영) |

**믿지 말아야 할 부분도 문서에 적었습니다** — 생존 편향(상장폐지 종목 없음),
꼬리 의존(상위 10% 제외 시 거의 0), 미체결 위험 미반영, 공시 필터의 미래 정보.
자세한 내용은 [docs/STRATEGY.md § 7](docs/STRATEGY.md) 를 보세요.

가장 큰 발견은 **통념이 뒤집힌 것**입니다. 여러 자료가 좋게 보는 "장 막판 강세"가
데이터에서는 정반대였습니다 (고가권 마감 승률 41.1% vs 저가권 51.0%).

---

## 안전 설계

돈이 오가고 LLM 이 끼는 시스템이라, 틀렸을 때의 경로를 여러 겹으로 막았습니다.

- **LLM 은 주문에 닿지 않습니다.** 사유 분석은 데이터일 뿐이고 주문 여부는 규칙이 정합니다.
  외부 기사를 프롬프트에 넣으므로 인젝션을 전제합니다
- **웹에 쓰기 API 가 없습니다.** 공개 화면은 읽기 전용이고 제어는 텔레그램으로만 합니다
- **주문 전에 DB 에 먼저 기록합니다.** 먼저 보내면 네트워크가 끊겼을 때 나갔는지 알 수 없습니다
- **이중 잠금** — `DRY_RUN` 과 `ALLOW_REAL_TRADING` 을 둘 다 풀어야 주문이 나갑니다
- **모르면 멈춥니다.** 거래일 달력·이벤트 범위·공시 중 하나라도 확인할 수 없으면 그날은 쉽니다
- **킬 스위치** — 텔레그램 `/stop`. 재배포가 필요 없습니다

공개 웹은 **잔고·보유 종목·주문 내역·매수 수량·수익률을 쿼리조차 하지 않습니다.**
화면에서 조심하는 것보다 읽을 수 없게 만드는 쪽이 확실합니다.
기록은 다음 날 청산이 끝난 뒤(09:10 이후)에 올라갑니다.

---

## 기술 스택

| 영역 | 선택 |
|---|---|
| 언어·프레임워크 | TypeScript (strict) · Next.js 16 (App Router) · React 19 |
| DB | Supabase Postgres (`postgres.js`, Transaction pooler) |
| 호스팅 | Vercel (Hobby), 리전 `icn1` |
| 스케줄러 | cron-job.org — Vercel Cron 은 Hobby 에서 2개·하루 1회 제한 |
| LLM | Claude Opus 5 (사유 분석, 실적일 조회) |
| 테스트·린트 | Vitest · oxlint · gitleaks |

---

## 로컬에서 돌려보기

```bash
npm install
cp .env.example .env.local     # 키를 채웁니다 (docs/SETUP_API_KEYS.md)

npm run db:init                # 스키마 생성
npm run calendar:sync          # 거래일 달력 (KIS, 1일 1회 제한)
npm run events:seed            # 경제 일정 + 추적 기업

npm test                       # 280개
npm run lint
npm run dev
```

배포는 [docs/DEPLOY.md](docs/DEPLOY.md) 를 보세요.

---

## 문서

| 문서 | 내용 |
|---|---|
| [STRATEGY.md](docs/STRATEGY.md) | **전략 해설.** 어떻게 고르고 왜 쉬는지, 검증과 한계 |
| [DECISIONS.md](docs/DECISIONS.md) | 결정 9개(D1~D9)와 각각의 근거 |
| [RESEARCH_NOTES.md](docs/RESEARCH_NOTES.md) | 자료의 주장을 데이터로 시험한 기록. 무엇이 뒤집혔나 |
| [BACKTEST_RESULT.md](docs/BACKTEST_RESULT.md) | 측정 결과 전문과 정정 이력 |
| [DEPLOY.md](docs/DEPLOY.md) | 배포·스케줄러 설정과 실전 전환 절차 |
| [SETUP_API_KEYS.md](docs/SETUP_API_KEYS.md) | 키 발급 절차 |
| [troubleshooting/](docs/troubleshooting/) | 막혔다 푼 이야기 |
| [DEVLOG.md](DEVLOG.md) | 개발 일지 — 무엇을 / 왜 / 트레이드오프 |
| [checklist.md](checklist.md) | 남은 일과 알려진 한계 |
| [context-notes.md](context-notes.md) | 설계 결정과 그 이유 |

---

## 현재 상태

로드맵 0~7단계가 완료됐고 **실전 소액 운영을 시작하는 단계**입니다.

실시간 스크리닝은 2026-09-28 에 실제 시장 데이터로 검증했습니다
(316종목 조회 → 1차 14 → 최종 0, 하락장이라 0건이 정상).
그 과정에서 순위 API 가 30건만 준다는 것을 발견해 가격대 12구간 조회로 고쳤습니다
([트러블슈팅](docs/troubleshooting/2026-09-28-거래량순위-30건-제한.md)).

**아직 실거래로 검증되지 않은 것이 둘 있습니다.**

- 시간외 종가 주문코드(`ORD_DVSN`) — `"06"` 추정. 첫 매수 뒤 체결 구간으로 확정
- 매도 사이클 — 포지션이 없어 한 번도 실제로 돌지 않았습니다

남은 일과 알려진 한계는 [checklist.md](checklist.md) 에 있습니다.

---

**알고리즘 선정 기록이며 투자 권유가 아닙니다.
과거 성과가 미래를 보장하지 않습니다. 투자 판단과 그 결과는 본인 책임입니다.**
