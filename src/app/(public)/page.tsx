// 홈. 날짜별 추천 기록. 종가매매는 추천 종목·이유·종가·다음 날 시초가, 테마 스윙은 추천 당시 매수가·익절가·손절가.
// 종목을 누르면 그 자리에 이유와 차트가 펼쳐집니다. 추천이 없는 날은 이유를 적습니다. 프로젝트 설명은 /about.
//
// 읽기 전용입니다(CLAUDE.md 안전 규칙 2). 실제로 샀는지·수량·손익은 보여 주지 않습니다(publicData.ts).
import Link from "next/link";
import { PriceChart, type DayMark, type PriceLine } from "@/app/_components/PriceChart";
import { loadPublicCandles } from "@/app/_lib/candles";
import { krDay, pct, tone, 억 } from "@/app/_lib/format";
import { d1Days, swingDays, type D1Day, type D1DayPick, type SwingDay, type SwingDayPick } from "@/app/_lib/publicData";
import { kstDate } from "@/lib/market";
import { addDays } from "@/modules/calendar/date";

export const dynamic = "force-dynamic";

type Tab = "d1" | "swing";
const CONFIDENCE_LABEL: Record<string, string> = { 높음: "근거 분명", 보통: "근거 보통", 낮음: "근거 약함" };
const won = (v: number | null) => (v === null ? "—" : v.toLocaleString());

/** 선택한 종목 아래에 펼치는 차트. 선정일 앞 석 달 ~ 정리일 뒤 열흘. */
async function Chart({ symbol, from, end, marks, lines }: {
  symbol: string; from: string; end: string; marks: DayMark[]; lines: PriceLine[];
}) {
  const today = kstDate();
  const to = addDays(end, 10) < today ? addDays(end, 10) : today;
  const { candles, error } = await loadPublicCandles(symbol, addDays(from, -90), to);
  if (candles.length === 0) {
    return <div className="chart chart-empty muted small" style={{ height: 300 }}>차트를 불러오지 못했습니다{error ? ` (${error})` : ""}.</div>;
  }
  return <PriceChart candles={candles} marks={marks} lines={lines} height={300} />;
}

function D1Reason({ p }: { p: D1DayPick }) {
  const r = p.rationale;
  return (
    <>
      {p.metrics && (
        <div className="row small num">
          <span className={tone(p.metrics.changeRate)}>당일 {pct(p.metrics.changeRate)}</span>
          <span className="muted">거래대금 {억(p.metrics.tradeValue)}</span>
          <span className="muted">거래량 {p.metrics.volumeRatio.toFixed(1)}배</span>
          {p.metrics.pastCount > 0 && <span className="muted">과거 유사 {p.metrics.pastCount}회</span>}
        </div>
      )}
      {r ? (
        <>
          <div className="row small" style={{ marginTop: 8 }}>
            <span className="tag">{r.kind}</span>
            <span className="tag">{CONFIDENCE_LABEL[r.confidence] ?? r.confidence}</span>
            {!r.durable && <span className="tag">단발 가능성</span>}
          </div>
          <p className="small" style={{ margin: "8px 0 0" }}>{r.summary}</p>
          {r.negative && <p className="small down" style={{ margin: "6px 0 0" }}>불리한 재료: {r.negativeReason || "있음"}</p>}
          {r.evidence.length > 0 && (
            <ul className="muted small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {r.evidence.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
        </>
      ) : <p className="muted small" style={{ margin: "8px 0 0" }}>사유 분석 기록이 없습니다.</p>}
    </>
  );
}

function D1DayCard({ d, sel, href }: { d: D1Day; sel: string | null; href: (k: string | null) => string }) {
  return (
    <section className="day">
      <div className="dayhead">
        <span className="date num">{krDay(d.krxDay)}</span>
        {d.screened > 0 && <span className="funnel">{d.screened.toLocaleString()} → {d.passed} → {d.picks.length}</span>}
      </div>
      {d.picks.length === 0 ? (
        <p className="none small">{d.status === "paused" ? "🛑" : "📭"} 추천 없음 — {d.note}</p>
      ) : (
        <div className="picks">
          <div className="phead small muted"><span>종목</span><span>종가</span><span>다음 날 시초가</span></div>
          {d.picks.map((p) => {
            const open = p.key === sel;
            return (
              <div key={p.key} className={`prow${open ? " on" : ""}`}>
                <Link href={href(open ? null : p.key)} scroll={false} className="pline">
                  <span><span className="pick">{p.name}</span> <span className="muted small num">{p.symbol}</span></span>
                  <span className="num">{won(p.close)}</span>
                  <span className={`num ${p.open !== null && p.close !== null ? tone(p.open - p.close) : "muted"}`}>
                    {p.open === null ? "집계 전" : won(p.open)}
                  </span>
                </Link>
                {!open && p.rationale?.summary && <p className="small muted brief">{p.rationale.summary}</p>}
                {open && (
                  <div className="detail">
                    <D1Reason p={p} />
                    <Chart
                      symbol={p.symbol} from={d.krxDay} end={d.sellDay ?? d.krxDay}
                      marks={[{ time: d.krxDay, label: "추천(종가)", kind: "pick" }, ...(d.sellDay ? [{ time: d.sellDay, label: "다음 날 시초가", kind: "sell" as const }] : [])]}
                      lines={[
                        ...(p.close !== null ? [{ price: p.close, label: "종가", kind: "buy" as const }] : []),
                        ...(p.open !== null ? [{ price: p.open, label: "시초가", kind: "sell" as const }] : []),
                      ]}
                    />
                    <p className="small" style={{ margin: "8px 0 0" }}><Link href={`/day/${d.krxDay}`} className="muted">그날 무엇이 걸러졌는지 보기 →</Link></p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function SwingDayCard({ d, sel, href }: { d: SwingDay; sel: string | null; href: (k: string | null) => string }) {
  const rate = (p: SwingDayPick, v: number) => pct(v / p.buyHigh - 1);
  return (
    <section className="day">
      <div className="dayhead">
        <span className="date num">{krDay(d.krxDay)}</span>
        {d.endDay && <span className="funnel">정리일 {krDay(d.endDay)}</span>}
      </div>
      {d.picks.length === 0 ? (
        <p className="none small">{d.status === "pending" ? `⏳ ${d.note}` : `📭 추천 없음 — ${d.note}`}</p>
      ) : (
        <div className="picks">
          <div className="phead sw small muted"><span>종목 · 테마</span><span>매수가</span><span>익절가</span><span>손절가</span></div>
          {d.picks.map((p) => {
            const open = p.key === sel;
            return (
              <div key={p.key} className={`prow${open ? " on" : ""}`}>
                <Link href={href(open ? null : p.key)} scroll={false} className="pline sw">
                  <span><span className="pick">{p.name}</span> <span className="muted small">{p.theme}</span></span>
                  <span className="num">≤ {won(p.buyHigh)}</span>
                  <span className="num up">{won(p.target)} <span className="small">({rate(p, p.target)})</span></span>
                  <span className="num down">{won(p.stop)} <span className="small">({rate(p, p.stop)})</span></span>
                </Link>
                {!open && p.reason && <p className="small muted brief">{p.reason}</p>}
                {open && (
                  <div className="detail">
                    {p.reason && <p className="small" style={{ margin: 0 }}>{p.reason}</p>}
                    {p.themeWhy && <p className="small muted" style={{ margin: "6px 0 0" }}>테마: {p.themeWhy}</p>}
                    {p.evidence.length > 0 && (
                      <ul className="muted small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                        {p.evidence.map((e) => (
                          <li key={e.title}>{e.link ? <a href={e.link} target="_blank" rel="noreferrer">{e.title}</a> : e.title}</li>
                        ))}
                      </ul>
                    )}
                    <Chart
                      symbol={p.symbol} from={d.krxDay} end={d.endDay ?? d.krxDay}
                      marks={[{ time: d.krxDay, label: "추천", kind: "pick" }, ...(d.endDay ? [{ time: d.endDay, label: "5거래일째", kind: "sell" as const }] : [])]}
                      lines={[
                        { price: p.buyHigh, label: "매수가", kind: "buy" },
                        { price: p.target, label: "익절", kind: "target" },
                        { price: p.stop, label: "손절", kind: "stop" },
                      ]}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; sel?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = sp.tab === "swing" ? "swing" : "d1";
  const sel = sp.sel ?? null;
  const href = (t: Tab, k: string | null = null) => {
    const u = new URLSearchParams();
    if (t !== "d1") u.set("tab", t);
    if (k) u.set("sel", k);
    const s = u.toString();
    return s ? `/?${s}` : "/";
  };

  return (
    <main className="wrap wide">
      <div className="hero">
        <div>
          <h1>밤배 (Night Ferry)</h1>
          <p className="muted small" style={{ margin: 0 }}>알고리즘이 고른 종목과 그 이유를 날짜별로 기록합니다. 종목을 누르면 차트가 열립니다.</p>
        </div>
        <Link href="/about" className="cta">이 프로젝트는? →</Link>
      </div>

      <nav className="seg" aria-label="매매법">
        <Link href={href("d1")} className={tab === "d1" ? "on" : ""}>종가매매</Link>
        <Link href={href("swing")} className={tab === "swing" ? "on" : ""}>테마 스윙</Link>
      </nav>
      <p className="muted small" style={{ margin: "10px 0 0" }}>
        {tab === "d1"
          ? "장 마감 무렵 수급이 몰린 종목을 종가에 사서 다음 날 시초가에 파는 방식입니다. 기록은 다음 날 09:10 뒤에 올라옵니다."
          : "아침 기사로 테마를 골라 정해진 매수가·익절가·손절가로 최대 5거래일 들고 가는 방식입니다. 추천은 5거래일이 끝난 뒤에 올라옵니다."}
      </p>

      {tab === "d1" ? <D1List sel={sel} href={(k) => href("d1", k)} /> : <SwingList sel={sel} href={(k) => href("swing", k)} />}

      <footer>
        알고리즘 선정 기록이며 투자 권유가 아닙니다. 과거 성과가 미래를 보장하지 않습니다.
        <br />
        실제 매수 여부·잔고·수량·수익률은 공개하지 않습니다. 가격은 추천 당시 값과 시장 가격입니다.
      </footer>
    </main>
  );
}

async function D1List({ sel, href }: { sel: string | null; href: (k: string | null) => string }) {
  const days = await d1Days();
  if (days.length === 0) return <p className="muted small" style={{ marginTop: 24 }}>아직 공개할 기록이 없습니다.</p>;
  return (
    <>
      <div className="days">{days.map((d) => <D1DayCard key={d.krxDay} d={d} sel={sel} href={href} />)}</div>
      <p className="muted small" style={{ marginTop: 8 }}>날짜 옆 숫자는 <strong>본 종목 → 조건 통과 → 최종 추천</strong> 순입니다.</p>
    </>
  );
}

async function SwingList({ sel, href }: { sel: string | null; href: (k: string | null) => string }) {
  const days = await swingDays();
  if (days.length === 0) return <p className="muted small" style={{ marginTop: 24 }}>아직 공개할 기록이 없습니다.</p>;
  return (
    <>
      <div className="days">{days.map((d) => <SwingDayCard key={d.krxDay} d={d} sel={sel} href={href} />)}</div>
      <p className="muted small" style={{ marginTop: 8 }}>매수가는 이 가격 이하에서만 산다는 상한, 익절·손절가는 추천 당시 값입니다.</p>
    </>
  );
}
