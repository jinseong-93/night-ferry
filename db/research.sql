-- 연구용 DB 스키마. 실전 런타임이 읽지 않는 백테스트·분석 데이터만 둡니다.
--
-- 운영 DB(Supabase)에는 적용하지 않습니다. 무료 한도(500MB)를 넘겨 2026-10-03 에
-- 옮겼습니다. 적용은 npm run db:init:research 로 하며, 그때 schema.sql 도 함께
-- 적용됩니다. 연구 스크립트가 stocks·disclosures·next_day_outcome 같은 운영 테이블의
-- 사본도 읽기 때문입니다(npm run research:sync 로 채웁니다).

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

-- ── VI 발동 (VI 규칙 검증용) ────────────────────────────────────────────

-- 종목별로 조회한 결과. VI 가 없었어도 0건으로 남겨 "조회 안 함"과 구분합니다.
-- 전체 목록 조회는 30건에서 잘려 정규장 VI 가 빠지므로 종목별로만 받습니다.
-- 대상은 VI 를 뺀 나머지 D1 규칙을 모두 통과한 종목입니다(npm run vi:collect).
create table if not exists vi_checks (
  trade_day     date not null,
  code          text not null,
  events        int not null,         -- 그날 VI 건수 (장 마감 뒤 포함)
  before_cutoff boolean not null,     -- 15:30 이전 발동이 있었나. 규칙은 이것만 봅니다
  checked_at    timestamptz not null default now(),
  primary key (trade_day, code)
);

create table if not exists vi_events (
  trade_day  date not null,
  code       text not null,
  at         text not null,           -- 발동 시각 HHMMSS
  kind       text,                    -- 1 정적 · 2 동적 (추정)
  price      int,
  deviation  numeric,                 -- 기준가 대비 괴리율(%)
  primary key (trade_day, code, at)
);

-- ── 미국 주식 일봉 (이평선 눌림목 매매의 미국 검증용, 2026-11-06) ──────────
-- KIS 해외주식 기간별시세(HHDFS76240000, 수정주가)로 채웁니다. npm run us:collect
-- 날짜는 미국 동부 날짜입니다. 가격은 1/10000 달러 정수(수정주가가 소수 넷째 자리까지라 센트로는 깎임),
-- 거래대금은 달러입니다.
create table if not exists us_daily_prices (
  symbol      text not null,
  trade_day   date not null,
  open        bigint not null,
  high        bigint not null,
  low         bigint not null,
  close       bigint not null,
  volume      bigint not null,
  trade_value bigint not null,
  primary key (symbol, trade_day)
);
create index if not exists us_daily_prices_day_idx on us_daily_prices (trade_day);

-- 종목별 수집 상태. 어느 거래소·표기로 받았는지도 남깁니다(다시 찾지 않게).
create table if not exists us_collect_progress (
  symbol      text primary key,
  exch        text,
  kis_symbol  text,
  from_day    date not null,
  to_day      date not null,
  rows        int not null default 0,
  status      text not null,     -- done / failed / not_found
  error       text,
  updated_at  timestamptz not null default now()
);

-- 지수 일봉(SPX 등). 시장 필터에 씁니다. 가격 단위는 us_daily_prices 와 같습니다.
create table if not exists us_index_daily (
  index_code  text not null,
  trade_day   date not null,
  open        bigint not null,
  high        bigint not null,
  low         bigint not null,
  close       bigint not null,
  primary key (index_code, trade_day)
);
