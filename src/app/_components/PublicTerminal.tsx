// 공개 메인의 HTS 스타일 패널들. 왼쪽 검색·날짜별 목록, 가운데 차트·이유, 오른쪽 가격·지표. 전부 서버 컴포넌트입니다.
//
// 공개 원칙(CLAUDE.md)을 지킵니다. 실제 매수 여부·수량·손익은 여기 없습니다. publicData.ts 가 애초에 읽지 않습니다.
// LLM 이 쓴 문장(이유·테마 설명)은 기사가 섞였을 수 있는 데이터라 글자로만 보여 줍니다.
import Link from "next/link";
import { PriceChart, type Candle, type DayMark, type HoldSpan, type Overlay, type PriceLine } from "@/app/_components/PriceChart";
import { krDay, pct, tone, 억 } from "@/app/_lib/format";
import type { D1Day, D1DayPick, D1Summary, FilteredDetail, SwingDay, SwingDayPick, UsWatchDay, UsWatchHit } from "@/app/_lib/publicData";
import type { SwingPath } from "@/app/_lib/rulePath";

export type Range = "1m" | "3m" | "6m" | "1y";
export const RANGE_DAYS: Record<Range, number> = { "1m": 31, "3m": 92, "6m": 183, "1y": 365 };
const RANGES: Range[] = ["1m", "3m", "6m", "1y"];
const num = (v: number | null) => (v === null ? "—" : Math.round(v).toLocaleString());
const CONFIDENCE: Record<string, string> = { 높음: "근거 분명", 보통: "근거 보통", 낮음: "근거 약함" };

/** 왼쪽 목록과 가운데가 같은 키로 선택을 맞춥니다. 추천 없는 날도 고를 수 있습니다(이유를 보여 줌). */
export const dayKey = (kind: "d1" | "sw", krxDay: string) => `${kind}-day-${krxDay}`;

// ── 왼쪽 ───────────────────────────────────────────────────────────────

function Item({ href, sel, name, badge, sub, right, rightSub, dim }: {
  href: string; sel: boolean; name: string; badge?: string; sub: string; right: React.ReactNode; rightSub: React.ReactNode; dim?: boolean;
}) {
  return (
    <Link href={href} className={`item${sel ? " sel" : ""}${dim ? " dim" : ""}`} scroll={false}>
      <span className="n">{name}{badge && <span className="badge flat">{badge}</span>}</span>
      <span className="r">{right}</span>
      <span className="s">{sub}</span>
      <span className="rc">{rightSub}</span>
    </Link>
  );
}

/** 목록 위 누적 한 줄. 추천 건수와 시초가 등락(비용 전). 실제 매수·계좌 손익이 아닙니다. */
export function D1SummaryBar({ s }: { s: D1Summary }) {
  return (
    <div className="sumbar">
      <span>추천 <b>{s.picks}</b>건</span>
      {s.avgMove !== null && <span>시초가 평균 <b className={tone(s.avgMove)}>{pct(s.avgMove, 2)}</b></span>}
      {s.upRatio !== null && <span>오른 비율 <b>{Math.round(s.upRatio * 100)}%</b></span>}
      <span className="muted">{s.withOpen < s.picks ? `시초가 ${s.withOpen}건 기준 · ` : ""}비용 전</span>
    </div>
  );
}

export function SwingSummaryBar({ days }: { days: SwingDay[] }) {
  const picks = days.reduce((n, d) => n + d.picks.length, 0);
  const pickDays = days.filter((d) => d.picks.length > 0).length;
  return (
    <div className="sumbar">
      <span>추천 <b>{picks}</b>건</span>
      <span>추천한 날 <b>{pickDays}</b> / {days.length}일</span>
    </div>
  );
}

export function D1List({ days, sel, href }: { days: D1Day[]; sel: string | null; href: (k: string) => string }) {
  if (days.length === 0) return <div className="empty">찾는 기록이 없습니다.</div>;
  return (
    <>
      {days.map((d) => (
        <div key={d.krxDay}>
          <div className="sec">{krDay(d.krxDay)}{d.screened > 0 && <span className="funnel"> · {d.screened.toLocaleString()}→{d.passed}→{d.picks.length}</span>}</div>
          {d.picks.length === 0 ? (
            <Item
              href={href(dayKey("d1", d.krxDay))} sel={sel === dayKey("d1", d.krxDay)} dim
              name={d.status === "paused" ? "쉼" : "추천 없음"} sub={d.note ?? ""} right="" rightSub=""
            />
          ) : d.picks.map((p) => (
            <Item
              key={p.key} href={href(p.key)} sel={sel === p.key} name={p.name} badge={p.rationale?.kind}
              sub={`${p.symbol} · ${p.rationale?.summary ?? "사유 없음"}`}
              right={num(p.close)}
              rightSub={p.open === null
                ? <span className="muted">시초가 집계 전</span>
                : <span className={p.close !== null ? tone(p.open - p.close) : ""}>
                    시초 {num(p.open)}{p.close ? ` (${pct(p.open / p.close - 1, 1)})` : ""}
                  </span>}
            />
          ))}
        </div>
      ))}
    </>
  );
}

export function SwingList({ days, sel, href }: { days: SwingDay[]; sel: string | null; href: (k: string) => string }) {
  if (days.length === 0) return <div className="empty">찾는 기록이 없습니다.</div>;
  return (
    <>
      {days.map((d) => (
        <div key={d.krxDay}>
          <div className="sec">{krDay(d.krxDay)}</div>
          {d.picks.length === 0 ? (
            <Item
              href={href(dayKey("sw", d.krxDay))} sel={sel === dayKey("sw", d.krxDay)} dim
              name={d.status === "pending" ? "공개 예정" : "추천 없음"} sub={d.note ?? ""} right="" rightSub=""
            />
          ) : d.picks.map((p) => (
            <Item
              key={p.key} href={href(p.key)} sel={sel === p.key} name={p.name} badge={p.theme}
              sub={`${p.symbol} · ${p.reason ?? p.theme}`}
              right={`≤ ${num(p.buyHigh)}`}
              rightSub={<><span className="up">{num(p.target)}</span> / <span className="down">{num(p.stop)}</span></>}
            />
          ))}
        </div>
      ))}
    </>
  );
}

// ── 가운데 ─────────────────────────────────────────────────────────────

function Head({ name, symbol, sub, big, bigLabel, range, rangeHref }: {
  name: string; symbol: string; sub: string; big: number | null; bigLabel: string; range: Range; rangeHref: (r: Range) => string;
}) {
  return (
    <div className="head">
      <div>
        <div><span className="nm">{name}</span><span className="cd">{symbol}</span></div>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{sub}</div>
      </div>
      {big !== null && <div><div className="big">{num(big)}</div><div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{bigLabel}</div></div>}
      <nav className="per" aria-label="차트 기간">
        {RANGES.map((x) => <Link key={x} href={rangeHref(x)} className={x === range ? "on" : ""} scroll={false}>{x.toUpperCase()}</Link>)}
      </nav>
    </div>
  );
}

function Chart({ candles, error, lines, marks, spans }: { candles: Candle[]; error: string | null; lines: PriceLine[]; marks: DayMark[]; spans: HoldSpan[] }) {
  return candles.length > 0
    ? (
      <>
        <PriceChart candles={candles} lines={lines} marks={marks} spans={spans} height={460} />
        {spans.length > 0 && <div className="muted" style={{ fontSize: 11, padding: "2px 16px 0" }}>점선 박스는 규칙대로 샀다면 들고 있었을 구간입니다. 빨강은 오름, 파랑은 내림으로 끝났고, 실제 매매 기록이 아닙니다.</div>}
      </>
    )
    : <div className="chart chart-empty muted" style={{ height: 460 }}>차트를 불러오지 못했습니다. {error}</div>;
}

export function D1Center({ d, p, candles, error, range, rangeHref }: {
  d: D1Day; p: D1DayPick; candles: Candle[]; error: string | null; range: Range; rangeHref: (r: Range) => string;
}) {
  const lines: PriceLine[] = [];
  if (p.close !== null) lines.push({ price: p.close, label: "종가", kind: "buy" });
  if (p.open !== null) lines.push({ price: p.open, label: "시초가", kind: "sell" });
  // 규칙상 매매 — 추천일 종가에 사서 다음 거래일 시초가에 팝니다. 실제로 샀는지와 상관없습니다.
  const marks: DayMark[] = [{ time: d.krxDay, label: "매수(종가)", kind: "buy" }];
  if (d.sellDay) marks.push({ time: d.sellDay, label: "매도(시초가)", kind: "sell" });
  const spans: HoldSpan[] = d.sellDay ? [{
    from: d.krxDay, to: d.sellDay,
    tone: p.open === null || p.close === null ? "flat" : p.open > p.close ? "up" : p.open < p.close ? "down" : "flat",
  }] : [];
  const r = p.rationale;
  return (
    <>
      <Head name={p.name} symbol={p.symbol} sub={`종가매매 · ${krDay(d.krxDay)} 추천 · 다음 거래일 시초가 매도`}
        big={p.close} bigLabel="추천일 종가" range={range} rangeHref={rangeHref} />
      <Chart candles={candles} error={error} lines={lines} marks={marks} spans={spans} />
      <div className="why">
        <div>
          <h4>추천 이유</h4>
          {r ? (
            <>
              <span className="tagx">{r.kind}</span><span className="tagx">{CONFIDENCE[r.confidence] ?? r.confidence}</span>
              {!r.durable && <span className="tagx">단발 가능성</span>}
              <div>{r.summary}</div>
              {r.negative && <div className="down" style={{ marginTop: 6, fontSize: 12 }}>불리한 재료: {r.negativeReason || "있음"}</div>}
            </>
          ) : <div className="muted">사유 분석 기록이 없습니다.</div>}
        </div>
        <div>
          <h4>근거</h4>
          {r && r.evidence.length > 0 ? r.evidence.map((e) => <span key={e} className="link">{e}</span>) : <div className="muted">없음</div>}
        </div>
      </div>
    </>
  );
}

export function SwingCenter({ d, p, path, candles, error, range, rangeHref }: {
  d: SwingDay; p: SwingDayPick; path: SwingPath | null; candles: Candle[]; error: string | null; range: Range; rangeHref: (r: Range) => string;
}) {
  const lines: PriceLine[] = [
    { price: p.buyHigh, label: "매수가", kind: "buy" },
    { price: p.target, label: "익절", kind: "target" },
    { price: p.stop, label: "손절", kind: "stop" },
  ];
  // 규칙대로 샀다면의 경로(일봉 추정). 매수가에 안 닿았으면 추천 표시만 남깁니다.
  const marks: DayMark[] = [];
  const spans: HoldSpan[] = [];
  if (path?.bought) {
    marks.push({ time: path.buyDay, label: path.uncertain ? "매수?" : "매수", kind: "buy" });
    if (path.targetDay) marks.push({ time: path.targetDay, label: "익절가 닿음", kind: "pick" });
    if (path.exit) marks.push({ time: path.exit.day, label: path.exit.reason === "stop" ? "손절" : "5거래일째 정리", kind: "sell" });
    const end = path.exit?.day ?? d.endDay;
    if (end) {
      const r = path.exit ? path.exit.price - path.buyPrice : 0;
      spans.push({ from: path.buyDay, to: end, tone: !path.exit ? "flat" : r > 0 ? "up" : r < 0 ? "down" : "flat" });
    }
  } else {
    marks.push({ time: d.krxDay, label: path ? "추천 · 매수가 안 닿음" : "추천", kind: "pick" });
  }
  return (
    <>
      <Head name={p.name} symbol={p.symbol} sub={`테마 스윙 · ${p.theme} · ${krDay(d.krxDay)} 추천`}
        big={p.buyHigh} bigLabel="추천 매수가(상한)" range={range} rangeHref={rangeHref} />
      <Chart candles={candles} error={error} lines={lines} marks={marks} spans={spans} />
      <div className="why">
        <div>
          <h4>추천 이유</h4>
          <span className="tagx">{p.theme}</span>
          {p.reason && <div>{p.reason}</div>}
          {p.themeWhy && <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>[테마] {p.themeWhy}</div>}
        </div>
        <div>
          <h4>근거 기사</h4>
          {p.evidence.length === 0 && <div className="muted">없음</div>}
          {p.evidence.map((e) => e.link.startsWith("http")
            ? <a key={e.link} className="link" href={e.link} target="_blank" rel="noopener noreferrer">{e.title}</a>
            : <span key={e.title} className="link">{e.title}</span>)}
        </div>
      </div>
    </>
  );
}

/** 추천이 없는 날을 골랐을 때 가운데 머리줄과 결론. */
function NoPickHead({ day, title, note }: { day: string; title: string; note: string | null }) {
  return (
    <>
      <div className="head"><div><div><span className="nm">{krDay(day)}</span></div><div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{title}</div></div></div>
      <div className="nopick">
        <div className="big">{title}</div>
        <p>{note}</p>
      </div>
    </>
  );
}

/** 종가매매 추천 없는 날. 차트 대신 무엇이 어떤 조건에 걸렸는지를 바로 보여 줍니다. */
export function D1NoPickCenter({ d, f }: { d: D1Day; f: FilteredDetail | null }) {
  const max = Math.max(1, ...(f?.exclusions.map((e) => e.count) ?? [1]));
  return (
    <>
      <NoPickHead day={d.krxDay} title={d.status === "paused" ? "쉰 날" : "추천 없음"} note={d.note} />
      {d.status === "paused" ? (
        <div className="why one">
          <div>
            <h4>왜 쉬나</h4>
            <div>밤사이 FOMC·CPI 같은 큰 일정이 있거나, 악재 공시·일정 데이터를 확인할 수 없는 날은 사지 않습니다. 확인 못 한 위험을 안고 하룻밤을 넘기지 않기 위해서입니다.</div>
            {f && f.events.length > 0 && <div className="muted" style={{ marginTop: 8 }}>그날 밤 일정 · {f.events.map((e) => e.name).join(", ")}</div>}
          </div>
        </div>
      ) : f && (
        <div className="why">
          <div>
            <h4>어떤 조건에 걸렸나 <span className="muted" style={{ fontWeight: 400 }}>종목마다 처음 걸린 조건</span></h4>
            {f.exclusions.length === 0 && <div className="muted">기록 없음</div>}
            {f.exclusions.map((e) => (
              <div key={e.reason} className="bar">
                <span>{e.reason}</span>
                <span className="track"><i style={{ width: `${(e.count / max) * 100}%` }} /></span>
                <span className="c">{e.count}</span>
              </div>
            ))}
            {f.droppedAtReason.length > 0 && (
              <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                조건은 넘었지만 사유 확인(악재 공시·이유 불명)에서 빠짐 · {f.droppedAtReason.map((x) => x.name ?? x.symbol).join(", ")}
              </div>
            )}
          </div>
          <div>
            <h4>아깝게 빠진 종목 <span className="muted" style={{ fontWeight: 400 }}>조건 하나만 못 넘음</span></h4>
            {f.nearMisses.length === 0 && <div className="muted">없음 — 두 개 이상 조건에 걸렸습니다.</div>}
            {f.nearMisses.map((n) => (
              <div key={n.symbol} className="kv"><span>{n.name ?? n.symbol} <span className="muted">{n.symbol}</span></span><span>{n.reason}</span></div>
            ))}
            {f.events.length > 0 && <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>그날 밤 일정 · {f.events.map((e) => e.name).join(", ")}</div>}
          </div>
        </div>
      )}
    </>
  );
}

/** 테마 스윙 추천 없는 날. 추천하지 않은 이유, 뺀 제안, 그날 아침 시황. */
export function SwingNoPickCenter({ d }: { d: SwingDay }) {
  const title = d.status === "pending" ? "공개 예정" : d.status === "failed" ? "분석 실패" : "추천 없음";
  return (
    <>
      <NoPickHead day={d.krxDay} title={title} note={d.note} />
      {d.status === "none" && (
        <div className="why">
          <div>
            <h4>제안했지만 뺀 종목</h4>
            {(d.dropped ?? []).length === 0 && <div className="muted">없음 — 처음부터 고를 테마가 없었습니다.</div>}
            {(d.dropped ?? []).map((x, i) => (
              <div key={`${x.symbol}-${i}`} className="kv"><span>{x.name ?? x.symbol} <span className="muted">{x.symbol}</span></span><span>{x.why}</span></div>
            ))}
          </div>
          <div>
            <h4>그날 아침 시황</h4>
            <div>{d.market ?? <span className="muted">기록 없음</span>}</div>
          </div>
        </div>
      )}
    </>
  );
}

/** 추천 없는 날 오른쪽. 그날 숫자와 판단 기준. */
export function NoPickRight({ kind, d }: { kind: "d1" | "swing"; d: D1Day | SwingDay }) {
  return (
    <>
      {kind === "d1" && "screened" in d && d.screened > 0 && (
        <>
          <div className="ph">그날 스크리닝</div>
          <div className="box">
            <div className="kv"><span>본 종목</span><span>{d.screened.toLocaleString()}</span></div>
            <div className="kv"><span>조건 통과</span><span>{d.passed}</span></div>
            <div className="kv"><span>최종 추천</span><span>0</span></div>
            <Link href={`/day/${d.krxDay}`} className="more">날짜 상세 화면 →</Link>
          </div>
        </>
      )}
      <div className="ph">판단 기준</div>
      <div className="box muted" style={{ fontSize: 12, lineHeight: 1.7 }}>
        {kind === "d1"
          ? "시가총액·거래대금·상승률·거래량으로 수급을 보고, 양봉·종가 위치·변동폭·과거 이력·악재 공시로 한 번 더 거릅니다. 하나라도 못 넘으면 사지 않습니다."
          : "LLM 이 기사로 테마와 종목을 제안하면 코드가 근거 기사·가격·규모를 다시 확인합니다. 근거가 약하면 고르지 않는 것이 맞는 답입니다."}
        <br /><Link href="/about" className="more">자세히 →</Link>
      </div>
    </>
  );
}

// ── 오른쪽 ─────────────────────────────────────────────────────────────

export function D1Right({ d, p }: { d: D1Day; p: D1DayPick }) {
  const m = p.metrics;
  return (
    <>
      <div className="ph">가격</div>
      <div className="box">
        <div className="kv"><span>추천일 종가 · {krDay(d.krxDay)}</span><span>{num(p.close)}</span></div>
        <div className="kv"><span>다음 날 시초가{d.sellDay ? ` · ${krDay(d.sellDay)}` : ""}</span>
          <span className={p.open !== null && p.close !== null ? tone(p.open - p.close) : "muted"}>{p.open === null ? "집계 전" : num(p.open)}</span></div>
      </div>

      <div className="ph">추천 당시 지표</div>
      <div className="box">
        {m ? (
          <>
            <div className="kv"><span>당일 등락</span><span className={tone(m.changeRate)}>{pct(m.changeRate, 1)}</span></div>
            <div className="kv"><span>거래대금</span><span>{억(m.tradeValue)}</span></div>
            <div className="kv"><span>거래량</span><span>전일의 {m.volumeRatio.toFixed(1)}배</span></div>
            <div className="kv"><span>종가 위치</span><span>당일 범위 {Math.round(m.closePosition * 100)}%</span></div>
            <div className="kv"><span>과거 유사 상황</span><span>{m.pastCount}회</span></div>
          </>
        ) : <div className="muted">지표 기록이 없습니다.</div>}
      </div>

      <div className="ph">그날 스크리닝</div>
      <div className="box">
        <div className="kv"><span>본 종목</span><span>{d.screened.toLocaleString()}</span></div>
        <div className="kv"><span>조건 통과</span><span>{d.passed}</span></div>
        <div className="kv"><span>최종 추천</span><span>{d.picks.length}</span></div>
        <Link href={`/day/${d.krxDay}`} className="more">무엇이 걸러졌는지 보기 →</Link>
      </div>
    </>
  );
}

export function SwingRight({ d, p, path }: { d: SwingDay; p: SwingDayPick; path: SwingPath | null }) {
  const rows = [
    { k: "익절", v: p.target, cls: "up" },
    { k: "매수가", v: p.buyHigh, cls: "" },
    { k: "손절", v: p.stop, cls: "down" },
  ];
  return (
    <>
      <div className="ph">추천 가격 <span className="muted">매수가 대비</span></div>
      <div className="box">
        {rows.map((l) => (
          <div key={l.k} className="lv">
            <span className="k">{l.k}</span>
            <span className={`pv ${l.cls}`}>{num(l.v)}</span>
            <span className={`pc ${tone(l.v / p.buyHigh - 1)}`}>{l.v === p.buyHigh ? "기준" : pct(l.v / p.buyHigh - 1, 1)}</span>
          </div>
        ))}
        <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>매수가는 이 가격 이하에서만 산다는 상한입니다. 모두 추천 당시 값입니다.</div>
      </div>

      <div className="ph">규칙대로였다면 <span className="muted">일봉 추정</span></div>
      <div className="box">
        {path === null ? <div className="muted">일봉이 없어 추정하지 못했습니다.</div>
          : !path.bought ? <div className="muted">추천일 저가가 매수가에 닿지 않아 사지 않았을 날입니다.</div>
          : (
            <>
              <div className="kv"><span>매수 · {krDay(path.buyDay)}</span><span>{num(path.buyPrice)}</span></div>
              {path.exit ? (
                <div className="kv"><span>{path.exit.reason === "stop" ? "손절" : "정리"} · {krDay(path.exit.day)}</span>
                  <span className={tone(path.exit.price - path.buyPrice)}>{num(path.exit.price)} ({pct(path.exit.price / path.buyPrice - 1, 1)})</span></div>
              ) : <div className="kv"><span>정리</span><span className="muted">일봉 집계 전</span></div>}
              {path.targetDay && <div className="kv"><span>익절가 닿음</span><span>{krDay(path.targetDay)}</span></div>}
              <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
                실제 매매가 아니라 규칙을 일봉에 대 본 값입니다(비용 전).
                {path.uncertain && " 시가가 매수가 위였고 장중에만 닿아, 10시 전이었는지는 모릅니다."}
                {path.targetDay && " 익절가는 알림만 보내는 규칙이라 정리에 넣지 않았습니다."}
              </div>
            </>
          )}
      </div>

      <div className="ph">기간</div>
      <div className="box">
        <div className="kv"><span>추천일</span><span>{krDay(d.krxDay)}</span></div>
        <div className="kv"><span>정리일 (5거래일째)</span><span>{d.endDay ? krDay(d.endDay) : "—"}</span></div>
        <div className="kv"><span>테마</span><span>{p.theme}</span></div>
      </div>

      <div className="ph">규칙</div>
      <div className="box muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
        09:00~10:00 매수가 이하 지정가 매수 → 손절가에 닿으면 자동 손절, 익절가에 닿으면 알림 → 5거래일째 15:10 남은 물량 정리.
      </div>
    </>
  );
}

// ── 미국 관찰 ──────────────────────────────────────────────────────────
// 매매하지 않는 관찰 목록입니다. 이평선 눌림목 모양 조건은 src/modules/backtest/maScan.ts 에 있습니다.

const usd = (v: number) => `$${v.toFixed(2)}`;

export function UsList({ days, sel, href }: { days: UsWatchDay[]; sel: string | null; href: (k: string) => string }) {
  if (days.length === 0) return <div className="empty">아직 스캔 기록이 없습니다.</div>;
  return (
    <>
      {days.map((d) => (
        <div key={d.usDay}>
          <div className="sec">{krDay(d.usDay)} 미국 장{d.scanned > 0 && <span className="funnel"> · {d.scanned}→{d.hits.length}</span>}</div>
          {d.hits.length === 0
            ? <div className="item dim"><span className="n">조건에 맞는 종목 없음</span></div>
            : d.hits.map((h) => (
              <Item
                key={h.key} href={href(h.key)} sel={sel === h.key} name={h.symbol} badge={`${h.daysSinceRecover}일째`}
                sub={h.name} right={usd(h.close)}
                rightSub={<span className={tone(h.dayMove)}>{pct(h.dayMove, 1)} · 20일선 {pct(h.aboveShort, 1)}</span>}
              />
            ))}
        </div>
      ))}
    </>
  );
}

/** 이동평균선(종가). 앞쪽 n−1 개는 값이 없어 빠집니다. */
function maLine(candles: readonly Candle[], n: number): { time: string; value: number }[] {
  const out: { time: string; value: number }[] = [];
  let sum = 0;
  candles.forEach((k, i) => {
    sum += k.close;
    if (i >= n) sum -= candles[i - n]!.close;
    if (i >= n - 1) out.push({ time: k.time, value: Math.round((sum / n) * 100) / 100 });
  });
  return out;
}

export function UsCenter({ d, h, candles }: { d: UsWatchDay; h: UsWatchHit; candles: Candle[] }) {
  const overlays: Overlay[] = [
    { label: "20일선", main: true, points: maLine(candles, 20) },
    { label: "60일선", main: false, points: maLine(candles, 60) },
  ];
  // 두 선 위로 돌아온 날. 기준일에서 회복 일수만큼 거슬러 갑니다.
  const i = candles.findIndex((k) => k.time === d.usDay);
  const back = i >= 0 ? candles[i - h.daysSinceRecover + 1] : undefined;
  const marks: DayMark[] = back ? [{ time: back.time, label: "회복", kind: "buy" }] : [];
  return (
    <>
      <div className="head">
        <div>
          <div><span className="nm">{h.name}</span><span className="cd">{h.symbol}</span></div>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>미국 관찰 · {h.sector} · {krDay(d.usDay)} 미국 장 기준</div>
        </div>
        <div><div className="big">{usd(h.close)}</div><div className="muted" style={{ fontSize: 11, marginTop: 2 }}>기준일 종가</div></div>
      </div>
      {candles.length > 0
        ? (
          <>
            <PriceChart candles={candles} marks={marks} overlays={overlays} usd height={460} />
            <div className="muted" style={{ fontSize: 11, padding: "2px 16px 0" }}>굵은 선은 20일선, 흐린 선은 60일선입니다. 최근에 20일선 아래로 내려갔다가 두 선 위로 돌아온 모양입니다.</div>
          </>
        )
        : <div className="chart chart-empty muted" style={{ height: 460 }}>차트 일봉이 없습니다(90일 지난 기록은 지웁니다).</div>}
    </>
  );
}

export function UsRight({ d, h }: { d: UsWatchDay; h: UsWatchHit }) {
  const rows: [string, React.ReactNode][] = [
    ["오늘 등락", <span key="a" className={tone(h.dayMove)}>{pct(h.dayMove, 1)}</span>],
    ["최근 5일", <span key="b" className={tone(h.fiveDayMove)}>{pct(h.fiveDayMove, 1)}</span>],
    ["20일선 대비", pct(h.aboveShort, 1)],
    ["60일선 대비", pct(h.aboveLong, 1)],
    ["최근 눌림 최저", <span key="c" className="down">{pct(h.deepestDip, 1)}</span>],
    ["두 선 위 회복", `${h.daysSinceRecover}일째`],
    ["20일 평균 거래대금", `$${Math.round(h.avgTradeValue / 1e6).toLocaleString()}M`],
  ];
  return (
    <>
      <div className="ph">지금 모양 <span className="muted">{krDay(d.usDay)} 종가</span></div>
      <div className="box">
        {rows.map(([k, v]) => <div key={k} className="kv"><span>{k}</span><span>{v}</span></div>)}
      </div>
      <div className="ph">시장</div>
      <div className="box">
        <div className="kv"><span>S&amp;P500 지수</span>
          <span>{d.spxAboveMa60 === null ? "—" : d.spxAboveMa60 ? "60일선 위" : <span className="down">60일선 아래</span>}</span></div>
      </div>
      <UsRule />
    </>
  );
}

export function UsRule() {
  return (
    <>
      <div className="ph">고르는 조건</div>
      <div className="box muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
        S&amp;P500 종목 중 60일선이 올라가는 중이고, 최근 10거래일 안에 20일선 아래로 마감한 날이 있었는데,
        지금은 20일선·60일선 둘 다 위에 있는 종목입니다. 오늘 ±3%·5일 ±8% 안에서 잠잠하고, 20일선보다 5% 넘게 떠나지 않았으며,
        20일 평균 거래대금이 2,000만 달러 이상이어야 합니다.
        <br /><br />
        관찰용 목록이며 매수 신호가 아닙니다. 2020~2026 백테스트에서 이 모양을 산 결과는 아무 날에나 산 것보다 낫지 않았습니다.
      </div>
    </>
  );
}
