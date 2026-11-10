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
--
-- 일봉·분봉·투자자별 매매동향은 db/research.sql 로 옮겼습니다(연구용 로컬 DB).
-- 종목 마스터는 실전 스크리닝의 하드 제외에 쓰여 여기 남습니다.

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

-- ── 뉴스 (사유 규칙 검증용) ────────────────────────────────────────────

-- 사유 분석 때 받은 네이버 뉴스. 브리핑이 쓰고 버리던 것을 남깁니다.
-- 네이버 검색은 최신 30건만 주므로 과거 뉴스를 나중에 다시 받을 수 없습니다.
-- 최종 통과 종목만 쌓습니다(하루 1~2종목). context-notes.md 2026-10-04.
create table if not exists news_items (
  id          bigserial primary key,
  krx_day     date not null,
  symbol      text not null,
  title       text not null,
  description text,
  link        text not null,
  created_at  timestamptz not null default now(),
  unique (krx_day, symbol, link)
);
create index if not exists news_items_symbol_idx on news_items (symbol, krx_day);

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

-- ── 테마 스윙 (docs/THEME_PLAN.md) ─────────────────────────────────────
--
-- D1 과 계좌가 따로라 주문도 따로 둡니다. D1 매도는 orders 의 매수 기록으로 팔 종목을 정하고
-- 하루 주문 한도도 orders 로 셉니다. 섞으면 D1 이 테마 계좌 종목을 팔려 하거나 한도에 걸립니다.

-- 정지 스위치. 누적 손실 한도(평가액 45만원 아래)에 걸리면 켜지고, 본인이 명령으로 풉니다.
create table if not exists swing_settings (
  id            int primary key default 1,
  paused        boolean not null default false,
  paused_reason text,
  updated_at    timestamptz not null default now()
);
insert into swing_settings (id) values (1) on conflict (id) do nothing;

-- 날짜별 08:00 분석. LLM 입력 요약·원본 출력·버린 항목을 남겨 나중에 판단을 되짚습니다.
create table if not exists swing_briefs (
  krx_day    date primary key,
  /** drafted / sent / failed */
  status     text not null default 'drafted',
  input      jsonb,
  output     jsonb,
  /** 코드가 버린 항목과 이유. [{symbol, why}] */
  dropped    jsonb,
  message_id int,
  created_at timestamptz not null default now()
);

-- 추천 종목. 제안값(suggested)과 코드가 자른 값(buy_high·target·stop)을 둘 다 둡니다.
create table if not exists swing_picks (
  id           bigserial primary key,
  krx_day      date not null,
  symbol       text not null,
  name         text,
  theme        text not null,
  reason       text,
  /** 근거 기사. [{title, link}] */
  evidence     jsonb,
  /** LLM 이 낸 원래 값. {buyLow, buyHigh, target, stop} */
  suggested    jsonb,
  buy_high     int not null,
  target       int not null,
  stop         int not null,
  qty          int not null,
  /** pending / approved / skipped / expired */
  response     text not null default 'pending',
  responded_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (krx_day, symbol)
);

-- 보유. 매수 주문부터 청산까지 한 줄입니다.
create table if not exists swing_positions (
  id                 bigserial primary key,
  pick_id            bigint not null unique references swing_picks (id),
  symbol             text not null,
  /** buying / open / closing / closed / cancelled */
  status             text not null,
  qty                int not null,
  buy_price          int,
  bought_day         date,
  stop_price         int not null,
  target_price       int not null,
  /** order(거래소에 건 스톱) / watch(5분 감시 + 시장가). 스톱이 거부되면 watch 로 바뀝니다 */
  stop_mode          text not null default 'order',
  stop_order_no      text,
  stop_orgno         text,
  /** 스톱 주문을 건 날. 당일만 유효할 수 있어 날이 바뀌면 다시 겁니다 */
  stop_order_day     date,
  stop_note          text,
  buy_order_no       text,
  buy_orgno          text,
  sell_order_no      text,
  target_alerted_day date,
  /** 이 날 15:10 에 시간 청산합니다(매수일 포함 5거래일째) */
  hold_until         date,
  /** stop / target / time / swap / manual */
  sell_reason        text,
  sell_price         int,
  sold_day           date,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists swing_positions_status_idx on swing_positions (status);

-- 주문. 보내기 전에 먼저 기록하고 idem_key 가 겹치면 건너뜁니다(안전 규칙 3).
create table if not exists swing_orders (
  id              bigserial primary key,
  idem_key        text not null unique,
  created_at      timestamptz not null default now(),
  krx_day         date not null,
  position_id     bigint references swing_positions (id),
  symbol          text not null,
  side            text not null,
  /** buy / stop / cancel / sell */
  kind            text not null,
  qty             int not null,
  price           int,
  cond_price      int,
  /** reserved / sent / failed / dry_run */
  status          text not null,
  dry_run         boolean not null,
  broker_order_no text,
  broker_orgno    text,
  error           text
);
create index if not exists swing_orders_krx_day_idx on swing_orders (krx_day desc);

-- ── LLM 사용량 ──────────────────────────────────────────────────────────
-- 호출 1건 = 1행. 비용은 그때 단가로 계산해 마이크로달러(1e-6 USD) 정수로 둡니다.
-- 나중에 단가가 바뀌어도 지난 기록이 바뀌지 않게 합니다. 모르는 모델이면 비용은 null 입니다.
create table if not exists llm_usage (
  id                 bigserial primary key,
  created_at         timestamptz not null default now(),
  purpose            text not null,
  model              text not null,
  input_tokens       integer not null,
  output_tokens      integer not null,
  cache_write_tokens integer not null default 0,
  cache_read_tokens  integer not null default 0,
  web_searches       integer not null default 0,
  cost_micro_usd     bigint
);
create index if not exists llm_usage_created_at_idx on llm_usage (created_at desc);

-- ── 미국 관찰 탭 (src/modules/usScan) ─────────────────────────────────
-- 매매와 관계없는 관찰 목록입니다. 공개 화면이 읽습니다. 일봉 원본은 저장하지 않고 관찰 종목의 차트용 일봉만 둡니다.

-- KIS 해외 시세의 거래소·표기. exch 가 null 이면 못 찾음(사흘 뒤 다시 찾음)
create table if not exists us_listing (
  symbol     text primary key,
  exch       text,
  kis_symbol text,
  checked_at timestamptz not null default now()
);

-- 데이터 기준일(미국 동부 날짜)마다 한 줄. next_index 로 끊긴 곳부터 이어 갑니다
create table if not exists us_scan_runs (
  us_day         date primary key,
  next_index     integer not null default 0,
  done           boolean not null default false,
  scanned        integer not null default 0,
  hits           integer not null default 0,
  failed         integer not null default 0,
  spx_above_ma60 boolean,
  lease_until    timestamptz,
  started_at     timestamptz,
  finished_at    timestamptz
);

-- 조건에 맞은 종목. 비율은 소수(0.012 = 1.2%), 가격은 달러. bars 는 [날짜,시,고,저,종,거래량] 배열
create table if not exists us_scan_hits (
  us_day             date not null,
  symbol             text not null,
  name               text not null,
  sector             text not null,
  close              double precision not null,
  day_move           double precision not null,
  five_day_move      double precision not null,
  above_short        double precision not null,
  above_long         double precision not null,
  deepest_dip        double precision not null,
  days_since_recover integer not null,
  avg_trade_value    bigint not null,
  bars               jsonb not null default '[]'::jsonb,
  primary key (us_day, symbol)
);

-- 새 테이블은 RLS 가 꺼진 채 생깁니다(CLAUDE.md). 앱은 소유자(postgres)라 정책 없이 켜도 읽고 씁니다.
alter table swing_settings enable row level security;
alter table swing_briefs enable row level security;
alter table swing_picks enable row level security;
alter table swing_positions enable row level security;
alter table swing_orders enable row level security;
alter table llm_usage enable row level security;
alter table us_listing enable row level security;
alter table us_scan_runs enable row level security;
alter table us_scan_hits enable row level security;

-- ── 마이그레이션 ────────────────────────────────────────────────────────
--
-- 주의: 위의 create table if not exists 는 테이블이 이미 있으면 통째로 건너뜁니다.
-- 즉 기존 테이블에 컬럼을 추가하지 않습니다. 컬럼을 새로 넣을 때는
-- create 문과 함께 아래에 alter 문도 적어야 합니다. 둘 다 있어야
-- 새 DB(create 로 생성)와 기존 DB(alter 로 추가) 모두에서 같은 결과가 납니다.

alter table stocks add column if not exists group_code text not null default '';
-- 지수업종 대·중·소분류. 업종 동반 상승 연구(두 번째 바구니 B)에 씁니다. "0000"(미분류)은 null.
alter table stocks add column if not exists sector_l text;
alter table stocks add column if not exists sector_m text;
alter table stocks add column if not exists sector_s text;
