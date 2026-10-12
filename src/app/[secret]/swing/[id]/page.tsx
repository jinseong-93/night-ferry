// 비공개 테마 스윙 추천 상세. 일봉 차트에 매수·손절·목표선을 긋고, 추천 이유와 근거 기사를 보여 줍니다.
//
// 읽기 전용입니다. 버튼이 없습니다 — 승인·주문은 텔레그램으로만 합니다(안전 규칙 2).
// LLM 이 쓴 문장(이유·테마 설명·시황)은 기사 내용이 섞였을 수 있는 데이터입니다. 글자로만 보여 줍니다.
import Link from "next/link";
import { notFound } from "next/navigation";
import { PriceChart, type DayMark, type PriceLine } from "@/app/_components/PriceChart";
import { loadCandles } from "@/app/_lib/candles";
import { krDay, pct, tone } from "@/app/_lib/format";
import { swingPick } from "@/app/_lib/privateData";
import { sellReasonText, signedWon, swingLabel, won } from "@/app/_lib/privateLabels";
import { requireSecret } from "@/app/_lib/privateGate";
import { kstDate } from "@/lib/market";
import { addDays } from "@/modules/calendar/date";

export const dynamic = "force-dynamic";
export const metadata = { title: "테마 스윙 · 밤배", robots: { index: false, follow: false } };

export default async function SwingDetail({ params }: { params: Promise<{ secret: string; id: string }> }) {
  const { secret, id } = await params;
  requireSecret(secret);
  if (!/^\d+$/.test(id)) notFound();
  const p = await swingPick(Number(id));
  if (!p) notFound();

  const pos = p.position;
  const today = kstDate();
  const end = pos?.soldDay ? addDays(pos.soldDay, 14) : today;
  const { candles, error } = await loadCandles(p.symbol, addDays(p.krxDay, -90), end < today ? end : today);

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

  const l = swingLabel(p);
  const ref = bought ?? p.buyHigh;
  const rate = (v: number) => pct(v / ref - 1, 1);

  return (
    <main className="wrap">
      <div className="crumbs"><Link href={`/${secret}?tab=swing`}>← 테마 스윙</Link></div>
      <div className="spread">
        <h1>{p.name} <span className="muted num" style={{ fontSize: 15, fontWeight: 400 }}>{p.symbol}</span></h1>
        <span className={`tag ${l.cls}`}>{l.text}</span>
      </div>
      <div className="row small muted" style={{ marginBottom: 16 }}>
        <span>테마 스윙 · {krDay(p.krxDay)} 추천</span>
        <span className="tag">{p.theme}</span>
      </div>

      {candles.length > 0 ? (
        <PriceChart candles={candles} lines={lines} marks={marks} />
      ) : (
        <div className="chart chart-empty muted small" style={{ height: 160 }}>차트를 불러오지 못했습니다. {error}</div>
      )}

      <h2>가격</h2>
      <dl className="prices">
        <div><dt>매수 상한</dt><dd>{won(p.buyHigh)}</dd></div>
        {bought !== null && <div><dt>매수 체결</dt><dd>{won(bought)} × {pos!.qty}주</dd></div>}
        <div><dt>손절</dt><dd className="down">{won(pos?.stopPrice ?? p.stop)} ({rate(pos?.stopPrice ?? p.stop)})</dd></div>
        <div><dt>목표</dt><dd className="up">{won(pos?.targetPrice ?? p.target)} ({rate(pos?.targetPrice ?? p.target)})</dd></div>
        {pos?.holdUntil && !pos.soldDay && <div><dt>시간 청산</dt><dd>{krDay(pos.holdUntil)} 15:10</dd></div>}
        {pos?.sellPrice && pos.soldDay && (
          <div><dt>매도 · {sellReasonText(pos.sellReason)}</dt><dd>{won(pos.sellPrice)} · {krDay(pos.soldDay)}</dd></div>
        )}
        {p.pnl !== null && p.pnlRate !== null && (
          <div><dt><strong>손익</strong></dt><dd className={tone(p.pnl)}><strong>{pct(p.pnlRate, 2)} · {signedWon(p.pnl)}</strong></dd></div>
        )}
      </dl>
      {!pos && <p className="small muted">매수하지 않은 추천입니다. 주수는 추천 당시 자리 금액 기준 {p.qty}주였습니다.</p>}

      <h2>추천 이유</h2>
      <div className="card">
        {p.reason && <p style={{ margin: 0 }}>{p.reason}</p>}
        {p.themeWhy && <p className="small muted" style={{ margin: "8px 0 0" }}>[{p.theme}] {p.themeWhy}</p>}
        {p.evidence.length > 0 && (
          <ul className="links">
            {p.evidence.map((e) => (
              <li key={e.link || e.title}>
                {e.link.startsWith("http") ? <a href={e.link} target="_blank" rel="noopener noreferrer">{e.title}</a> : e.title}
              </li>
            ))}
          </ul>
        )}
      </div>
      {p.market && (
        <>
          <h2>그날 아침 시황</h2>
          <p className="small muted" style={{ margin: 0 }}>{p.market}</p>
        </>
      )}

      <footer>
        LLM 이 기사로 만든 참고 자료입니다. 손절·목표·주수는 코드가 정한 범위로 자른 값입니다.
        손익은 수수료·거래세를 뺀 금액입니다.
      </footer>
    </main>
  );
}
