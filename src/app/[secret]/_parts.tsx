// 비공개 HTS 화면의 패널들. 왼쪽 목록, 가운데 차트·이유, 오른쪽 가격대·보유·타임라인. 전부 서버 컴포넌트입니다.
//
// LLM 이 쓴 문장(이유·테마 설명·시황)은 기사가 섞였을 수 있는 데이터입니다. 글자로만 보여 줍니다.
import Link from "next/link";
import { PriceChart, type Candle, type DayMark, type PriceLine } from "@/app/_components/PriceChart";
import type { Quote } from "@/app/_lib/accounts";
import { krDay, pct, tone, 억 } from "@/app/_lib/format";
import type { SwingPickView, TimelineItem, TradeResult } from "@/app/_lib/privateData";
import { d1Label, sellReasonText, signedWon, swingLabel, won } from "@/app/_lib/privateLabels";

export type Range = "1m" | "3m" | "6m" | "1y";
export const RANGE_DAYS: Record<Range, number> = { "1m": 31, "3m": 92, "6m": 183, "1y": 365 };
const RANGES: Range[] = ["1m", "3m", "6m", "1y"];

const num = (v: number) => Math.round(v).toLocaleString();
export const d1Key = (r: { krxDay: string; symbol: string }) => `${r.krxDay}_${r.symbol}`;

// ── 왼쪽 ───────────────────────────────────────────────────────────────

function Item({ href, sel, name, badge, sub, right, rightSub }: {
  href: string; sel: boolean; name: string; badge: { text: string; cls: string }; sub: string;
  right: React.ReactNode; rightSub: React.ReactNode;
}) {
  return (
    <Link href={href} className={`item${sel ? " sel" : ""}`} scroll={false}>
      <span className="n">{name}<span className={`badge ${badge.cls}`}>{badge.text}</span></span>
      <span className="r">{right}</span>
      <span className="s">{sub}</span>
      <span className="rc">{rightSub}</span>
    </Link>
  );
}

/** 지금 값 대비 비율. 값이 없으면 대시. */
function Change({ q, base }: { q: Quote | undefined; base?: number | null }) {
  if (!q) return <span className="muted">—</span>;
  const ref = base ?? q.prevClose;
  if (!ref) return <span className="muted">—</span>;
  const r = q.price / ref - 1;
  return <span className={tone(r)}>{pct(r, 2)}</span>;
}

export function SwingList({ holding, todayPicks, past, quotes, selId, href }: {
  holding: SwingPickView[]; todayPicks: SwingPickView[]; past: SwingPickView[];
  quotes: Map<string, Quote>; selId: number | null; href: (id: number) => string;
}) {
  const row = (p: SwingPickView, live: boolean) => {
    const q = quotes.get(p.symbol);
    const done = p.pnlRate !== null;
    return (
      <Item
        key={p.id} href={href(p.id)} sel={p.id === selId} name={p.name} badge={swingLabel(p)}
        sub={`${p.theme} · ${krDay(p.krxDay)}`}
        right={live && q ? num(q.price) : done ? signedWon(p.pnl!) : num(p.buyHigh)}
        rightSub={live ? <Change q={q} base={p.position?.buyPrice} /> : done ? <span className={tone(p.pnlRate!)}>{pct(p.pnlRate!, 2)}</span> : <span className="muted">매수 상한</span>}
      />
    );
  };
  return (
    <>
      <div className="sec">보유 중</div>
      {holding.length ? holding.map((p) => row(p, true)) : <div className="empty">보유 종목이 없습니다.</div>}
      <div className="sec">오늘 추천</div>
      {todayPicks.length ? todayPicks.map((p) => row(p, true)) : <div className="empty">오늘 추천이 없습니다.</div>}
      <div className="sec">지난 추천</div>
      {past.length ? past.map((p) => row(p, false)) : <div className="empty">기록이 없습니다.</div>}
    </>
  );
}

export function D1List({ rows, selKey, href }: { rows: TradeResult[]; selKey: string | null; href: (key: string) => string }) {
  if (rows.length === 0) return <div className="empty">아직 기록이 없습니다.</div>;
  return (
    <>
      <div className="sec">선정 기록</div>
      {rows.map((r) => (
        <Item
          key={d1Key(r)} href={href(d1Key(r))} sel={d1Key(r) === selKey} name={r.name ?? r.symbol} badge={d1Label(r)}
          sub={`${r.rationale?.kind ?? "사유 없음"} · ${krDay(r.krxDay)}`}
          right={r.pnl !== null ? signedWon(r.pnl) : r.close !== null ? num(r.close) : "—"}
          rightSub={r.pnlRate !== null ? <span className={tone(r.pnlRate)}>{pct(r.pnlRate, 2)}</span> : <span className="muted">종가</span>}
        />
      ))}
    </>
  );
}

// ── 가운데 ─────────────────────────────────────────────────────────────

function Head({ name, symbol, sub, price, base, refLabel, range, rangeHref }: {
  name: string; symbol: string; sub: string; price: number | null; base: number | null; refLabel: string;
  range: Range; rangeHref: (r: Range) => string;
}) {
  const r = price && base ? price / base - 1 : null;
  return (
    <div className="head">
      <div>
        <div><span className="nm">{name}</span><span className="cd">{symbol}</span></div>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{sub}</div>
      </div>
      {price !== null && <div className={`big ${r !== null ? tone(r) : ""}`}>{num(price)}</div>}
      {r !== null && base !== null && price !== null && (
        <div className={`chg ${tone(r)}`}>
          {r >= 0 ? "▲" : "▼"} {num(Math.abs(price - base))} ({pct(r, 2)}) <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{refLabel}</span>
        </div>
      )}
      <nav className="per" aria-label="차트 기간">
        {RANGES.map((x) => <Link key={x} href={rangeHref(x)} className={x === range ? "on" : ""} scroll={false}>{x.toUpperCase()}</Link>)}
      </nav>
    </div>
  );
}

function Chart({ candles, error, lines, marks }: { candles: Candle[]; error: string | null; lines: PriceLine[]; marks: DayMark[] }) {
  return candles.length > 0
    ? <PriceChart candles={candles} lines={lines} marks={marks} height={460} />
    : <div className="chart chart-empty muted" style={{ height: 460 }}>차트를 불러오지 못했습니다. {error}</div>;
}

export function SwingCenter({ p, price, candles, error, range, rangeHref }: {
  p: SwingPickView; price: number | null; candles: Candle[]; error: string | null; range: Range; rangeHref: (r: Range) => string;
}) {
  const pos = p.position;
  const bought = pos?.buyPrice ?? null;
  const lines: PriceLine[] = [
    bought !== null ? { price: bought, label: "매수", kind: "buy" } : { price: p.buyHigh, label: "매수 상한", kind: "buy" },
    { price: pos?.stopPrice ?? p.stop, label: "손절", kind: "stop" },
    { price: pos?.targetPrice ?? p.target, label: "목표", kind: "target" },
  ];
  if (pos?.sellPrice) lines.push({ price: pos.sellPrice, label: "매도", kind: "sell" });
  const marks: DayMark[] = [{ time: p.krxDay, label: "추천", kind: "pick" }];
  if (pos?.boughtDay && pos.boughtDay !== p.krxDay) marks.push({ time: pos.boughtDay, label: "매수", kind: "buy" });
  if (pos?.soldDay) marks.push({ time: pos.soldDay, label: "매도", kind: "sell" });
  marks.sort((a, b) => a.time.localeCompare(b.time));
  const shown = pos?.status === "closed" ? pos.sellPrice : price;

  return (
    <>
      <Head
        name={p.name} symbol={p.symbol} sub={`${p.theme} · ${krDay(p.krxDay)} 추천`}
        price={shown} base={bought ?? p.buyHigh} refLabel={bought !== null ? "매수가 대비" : "매수 상한 대비"}
        range={range} rangeHref={rangeHref}
      />
      <Chart candles={candles} error={error} lines={lines} marks={marks} />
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
          {p.market && <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>아침 시황 · {p.market}</div>}
        </div>
      </div>
    </>
  );
}

export function D1Center({ r, price, candles, error, range, rangeHref }: {
  r: TradeResult; price: number | null; candles: Candle[]; error: string | null; range: Range; rangeHref: (r: Range) => string;
}) {
  const bought = r.buyStatus === "sent";
  const lines: PriceLine[] = [];
  if (bought && r.buyPrice) lines.push({ price: r.buyPrice, label: "매수", kind: "buy" });
  if (bought && r.sellPrice) lines.push({ price: r.sellPrice, label: "매도", kind: "sell" });
  const marks: DayMark[] = [{ time: r.krxDay, label: bought ? "매수" : "선정", kind: bought ? "buy" : "pick" }];
  if (bought && r.sellDay) marks.push({ time: r.sellDay, label: "매도", kind: "sell" });
  const rt = r.rationale;
  return (
    <>
      <Head
        name={r.name ?? r.symbol} symbol={r.symbol} sub={`종가매매 · ${krDay(r.krxDay)} 선정 · 다음 거래일 시초가 매도`}
        price={price} base={r.close} refLabel="선정일 종가 대비" range={range} rangeHref={rangeHref}
      />
      <Chart candles={candles} error={error} lines={lines} marks={marks} />
      <div className="why">
        <div>
          <h4>오른 이유</h4>
          {rt ? (
            <>
              <span className="tagx">{rt.kind}</span><span className="tagx">확신 {rt.confidence}</span>
              {!rt.durable && <span className="tagx">단발 가능성</span>}
              <div>{rt.summary}</div>
              {rt.negative && <div className="down" style={{ marginTop: 6, fontSize: 12 }}>불리한 재료: {rt.negativeReason || "있음"}</div>}
            </>
          ) : <div className="muted">사유 분석 기록이 없습니다.</div>}
        </div>
        <div>
          <h4>근거</h4>
          {rt && rt.evidence.length > 0 ? rt.evidence.map((e) => <span key={e} className="link">{e}</span>) : <div className="muted">없음</div>}
        </div>
      </div>
    </>
  );
}

// ── 오른쪽 ─────────────────────────────────────────────────────────────

function Timeline({ items }: { items: TimelineItem[] }) {
  if (items.length === 0) return <div className="muted">기록이 없습니다.</div>;
  return (
    <div className="tl">
      {items.map((t, i) => <div key={i}><span className="t">{t.at}</span><span className={t.tone === "flat" ? "" : t.tone}>{t.text}</span></div>)}
    </div>
  );
}

export function SwingRight({ p, price, timeline }: { p: SwingPickView; price: number | null; timeline: TimelineItem[] }) {
  const pos = p.position;
  const ref = pos?.buyPrice ?? p.buyHigh;
  const stop = pos?.stopPrice ?? p.stop;
  const target = pos?.targetPrice ?? p.target;
  const closed = pos?.status === "closed";
  const now = closed ? pos!.sellPrice : price;
  const levels = [
    { k: "목표", v: target, cls: "up" },
    ...(now !== null ? [{ k: closed ? "매도" : "현재", v: now, cls: now >= ref ? "up" : "down", cur: true }] : []),
    { k: pos?.buyPrice ? "매수" : "매수 상한", v: ref, cls: "" },
    { k: "손절", v: stop, cls: "down" },
  ].sort((a, b) => b.v - a.v);
  const at = now !== null ? Math.min(1, Math.max(0, (now - stop) / (target - stop))) : null;

  return (
    <>
      <div className="ph">가격대 <span className="muted">{pos?.buyPrice ? "매수가" : "매수 상한"} 대비</span></div>
      <div className="box">
        {levels.map((l) => (
          <div key={l.k} className={`lv${"cur" in l ? " cur" : ""}`}>
            <span className="k">{l.k}</span>
            <span className={`pv ${l.cls}`}>{num(l.v)}</span>
            <span className={`pc ${tone(l.v / ref - 1)}`}>{pct(l.v / ref - 1, 1)}</span>
          </div>
        ))}
        {at !== null && (
          <>
            <div className="range">
              <span className="fill" style={{ width: `${at * 100}%`, background: now! >= ref ? "var(--up)" : "var(--down)", opacity: 0.6 }} />
              <i style={{ left: `${at * 100}%` }} />
            </div>
            <div className="rangelab">
              <span>손절까지 {pct(stop / now! - 1, 1)}</span><span>목표까지 {pct(target / now! - 1, 1)}</span>
            </div>
          </>
        )}
      </div>

      <div className="ph">보유</div>
      <div className="box">
        {pos && pos.buyPrice ? (
          <>
            <div className="kv"><span>수량</span><span>{pos.qty}주 @ {num(pos.buyPrice)}</span></div>
            {now !== null && <div className="kv"><span>{closed ? "청산 금액" : "평가금액"}</span><span>{won(now * pos.qty)}</span></div>}
            {closed && p.pnl !== null && p.pnlRate !== null
              ? <div className="kv"><span>손익 · {sellReasonText(pos.sellReason)}</span><span className={tone(p.pnl)}>{signedWon(p.pnl)} ({pct(p.pnlRate, 2)})</span></div>
              : now !== null && <div className="kv"><span>평가손익</span><span className={tone(now - pos.buyPrice)}>{signedWon((now - pos.buyPrice) * pos.qty)}</span></div>}
            {!closed && pos.holdUntil && <div className="kv"><span>시간 청산</span><span>{krDay(pos.holdUntil)} 15:10</span></div>}
            {closed && pos.soldDay && <div className="kv"><span>매도일</span><span>{krDay(pos.soldDay)}</span></div>}
          </>
        ) : (
          <div className="muted">{pos?.status === "buying" ? "매수 주문이 아직 체결되지 않았습니다." : `매수하지 않은 추천입니다. 추천 당시 ${p.qty}주 기준.`}</div>
        )}
      </div>

      <div className="ph">타임라인</div>
      <div className="box"><Timeline items={timeline} /></div>
    </>
  );
}

export function D1Right({ r, timeline }: { r: TradeResult; timeline: TimelineItem[] }) {
  const m = r.metrics;
  const bought = r.buyStatus === "sent";
  return (
    <>
      <div className="ph">선정 당시 지표</div>
      <div className="box">
        {m ? (
          <>
            <div className="kv"><span>상승률</span><span className={tone(m.changeRate)}>{pct(m.changeRate, 1)}</span></div>
            <div className="kv"><span>거래량</span><span>전일의 {m.volumeRatio.toFixed(1)}배</span></div>
            <div className="kv"><span>거래대금</span><span>{억(m.tradeValue)}</span></div>
            <div className="kv"><span>종가 위치</span><span>당일 범위 {Math.round(m.closePosition * 100)}%</span></div>
          </>
        ) : <div className="muted">지표 기록이 없습니다.</div>}
      </div>

      <div className="ph">매매</div>
      <div className="box">
        <div className="kv"><span>선정일 종가</span><span>{r.close !== null ? won(r.close) : "—"}</span></div>
        {bought ? (
          <>
            <div className="kv"><span>매수</span><span>{r.buyPrice !== null ? `${num(r.buyPrice)} × ${r.buyQty ?? 0}` : "—"}{r.buyPriceIsEstimate && " (주문가)"}</span></div>
            <div className="kv"><span>매도{r.sellDay ? ` · ${krDay(r.sellDay)}` : ""}</span><span>{r.sellPrice !== null ? `${num(r.sellPrice)} × ${r.sellQty ?? 0}` : "미청산"}</span></div>
            {r.pnl !== null && r.pnlRate !== null && <div className="kv"><span>손익</span><span className={tone(r.pnl)}>{signedWon(r.pnl)} ({pct(r.pnlRate, 2)})</span></div>}
          </>
        ) : <div className="muted" style={{ paddingTop: 6 }}>매수하지 않았습니다 · {d1Label(r).text}</div>}
      </div>

      <div className="ph">타임라인</div>
      <div className="box"><Timeline items={timeline} /></div>
    </>
  );
}
