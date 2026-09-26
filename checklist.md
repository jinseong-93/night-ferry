# 체크리스트 — 로드맵 0단계 스캐폴딩

완료 기준은 `npm run build`와 `npm test`가 통과하는 것입니다.

## 1. 프로젝트 설정
- [x] `package.json` (name: night-ferry, scripts 6개)
- [x] `tsconfig.json` (strict, `@/*` 경로 별칭)
- [x] `next.config.mjs`
- [x] `vercel.json` (리전 icn1, crons는 비움 — D8 미정)
- [x] `vitest.config.ts`
- [x] `.env.example`
- [x] `npm install` 성공

## 2. lib 기반 (구코드에서 이식)
- [x] `src/lib/config.ts` — 안전 기본값, 실전 이중 잠금
- [x] `src/lib/db.ts` — Neon 클라이언트, writeLog
- [x] `src/lib/market.ts` — KST 유틸, 작업 구간 판정
- [x] `src/lib/kis/client.ts` — 토큰 DB 캐시, throttle, rt_cd 체크
- [x] `src/lib/broker/types.ts` — Broker 인터페이스
- [x] `src/lib/broker/mock.ts` — MockBroker (로컬 개발·테스트용)

## 3. 데이터
- [x] `db/schema.sql` — 기존 4테이블 + 브리프 6장 신규 테이블
- [x] `scripts/init-db.mjs`

## 4. 구조
- [x] `src/modules/` 5개 디렉터리 뼈대 (calendar, screener, briefing, trading, notifier)
- [x] `src/app/layout.tsx`, `page.tsx`, `globals.css`

## 5. 테스트
- [x] `src/lib/market.test.ts` — 작업 구간 경계값
- [x] `src/lib/config.test.ts` — DRY_RUN 기본값, 실전 이중 잠금
- [x] `npm test` 통과
- [x] `npm run build` 통과
- [x] `npm run lint` 통과

## 6. 마무리
- [x] `DEVLOG.md` 항목 추가
- [x] git init + 첫 커밋 (7d3a1a8)

> 0단계 완료. 남은 항목 없음. 다음은 1단계 `calendar`.

## 다음 단계로 넘길 것
- Cron 라우트 — D5(종가 구간 주문코드) 확인 후
- 휴장일 판정 — `calendar` 모듈(1단계) 완성 후 `market.ts`와 결합
- 공개 웹 화면 — 7단계

---

# 체크리스트 — 로드맵 1단계 calendar

## 거래일 판정 (완료)
- [x] `date.ts` — YYYY-MM-DD 산술 (UTC 기준, 타임존 무관)
- [x] `tradingDay.ts` — `dayStatus` / `isTradingDay` / `nextTradingDay` / `prevTradingDay`
- [x] `holidays.ts` — KIS `chk-holiday`(CTCA0903R) 조회, 연속조회, 1일 1회 제한 가드
- [x] `store.ts` — `krx_calendar` 조회
- [x] `kisRequest` 연속조회(tr_cont) 지원
- [x] `krx_calendar` 스키마 확장 (플래그 4개)
- [x] `scripts/sync-calendar.mjs` + `npm run calendar:sync`
- [x] 테스트 22개 (날짜 산술 9, 거래일 판정 13)
- [ ] **KIS 실서버 검증** — 계좌 생기면 `npm run calendar:sync` 로 응답 확인

## 경제 이벤트 (완료)
- [x] `timezone.ts` — IANA 기반 ET↔KST 변환. 서머타임 하드코딩 없음
- [x] `events.ts` — `affectedKrxDay` / `holdingWindow` / `decidePause` / `sectorWarnings`
- [x] `expiry.ts` — 국내 만기(둘째 목요일)·동시만기·미국 만기(셋째 금요일)
- [x] `seed2026.ts` — 2026년 남은 고정 일정 10건, 전부 공식 출처 확인
- [x] `store.ts` — `loadEvents` / `saveEvents` (`affected_krx_day` 자동 계산)
- [x] `market_events` 스키마 수정 — 시각을 timestamptz 한 컬럼으로 통합
- [x] `scripts/seed-events.mjs` + `npm run events:seed`
- [x] 테스트 38개 (타임존 7, 만기 8, 이벤트 17, 시드 6)

## 규칙 생성 일정·추적 기업 (완료)
- [x] `quadWitchingEvents` — 동시만기일을 이벤트로 생성. **D4의 "동시만기일 전날 쉼"이 코드에 없던 것을 메움**
- [x] `trackedCompanies.ts` — D6의 25개. `saveTrackedCompanies`
- [x] `scripts/seed-events.mjs` 에 동시만기·추적 기업 추가
- [x] 테스트 8개 추가 (동시만기 4, 추적 기업 4)

## 남은 것 (API 키 필요 — 키 생기기 전엔 쓰지 않음)
- [ ] DART 실적 공시 일일 배치 — `DART_API_KEY` 발급 후
- [ ] 미국 실적 주 1회 배치 — `tracked_companies.next_earnings` 를 채움. Anthropic 웹 검색
- [ ] 수출입 동향(매월 1일) — 발표 시각 미확인이라 보류
- [ ] 코스피200 정기변경(6·12월) — 반고정. 발표 시 확인
- [ ] **KIS 실서버 검증** — 계좌 생기면 `npm run calendar:sync`

> 미검증 파일이 이미 `kis/client.ts`, `holidays.ts` 둘입니다.
> 키 없이 외부 API 클라이언트를 더 쓰면 나중에 한꺼번에 디버깅하게 됩니다.

---

# 체크리스트 — 로드맵 2단계 백테스트

완료 기준은 **"비용 차감 후 기준선 성과를 숫자로 확보"** 입니다.
플러스든 마이너스든 답이 나오면 완료입니다. 마이너스면 그것도 결과입니다.

## 1. 비용 모델 (먼저, 순수 로직)
- [ ] `cost.ts` — 매수/매도 비용, 거래세 2026년 0.20%
- [ ] 호가단위 반올림 (체결가 현실화)
- [ ] 수수료율을 DB `strategy_params` 에서 읽기 (코드에 박지 않음)
- [ ] 테스트 — 왕복 비용, 손익분기 상승률

## 2. 종목 유니버스
- [ ] `stocks` 테이블 스키마
- [ ] 마스터 파일 수집기 (KOSPI/KOSDAQ, cp949 고정폭 파싱)
- [ ] D1 하드 제외 플래그 저장 (관리·정지·정리매매·경고·SPAC·우선주·ETP)
- [ ] `npm run stocks:sync`

## 3. 과거 일봉
- [ ] `daily_prices` 테이블 스키마
- [ ] 일봉 수집기 (`inquire-daily-itemchartprice`, 100일씩)
- [ ] **재개 가능** — 중간에 끊겨도 이어서
- [ ] 진행률 출력
- [ ] `npm run prices:collect`

## 4. 백테스트 엔진
- [ ] 기준선 — 거래대금 상위 N 매수 → 다음 거래일 시가 매도
- [ ] 비용 반영, 거래일 달력과 결합
- [ ] 결과 지표 — 누적수익, 승률, 평균손익, MDD, 일평균
- [ ] 테스트

## 5. 리포트
- [ ] `npm run backtest` — CLI 출력
- [ ] 파라미터 스윕 (N 값, 제외 조건 유무)

## 결정해야 할 것
- [ ] 실제 위탁수수료율 (계좌에서 확인) — 없으면 0.0140527% 가정
- [ ] 수집 기간 (1년 / 2년 / 3년)

## 알려진 한계 (문서에 남길 것)
- 상장폐지 종목이 마스터에 없어 **생존 편향**이 있습니다
- 시간외 종가 **체결 가능 여부**를 모릅니다 (매도 잔량 데이터 없음)
- 슬리피지 미반영 (시가 매도는 실제로 시가에 체결되지 않을 수 있음)

---

# 체크리스트 — 로드맵 3단계 screener

## 규칙 엔진 (완료)
- [x] `types.ts` — ScreenInput / ScreenResult. 실시간·백테스트 공통 접점
- [x] `params.ts` — D1 기준값. DB(strategy_params)에서 읽고 코드엔 기본값만
- [x] `rules.ts` — 규칙 11개, 탈락 사유 기록, 규칙별 on/off
- [x] `backtestAdapter.ts` — 일봉 → ScreenInput
- [x] `engine.ts` 의 `screenerSelector` — 백테스트에서 같은 규칙 사용
- [x] 테스트 34개

## 실시간 경로 (작성 완료, 미검증)
- [x] `kisAdapter.ts` — 거래량순위(volume-rank) → ScreenInput
- [x] `store.ts` — 후보·탈락사유 DB 저장, 추림 과정 조회
- [ ] **거래일에 실제 응답으로 검증** — 작성일이 추석 휴장일이라 미확인

## 남은 것
- [ ] 과거 수급 데이터 수집 (investor-trade-by-stock-daily) — 지금은 규칙이 건너뜀
- [ ] VI 발동 이력 — 과거 데이터 없음. 실시간만 가능
- [ ] 규칙별 기여도 측정 (disabled 옵션 활용)

## 설계 메모
규칙이 실시간과 백테스트에서 **한 벌**입니다. 두 벌이면 백테스트가 전략을
검증하지 못합니다. 데이터가 없는 규칙(수급·VI)은 탈락시키지 않고 건너뜁니다.
모르는 것으로 종목을 떨어뜨리면 두 경로가 어긋나기 때문입니다.

---

# 체크리스트 — 6단계 trading

## 완료
- [x] `lib/broker/kis.ts` — KisBroker (주문·잔고)
- [x] `modules/trading/orders.ts` — 주문 전 DB 선기록, idem_key 멱등
- [x] `modules/trading/gates.ts` — 관문 (킬스위치·거래일·구간·이중잠금·한도)
- [x] `modules/trading/index.ts` — 매수 사이클, 청산 사이클
- [x] 테스트 28개 (관문 11, 멱등 4, 사이클 11, 기타)

## 첫 실전 주문 전
- [ ] **`ORD_DVSN` 시간외 종가 코드 확인** — 1주 시험 주문
- [ ] 잔고 조회 실서버 검증 (`inquire-balance` 응답 형태)
- [ ] 주문 → 체결 → 잔고 반영까지 한 바퀴

## 남은 것
- [ ] 5단계 notifier — 텔레그램 승인 흐름
- [ ] D8 스케줄러 — 15:40, 익일 08:50 트리거
- [ ] `next_day_outcome` 기록 — 과거이력 조건의 실시간 데이터원

---

# 체크리스트 — 5단계 notifier

## 완료
- [x] `telegram.ts` — 발송·버튼·편집·웹훅 설정
- [x] `approval.ts` — 승인 상태를 DB 에. 서버리스는 메모리가 안 남습니다
- [x] `messages.ts` — 문안. 마크다운 안 씀(종목명 특수문자로 파싱이 깨짐)
- [x] `webhook.ts` — secret token + chat_id 두 겹 검증
- [x] 명령 `/start` `/stop` `/status` `/balance` `/help`
- [x] 테스트 25개
- [x] 실제 발송 확인 (버튼 포함)

## 남은 것
- [ ] API 라우트 — `/api/telegram/webhook`
- [ ] 배포 후 `setWebhook` 1회 실행
- [ ] 버튼 실제 클릭 검증 (웹훅이 있어야 가능)
