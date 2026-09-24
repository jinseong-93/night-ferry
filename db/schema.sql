-- 밤배 (Night Ferry) 스키마
-- 모든 후보와 지표, 다음 날 결과를 남깁니다. 규칙 개선의 근거이자 향후 ML 학습 데이터입니다.

-- ── 기반 ────────────────────────────────────────────────────────────────

-- KIS 접근토큰 캐시. 토큰은 24시간 유효하고 발급은 1분에 1회로 제한되므로 반드시 재사용합니다.
create table if not exists kis_token (
  mode         text primary key,
  access_token text not null,
  expires_at   timestamptz not null,
  updated_at   timestamptz not null default now()
);

-- 킬 스위치. 기본값은 꺼짐입니다.
create table if not exists bot_settings (
  id         int primary key default 1,
  enabled    boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into bot_settings (id, enabled) values (1, false) on conflict (id) do nothing;

-- 실행 로그
create table if not exists run_logs (
  id         bigserial primary key,
  created_at timestamptz not null default now(),
  trigger    text not null,
  status     text not null,
  message    text not null
);
create index if not exists run_logs_created_at_idx on run_logs (created_at desc);

-- 전략 기준값. 코드가 아니라 여기에 둡니다.
-- 백테스트로 자주 바뀌고, 저장소가 공개되기 때문입니다. docs/DECISIONS.md D1·D2
create table if not exists strategy_params (
  key        text primary key,
  value      jsonb not null,
  note       text,
  updated_at timestamptz not null default now()
);

-- ── 주문 ────────────────────────────────────────────────────────────────

-- 주문 기록. 주문을 보내기 전에 먼저 넣고, idem_key 충돌이면 건너뜁니다.
-- 상태 전이: pending -> sent | failed | dry_run
create table if not exists orders (
  id              bigserial primary key,
  idem_key        text not null unique,
  created_at      timestamptz not null default now(),
  krx_day         date not null,
  symbol          text not null,
  side            text not null,
  qty             int not null,
  ref_price       numeric,
  status          text not null,
  mode            text not null,
  dry_run         boolean not null,
  reason          text,
  broker_order_no text,
  filled_qty      int,
  filled_price    numeric,
  error           text
);
create index if not exists orders_created_at_idx on orders (created_at desc);
create index if not exists orders_krx_day_idx on orders (krx_day desc);

-- ── 경제 일정 ───────────────────────────────────────────────────────────

-- 시각은 timestamptz(UTC) 한 컬럼에만 둡니다.
-- 동부시간/한국시간을 따로 저장하면 서머타임 때 둘이 어긋납니다.
-- 표시할 때 코드에서 변환하세요. src/modules/calendar/timezone.ts
create table if not exists market_events (
  id               bigserial primary key,
  name             text not null,
  country          text not null,        -- US / KR
  category         text not null,        -- 금리 / 물가 / 고용 / 실적 / 휴장 / 만기
  importance       int not null,         -- 3=상, 2=중, 1=하
  event_at         timestamptz not null, -- 이벤트가 실제로 일어나는 순간
  affected_krx_day date not null,        -- 이 이벤트 이후 처음 열리는 거래일
  related_sectors  text[],
  source_url       text,
  status           text not null default '예정',  -- 후보 / 예정 / 발표됨
  created_at       timestamptz not null default now(),
  unique (name, event_at)
);
create index if not exists market_events_affected_idx on market_events (affected_krx_day);
create index if not exists market_events_at_idx on market_events (event_at);

-- 한국 거래일 달력. 휴장일 판정의 근거입니다.
-- KIS 국내휴장일조회(CTCA0903R)로 채웁니다. 그 API는 1일 1회 호출 권장이라
-- 한 번 받을 때 네 가지 플래그를 전부 저장해 재조회를 피합니다.
-- 주문 가능 여부 판단에는 is_open(개장일여부)을 씁니다.
create table if not exists krx_calendar (
  krx_day           date primary key,
  is_open           boolean not null,   -- 개장일여부 opnd_yn
  is_business_day   boolean,            -- 영업일여부 bzdy_yn
  is_trading_day    boolean,            -- 거래일여부 tr_day_yn
  is_settlement_day boolean,            -- 결제일여부 sttl_day_yn
  note              text,
  updated_at        timestamptz not null default now()
);

-- 실적 추적 기업. docs/DECISIONS.md D6
create table if not exists tracked_companies (
  ticker          text primary key,
  name            text not null,
  country         text not null,
  related_sectors text[],
  next_earnings   date,
  updated_at      timestamptz not null default now()
);

-- ── 일일 기록 ───────────────────────────────────────────────────────────

-- 날짜별 시장 브리핑
create table if not exists daily_briefs (
  krx_day    date primary key,
  kr_summary text,
  us_summary text,
  events     jsonb,          -- 다음 날 영향 이벤트 요약
  paused     boolean not null default false,  -- 중요 이벤트로 쉰 날인지 (D4)
  pause_reason text,
  created_at timestamptz not null default now()
);

-- 1차 후보 전체와 지표 스냅샷. 제외된 종목도 남깁니다.
create table if not exists candidates (
  id          bigserial primary key,
  krx_day     date not null,
  symbol      text not null,
  name        text,
  metrics     jsonb not null,   -- 거래대금, 순위, 상승률, 거래량비, 고가대비, 수급 주체 등
  stage       text not null,    -- screened / filtered / selected
  excluded_by text,             -- 제외 사유. 통과했으면 null
  created_at  timestamptz not null default now(),
  unique (krx_day, symbol)
);
create index if not exists candidates_krx_day_idx on candidates (krx_day desc);

-- 최종 선정 종목과 LLM 사유
create table if not exists selections (
  id          bigserial primary key,
  krx_day     date not null,
  symbol      text not null,
  name        text,
  rationale   jsonb,            -- 사유유형 / 요약 / 매수주체 / 악재여부 / 근거링크 / 확신도
  approved    boolean,          -- 텔레그램 승인 여부. null 이면 미응답
  created_at  timestamptz not null default now(),
  unique (krx_day, symbol)
);
create index if not exists selections_krx_day_idx on selections (krx_day desc);

-- 다음 날 결과. 비공개이며 ML 학습용입니다.
-- 쉰 날의 후보도 기록해 "쉬는 게 옳았는가"를 나중에 검증합니다. docs/DECISIONS.md D4
create table if not exists next_day_outcome (
  id          bigserial primary key,
  krx_day     date not null,          -- 매수한 날 (또는 쉬었다면 후보를 낸 날)
  symbol      text not null,
  close_price numeric,                -- 당일 종가
  open_price  numeric,                -- 다음 날 시가
  exit_price  numeric,                -- 실제 청산가. 매매하지 않았으면 null
  exit_kind   text,                   -- take_profit / stop_loss / time / none
  traded      boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (krx_day, symbol)
);
create index if not exists next_day_outcome_krx_day_idx on next_day_outcome (krx_day desc);
