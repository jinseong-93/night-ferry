// 비공개 매매 기록. **아는 사람만 아는 주소**로 들어옵니다.
//
// 경로를 코드에 박지 않고 `PRIVATE_PAGE_PATH` 환경변수에서 읽습니다.
// 저장소를 공개하면 박아둔 경로는 그대로 노출됩니다. 환경변수면 그렇지 않습니다.
//
// 한계는 분명합니다. 주소를 아는 사람은 누구나 봅니다. 주소가 브라우저
// 기록·북마크·referer 로 샐 수 있고 시도 횟수 제한도 없습니다.
// 비밀번호보다 약하지만, 본인 혼자 쓰는 화면이라 편의를 택했습니다.
//
// 공개 웹(/)과 달리 잔고·주문·수익률을 보여줍니다. 공개 원칙(CLAUDE.md)은
// 공개 웹에만 적용됩니다.
import { notFound } from "next/navigation";
import { krDay, pct, tone } from "@/app/_lib/format";
import { summarize, tradeHistory } from "@/app/_lib/privateData";

export const dynamic = "force-dynamic";
export const metadata = { title: "매매 기록 · 밤배", robots: { index: false, follow: false } };

const won = (v: number) => `${Math.round(v).toLocaleString()}원`;

/** 매수까지 갔는지를 한 단어로. 왜 안 샀는지가 중요합니다. */
function buyLabel(r: { buyStatus: string | null; approved: boolean | null }): { text: string; cls: string } {
  if (r.buyStatus === "sent") return { text: "매수", cls: "up" };
  if (r.buyStatus === "failed") return { text: "주문 실패", cls: "down" };
  if (r.buyStatus === "dry_run") return { text: "모의", cls: "flat" };
  if (r.approved === false) return { text: "쉼 선택", cls: "flat" };
  if (r.approved === null) return { text: "미승인", cls: "flat" };
  return { text: "미매수", cls: "flat" };
}

export default async function PrivatePage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const expected = process.env["PRIVATE_PAGE_PATH"];
  // 설정이 없으면 열지 않습니다. 누락이 구멍이 되면 안 됩니다(안전 규칙 5).
  if (!expected || secret !== expected) notFound();

  const rows = await tradeHistory(60);
  const s = summarize(rows);

  return (
    <main className="wrap">
      <h1>매매 기록</h1>
      <p className="muted small" style={{ marginTop: 0 }}>
        본인만 보는 화면입니다. 공개 웹에는 이 정보가 없습니다.
        주소를 아는 사람은 누구나 볼 수 있으니 공유하지 마세요.
      </p>

      <div className="card" style={{ marginTop: 20 }}>
        <ul className="bars">
          <li><span>추천</span><span className="num">{s.recommended}건</span></li>
          <li><span>매수</span><span className="num">{s.bought}건</span></li>
          <li><span>청산 완료</span><span className="num">{s.closed}건</span></li>
          <li>
            <span>승률</span>
            <span className="num">{s.closed > 0 ? `${((s.wins / s.closed) * 100).toFixed(1)}% (${s.wins}/${s.closed})` : "—"}</span>
          </li>
          <li>
            <span><strong>누적 손익</strong></span>
            <span className={`num ${tone(s.totalPnl)}`}><strong>{s.totalPnl >= 0 ? "+" : ""}{won(s.totalPnl)}</strong></span>
          </li>
        </ul>
        <p className="muted small" style={{ margin: "10px 0 0" }}>
          수수료 0.0140527% ×2 와 거래세 0.20% 를 뺀 금액입니다.
        </p>
      </div>

      <h2>일자별</h2>
      {rows.length === 0 ? (
        <p className="muted small">아직 기록이 없습니다.</p>
      ) : (
        rows.map((r) => {
          const b = buyLabel(r);
          return (
            <div className="card" key={`${r.krxDay}-${r.symbol}`}>
              <div className="spread">
                <h3>
                  <span className="muted small num" style={{ marginRight: 8 }}>{krDay(r.krxDay)}</span>
                  {r.name ?? r.symbol}
                </h3>
                <span className={`tag ${b.cls}`}>{b.text}</span>
              </div>

              <ul className="bars" style={{ marginTop: 10 }}>
                <li>
                  <span className="muted">추천 당시 종가</span>
                  <span className="num">{r.close !== null ? won(r.close) : "—"}</span>
                </li>
                {r.buyStatus === "sent" && (
                  <>
                    <li>
                      <span className="muted">매수</span>
                      <span className="num">
                        {r.buyPrice !== null ? won(r.buyPrice) : "—"} × {r.buyQty ?? 0}주
                        {r.buyPriceIsEstimate && <span className="muted"> (주문가)</span>}
                      </span>
                    </li>
                    <li>
                      <span className="muted">매도 {r.sellDay ? `· ${krDay(r.sellDay)}` : ""}</span>
                      <span className="num">
                        {r.sellPrice !== null ? `${won(r.sellPrice)} × ${r.sellQty ?? 0}주` : "미청산"}
                        {r.sellPriceIsEstimate && r.sellPrice !== null && <span className="muted"> (주문가)</span>}
                      </span>
                    </li>
                    {r.pnl !== null && r.pnlRate !== null && (
                      <li>
                        <span><strong>손익</strong></span>
                        <span className={`num ${tone(r.pnl)}`}>
                          <strong>{pct(r.pnlRate, 2)} · {r.pnl >= 0 ? "+" : ""}{won(r.pnl)}</strong>
                        </span>
                      </li>
                    )}
                  </>
                )}
              </ul>

              {r.rationale && (
                <div style={{ marginTop: 10 }}>
                  <div className="row small">
                    <span className="tag">{r.rationale.kind}</span>
                    <span className="tag">확신 {r.rationale.confidence}</span>
                    {!r.rationale.durable && <span className="tag">단발 가능성</span>}
                  </div>
                  <p className="small" style={{ margin: "8px 0 0" }}>{r.rationale.summary}</p>
                  {r.rationale.negative && (
                    <p className="small down" style={{ margin: "6px 0 0" }}>
                      불리한 재료: {r.rationale.negativeReason || "있음"}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      <footer>
        체결 기록이 없으면 주문가로 표시하고 <span className="muted">(주문가)</span> 를 붙입니다.
        시간외·NXT 수동 매수는 체결 조회에 안 잡히는 경우가 있습니다.
      </footer>
    </main>
  );
}
