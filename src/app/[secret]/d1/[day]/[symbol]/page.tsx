// 비공개 종가매매(D1) 추천 상세. 일봉 차트에 매수·매도를 표시하고, 추천 당시 지표와 상승 사유를 보여 줍니다.
//
// 읽기 전용입니다. 버튼이 없습니다 — 승인·주문은 텔레그램으로만 합니다(안전 규칙 2).
import Link from "next/link";
import { notFound } from "next/navigation";
import { PriceChart, type DayMark, type PriceLine } from "@/app/_components/PriceChart";
import { loadCandles } from "@/app/_lib/candles";
import { krDay, pct, tone, 억 } from "@/app/_lib/format";
import { tradeOne } from "@/app/_lib/privateData";
import { d1Label, signedWon, won } from "@/app/_lib/privateLabels";
import { requireSecret } from "@/app/_lib/privateGate";
import { kstDate } from "@/lib/market";
import { addDays } from "@/modules/calendar/date";

export const dynamic = "force-dynamic";
export const metadata = { title: "종가매매 · 밤배", robots: { index: false, follow: false } };

export default async function D1Detail({ params }: { params: Promise<{ secret: string; day: string; symbol: string }> }) {
  const { secret, day, symbol } = await params;
  requireSecret(secret);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{6}$/.test(symbol)) notFound();
  const r = await tradeOne(day, symbol);
  if (!r) notFound();

  const today = kstDate();
  const end = r.sellDay ? addDays(r.sellDay, 14) : addDays(day, 14);
  const { candles, error } = await loadCandles(symbol, addDays(day, -90), end < today ? end : today);

  const bought = r.buyStatus === "sent";
  const lines: PriceLine[] = [];
  if (bought && r.buyPrice) lines.push({ price: r.buyPrice, label: "매수", kind: "buy" });
  if (bought && r.sellPrice) lines.push({ price: r.sellPrice, label: "매도", kind: "sell" });
  const marks: DayMark[] = [{ time: day, label: bought ? "매수" : "추천", kind: bought ? "buy" : "pick" }];
  if (bought && r.sellDay) marks.push({ time: r.sellDay, label: "매도", kind: "sell" });

  const l = d1Label(r);
  const m = r.metrics;
  const rt = r.rationale;

  return (
    <main className="wrap">
      <div className="crumbs"><Link href={`/${secret}?tab=d1`}>← 종가매매</Link></div>
      <div className="spread">
        <h1>{r.name ?? symbol} <span className="muted num" style={{ fontSize: 15, fontWeight: 400 }}>{symbol}</span></h1>
        <span className={`tag ${l.cls}`}>{l.text}</span>
      </div>
      <p className="small muted" style={{ marginTop: 0, marginBottom: 16 }}>종가매매 · {krDay(day)} 추천 · 다음 거래일 시초가 매도</p>

      {candles.length > 0 ? (
        <PriceChart candles={candles} lines={lines} marks={marks} />
      ) : (
        <div className="chart chart-empty muted small" style={{ height: 160 }}>차트를 불러오지 못했습니다. {error}</div>
      )}

      {m && (
        <>
          <h2>추천 당시 지표</h2>
          <dl className="prices">
            <div><dt>상승률</dt><dd className={tone(m.changeRate)}>{pct(m.changeRate, 1)}</dd></div>
            <div><dt>거래량</dt><dd>전일의 {m.volumeRatio.toFixed(1)}배</dd></div>
            <div><dt>거래대금</dt><dd>{억(m.tradeValue)}</dd></div>
            <div><dt>종가 위치</dt><dd>저가 0% · 고가 100% 중 {Math.round(m.closePosition * 100)}%</dd></div>
          </dl>
        </>
      )}

      <h2>매매</h2>
      <dl className="prices">
        <div><dt>추천 당시 종가</dt><dd>{r.close !== null ? won(r.close) : "—"}</dd></div>
        {bought && (
          <>
            <div><dt>매수</dt><dd>{r.buyPrice !== null ? `${won(r.buyPrice)} × ${r.buyQty ?? 0}주` : "—"}{r.buyPriceIsEstimate && " (주문가)"}</dd></div>
            <div>
              <dt>매도{r.sellDay ? ` · ${krDay(r.sellDay)}` : ""}</dt>
              <dd>{r.sellPrice !== null ? `${won(r.sellPrice)} × ${r.sellQty ?? 0}주` : "미청산"}{r.sellPriceIsEstimate && r.sellPrice !== null && " (주문가)"}</dd>
            </div>
          </>
        )}
        {r.pnl !== null && r.pnlRate !== null && (
          <div><dt><strong>손익</strong></dt><dd className={tone(r.pnl)}><strong>{pct(r.pnlRate, 2)} · {signedWon(r.pnl)}</strong></dd></div>
        )}
      </dl>

      <h2>오른 이유</h2>
      {rt ? (
        <div className="card">
          <div className="row small">
            <span className="tag">{rt.kind}</span>
            <span className="tag">확신 {rt.confidence}</span>
            {!rt.durable && <span className="tag">단발 가능성</span>}
          </div>
          <p style={{ margin: "8px 0 0" }}>{rt.summary}</p>
          {rt.negative && <p className="small down" style={{ margin: "6px 0 0" }}>불리한 재료: {rt.negativeReason || "있음"}</p>}
          {rt.evidence.length > 0 && <ul className="links">{rt.evidence.map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>
      ) : (
        <p className="small muted">사유 분석 기록이 없습니다.</p>
      )}

      <footer>
        LLM 이 공시·뉴스로 정리한 참고 자료입니다. 매수 여부는 규칙과 본인 승인이 정했습니다.
        손익은 수수료·거래세를 뺀 금액이고, 체결 기록이 없으면 주문가로 계산합니다.
      </footer>
    </main>
  );
}
