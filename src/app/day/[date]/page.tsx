// 날짜 상세. 그날 알고리즘이 무엇을 보고 무엇을 골랐는지 보여줍니다.
//
// 청산이 끝나기 전에는 dayDetail 이 null 을 돌려주고 404 가 됩니다.
// 아직 들고 있는 종목을 보여주면 기록이 아니라 매매 신호가 됩니다.
import Link from "next/link";
import { notFound } from "next/navigation";
import { krDay, pct, tone, 억 } from "@/app/_lib/format";
import { dayDetail } from "@/app/_lib/publicData";

export const revalidate = 300;

const CONFIDENCE_LABEL: Record<string, string> = {
  높음: "근거 분명",
  보통: "근거 보통",
  낮음: "근거 약함",
};

export default async function DayPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();

  const d = await dayDetail(date);
  if (!d) notFound();

  return (
    <main className="wrap">
      <p className="small">
        <Link href="/" className="muted">← 기록 목록</Link>
      </p>
      <h1>{krDay(d.krxDay)}</h1>
      <p className="muted small" style={{ marginTop: 0 }}>
        본 종목 {d.screened.toLocaleString()}개 → 조건 통과 {d.passed}개 → 최종 {d.picks.length}개
      </p>

      {d.events.length > 0 && (
        <>
          <h2>그날 밤 일정</h2>
          <ul className="bars">
            {d.events.map((e) => (
              <li key={e.name}>
                <span>{e.name}</span>
                <span className="muted">{e.importance === 3 ? "중요도 상" : "중요도 중"}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>선정 종목</h2>
      {d.picks.length === 0 ? (
        <p className="muted small">조건을 만족하는 종목이 없어 쉬었습니다.</p>
      ) : (
        d.picks.map((p) => (
          <div className="card" key={p.symbol}>
            <div className="spread">
              <h3 className="pick">{p.name ?? p.symbol}</h3>
              <span className="muted small num">{p.symbol}</span>
            </div>

            {p.metrics && (
              <div className="row small num" style={{ marginTop: 8 }}>
                <span className={tone(p.metrics.changeRate)}>{pct(p.metrics.changeRate)}</span>
                <span className="muted">거래대금 {억(p.metrics.tradeValue)}</span>
                <span className="muted">거래량 {p.metrics.volumeRatio.toFixed(1)}배</span>
                <span className="muted">종가위치 {Math.round(p.metrics.closePosition * 100)}%</span>
                {p.metrics.pastCount > 0 && (
                  <span className="muted">과거 유사 {p.metrics.pastCount}회</span>
                )}
              </div>
            )}

            {p.rationale ? (
              <div style={{ marginTop: 10 }}>
                <div className="row small">
                  <span className="tag">{p.rationale.kind}</span>
                  <span className="tag">
                    {CONFIDENCE_LABEL[p.rationale.confidence] ?? p.rationale.confidence}
                  </span>
                  {!p.rationale.durable && <span className="tag">단발 가능성</span>}
                </div>
                <p className="small" style={{ margin: "8px 0 0" }}>{p.rationale.summary}</p>
                {p.rationale.negative && (
                  <p className="small down" style={{ margin: "6px 0 0" }}>
                    불리한 재료: {p.rationale.negativeReason || "있음"}
                  </p>
                )}
                {p.rationale.evidence.length > 0 && (
                  <ul className="muted small" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                    {p.rationale.evidence.map((e) => <li key={e}>{e}</li>)}
                  </ul>
                )}
              </div>
            ) : (
              <p className="muted small" style={{ margin: "10px 0 0" }}>사유 분석 기록이 없습니다.</p>
            )}
          </div>
        ))
      )}

      {d.exclusions.length > 0 && (
        <>
          <h2>무엇이 걸러졌나</h2>
          <ul className="bars">
            {d.exclusions.map((e) => (
              <li key={e.reason}>
                <span>{e.reason}</span>
                <span className="num muted">{e.count.toLocaleString()}개</span>
              </li>
            ))}
          </ul>
          <p className="muted small" style={{ marginTop: 8 }}>
            종목마다 가장 먼저 걸린 조건 하나로 셌습니다.
          </p>
        </>
      )}

      <footer>
        알고리즘 선정 기록이며 투자 권유가 아닙니다. 실제 매수 여부·수량·성과는 공개하지 않습니다.
      </footer>
    </main>
  );
}
