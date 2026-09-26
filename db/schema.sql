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
-- 과거 이력 규칙이 읽는 값. 비용을 뺀 순수익입니다.
--
-- 총수익이 아니라 순수익이어야 합니다. D1 의 "과거 평균 +0.5% 이상" 기준값이
-- 백테스트에서 순수익으로 보정된 값이라, 총수익과 비교하면 왕복 비용(약 0.23%p)
-- 만큼 규칙이 느슨해집니다.
alter table next_day_outcome add column if not exists net_return numeric;
create index if not exists next_day_outcome_symbol_idx on next_day_outcome (symbol);

-- ── 백테스트 (로드맵 2단계) ─────────────────────────────────────────────

-- 종목 마스터. KIS 공개 마스터 파일(kospi_code.mst / kosdaq_code.mst)에서 채웁니다.
-- D1 하드 제외 조건 대부분이 여기 플래그로 해결됩니다.
-- 주의: 현재 상장 종목만 들어 있어 상장폐지 종목이 빠집니다(생존 편향).
create table if not exists stocks (
  code            text primary key,      -- 단축코드 6자리
  name            text not null,
  market          text not null,         -- KOSPI / KOSDAQ
  group_code      text not null,         -- ST=주식 EF=ETF EN=ETN RT=리츠 ...
  -- 제외 플래그
  is_spac         boolean not null default false,
  is_preferred    boolean not null default false,  -- 우선주
  is_etp          boolean not null default false,  -- ETF / ETN
  is_managed      boolean not null default false,  -- 관리종목
  is_suspended    boolean not null default false,  -- 거래정지
  is_liquidating  boolean not null default false,  -- 정리매매
  warn_level      text,                            -- 시장경고 구분
  is_warn_pending boolean not null default false,  -- 경고예고
  is_unfaithful   boolean not null default false,  -- 불성실공시
  is_overheated   boolean not null default false,  -- 단기과열
  -- 참고 정보
  listed_shares   bigint,
  market_cap      bigint,                -- 억원 단위 (마스터 파일 기준)
  par_value       int,
  listed_date     date,
  updated_at      timestamptz not null default now()
);
create index if not exists stocks_market_idx on stocks (market);

-- 과거 일봉. inquire-daily-itemchartprice 로 채웁니다.
-- 거래대금(trade_value)을 API 가 직접 주므로 계산하지 않습니다.
create table if not exists daily_prices (
  code        text not null,
  trade_day   date not null,
  open        int not null,
  high        int not null,
  low         int not null,
  close       int not null,
  volume      bigint not null,
  trade_value bigint not null,   -- 거래대금(원)
  -- 락 구분 코드. 권리락·배당락 등이 있는 날은 전일 대비 계산이 왜곡됩니다.
  flag_code   text,
  split_rate  numeric,
  primary key (code, trade_day)
);
create index if not exists daily_prices_day_idx on daily_prices (trade_day desc);
create index if not exists daily_prices_day_value_idx on daily_prices (trade_day desc, trade_value desc);

-- 수집 진행 상태. 중간에 끊겨도 이어서 받기 위한 것입니다.
create table if not exists collect_progress (
  code        text primary key,
  from_day    date not null,
  to_day      date not null,
  rows        int not null default 0,
  status      text not null,     -- done / failed
  error       text,
  updated_at  timestamptz not null default now()
);

-- ── 공시 (2차 정성 필터 검증용) ─────────────────────────────────────────

-- DART 공시. 종가매매에서 "왜 올랐는가"를 설명하는 1차 근거입니다.
-- 브리프 3.4 의 "이유 불명 제외" 가설을 검증하는 데 씁니다.
create table if not exists disclosures (
  rcept_no    text primary key,      -- 접수번호
  corp_code   text not null,
  corp_name   text not null,
  stock_code  text,                  -- 상장사만. 비상장은 빈 값
  corp_cls    text,                  -- Y=유가 K=코스닥 N=코넥스 E=기타
  report_nm   text not null,
  flr_nm      text,                  -- 제출인
  rcept_dt    date not null,         -- 접수일자
  rm          text,
  created_at  timestamptz not null default now()
);
create index if not exists disclosures_stock_dt_idx on disclosures (stock_code, rcept_dt);
create index if not exists disclosures_dt_idx on disclosures (rcept_dt);

-- 공시 수집 진행 상태. 날짜 단위로 재개합니다.
create table if not exists disclosure_progress (
  rcept_dt   date primary key,
  rows       int not null default 0,
  status     text not null,          -- done / failed
  error      text,
  updated_at timestamptz not null default now()
);

-- ── 투자자별 매매동향 (D1 수급 조건 검증용) ──────────────────────────────

-- 종목별 일자별 외국인·기관·개인 순매수.
-- 금액 단위는 백만원입니다(API 원본 그대로).
-- 전 종목이 아니라 D1 후보가 된 적 있는 종목만 모읍니다. API 가 30일씩만
-- 주어 전 종목이면 6시간이 넘습니다.
create table if not exists investor_flows (
  code          text not null,
  trade_day     date not null,
  close         int,
  foreign_qty   bigint,          -- 외국인 순매수 수량
  inst_qty      bigint,          -- 기관계 순매수 수량
  person_qty    bigint,          -- 개인 순매수 수량
  foreign_amt   bigint,          -- 외국인 순매수 대금(백만원)
  inst_amt      bigint,          -- 기관계 순매수 대금(백만원)
  person_amt    bigint,          -- 개인 순매수 대금(백만원)
  primary key (code, trade_day)
);
create index if not exists investor_flows_day_idx on investor_flows (trade_day desc);

create table if not exists flow_progress (
  code       text primary key,
  from_day   date not null,
  to_day     date not null,
  rows       int not null default 0,
  status     text not null,
  error      text,
  updated_at timestamptz not null default now()
);

-- ── 분봉 (D2 청산 규칙 검증용) ──────────────────────────────────────────

-- 청산일 장 초반 분봉. D2 의 "갭 +a% 익절 / -b% 손절 / 아니면 시간 청산" 은
-- 일봉으로 검증할 수 없습니다. 일봉에는 시가가 하나뿐이라 세 경우가 전부
-- "시가에 판다"로 붕괴하기 때문입니다. 파는 시점을 구분하려면 분봉이 필요합니다.
--
-- 전 종목이 아니라 실제 매수 후보가 된 (종목, 청산일) 조합만 모읍니다.
create table if not exists minute_bars (
  code       text not null,
  trade_day  date not null,
  hhmm       text not null,     -- HHMM (예: 0905)
  open       int not null,
  high       int not null,
  low        int not null,
  close      int not null,
  volume     bigint not null,
  primary key (code, trade_day, hhmm)
);
create index if not exists minute_bars_day_idx on minute_bars (trade_day, code);

create table if not exists minute_progress (
  code       text not null,
  trade_day  date not null,
  rows       int not null default 0,
  status     text not null,
  error      text,
  updated_at timestamptz not null default now(),
  primary key (code, trade_day)
);

-- ── 승인 (5단계 notifier) ──────────────────────────────────────────────

-- 텔레그램 승인 상태. 서버리스는 메모리가 안 남아 DB 에 둡니다.
-- 15:40 에 후보를 보내고, 버튼을 누르면 여기가 바뀌고,
-- 매수 사이클이 이걸 읽어 실제로 삽니다.
create table if not exists approvals (
  krx_day     date primary key,
  /** pending / approved / rejected / expired */
  status      text not null default 'pending',
  /** 후보 전체. [{symbol,name,close,reason,market}] */
  candidates  jsonb not null,
  /** 승인된 종목코드 목록. 전체 승인이면 후보 전부 */
  approved    jsonb,
  message_id  int,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);

-- ── 마이그레이션 ────────────────────────────────────────────────────────
--
-- 주의: 위의 create table if not exists 는 테이블이 이미 있으면 통째로 건너뜁니다.
-- 즉 기존 테이블에 컬럼을 추가하지 않습니다. 컬럼을 새로 넣을 때는
-- create 문과 함께 아래에 alter 문도 적어야 합니다. 둘 다 있어야
-- 새 DB(create 로 생성)와 기존 DB(alter 로 추가) 모두에서 같은 결과가 납니다.

alter table stocks add column if not exists group_code text not null default '';
