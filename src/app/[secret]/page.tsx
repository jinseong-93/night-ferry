// 비공개 첫 화면. 테마 스윙·종가매매 추천과 보유를 모아 보고, 종목을 누르면 차트·이유 상세로 갑니다.
//
// 경로를 코드에 박지 않고 `PRIVATE_PAGE_PATH` 환경변수에서 읽습니다.
// 저장소를 공개하면 박아둔 경로는 그대로 노출됩니다. 환경변수면 그렇지 않습니다.
//
// 한계는 분명합니다. 주소를 아는 사람은 누구나 봅니다. 주소가 브라우저
// 기록·북마크·referer 로 샐 수 있고 시도 횟수 제한도 없습니다.
// 비밀번호보다 약하지만, 본인 혼자 쓰는 화면이라 편의를 택했습니다.
//
// 공개 웹(/)과 달리 잔고·주문·수익률·진행 중 추천을 보여줍니다. 공개 원칙(CLAUDE.md)은
// 공개 웹에만 적용됩니다. 읽기 전용입니다 — 승인·주문은 텔레그램으로만 합니다(안전 규칙 2).
import Link from "next/link";
import { krDay, pct, tone } from "@/app/_lib/format";
import { summarize, swingPicks, tradeHistory, type SwingPickView } from "@/app/_lib/privateData";
import { d1Label, signedWon, swingLabel } from "@/app/_lib/privateLabels";
import { requireSecret } from "@/app/_lib/privateGate";
import { kstDate } from "@/lib/market";
import { SWING_RULES } from "@/modules/swing/rules";

export const dynamic = "force-dynamic";
export const metadata = { title: "내 화면 · 밤배", robots: { index: false, follow: false } };

const OPEN = new Set(["buying", "open", "closing"]);

function SwingRow({ p, base }: { p: SwingPickView; base: string }) {
  const l = swingLabel(p);
  return (
    <li>
      <Link href={`${base}/swing/${p.id}`}>
        <span>
          <span className="num muted small" style={{ marginRight: 8 }}>{krDay(p.krxDay)}</span>
          <span className="pick">{p.name}</span>{" "}
          <span className="muted small">{p.theme}</span>
        </span>
        <span className="row small" style={{ gap: 8 }}>
          {p.pnlRate !== null && <span className={`num ${tone(p.pnlRate)}`}>{pct(p.pnlRate, 2)}</span>}
          <span className={`tag ${l.cls}`}>{l.text}</span>
        </span>
      </Link>
    </li>
  );
}

type Tab = "d1" | "swing";

export default async function PrivatePage({ params, searchParams }: {
  params: Promise<{ secret: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const { secret } = await params;
  requireSecret(secret);
  // 탭은 주소로 고릅니다. 새로고침·뒤로 가기에도 보던 탭이 남습니다.
  const tab: Tab = (await searchParams).tab === "swing" ? "swing" : "d1";
  const base = `/${secret}`;
  const today = kstDate();

  const [d1, swing] = await Promise.all([tradeHistory(60), swingPicks(40)]);
  const s = summarize(d1);
  const holding = swing.filter((p) => p.position && OPEN.has(p.position.status));
  const others = swing.filter((p) => !holding.includes(p));
  const closed = swing.filter((p) => p.pnl !== null);
  const swingPnl = closed.reduce((a, p) => a + (p.pnl ?? 0), 0);
  const todaySwing = swing.filter((p) => p.krxDay === today).length;

  return (
    <main className="wrap">
      <h1>내 화면</h1>
      <p className="muted small" style={{ marginTop: 0 }}>
        본인만 보는 화면입니다. 주소를 아는 사람은 누구나 볼 수 있으니 공유하지 마세요.
        종목을 누르면 차트와 추천 이유가 나옵니다.
      </p>

      <nav className="tabs" aria-label="매매법">
        <Link href={`${base}?tab=d1`} className={tab === "d1" ? "on" : ""} aria-current={tab === "d1" ? "page" : undefined}>
          종가매매 <span className="muted small">하룻밤</span>
        </Link>
        <Link href={`${base}?tab=swing`} className={tab === "swing" ? "on" : ""} aria-current={tab === "swing" ? "page" : undefined}>
          테마 스윙 <span className="muted small">최대 5일</span>
        </Link>
      </nav>

      {tab === "d1" ? (
        <section>
          <p className="small muted" style={{ margin: "0 0 12px" }}>
            장 마감 무렵 수급이 몰린 종목을 시간외 종가에 사서 다음 날 시초가에 팝니다.
          </p>
      <div className="stats">
          <div className="stat"><div className="label">추천</div><div className="value">{s.recommended}건</div></div>
          <div className="stat"><div className="label">매수</div><div className="value">{s.bought}건</div></div>
          <div className="stat">
            <div className="label">승률</div>
            <div className="value">{s.closed > 0 ? `${Math.round((s.wins / s.closed) * 100)}%` : "—"}</div>
          </div>
          <div className="stat">
            <div className="label">누적 손익</div>
            <div className={`value ${tone(s.totalPnl)}`}>{s.closed ? signedWon(s.totalPnl) : "—"}</div>
          </div>
        </div>
        {d1.length === 0 ? (
          <p className="muted small">아직 기록이 없습니다.</p>
        ) : (
          <ul className="daylist">
            {d1.map((r) => {
              const l = d1Label(r);
              return (
                <li key={`${r.krxDay}-${r.symbol}`}>
                  <Link href={`${base}/d1/${r.krxDay}/${r.symbol}`}>
                    <span>
                      <span className="num muted small" style={{ marginRight: 8 }}>{krDay(r.krxDay)}</span>
                      <span className="pick">{r.name ?? r.symbol}</span>{" "}
                      {r.rationale && <span className="muted small">{r.rationale.kind}</span>}
                    </span>
                    <span className="row small" style={{ gap: 8 }}>
                      {r.pnlRate !== null && <span className={`num ${tone(r.pnlRate)}`}>{pct(r.pnlRate, 2)}</span>}
                      <span className={`tag ${l.cls}`}>{l.text}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        </section>
      ) : (
        <section>
          <p className="small muted" style={{ margin: "0 0 12px" }}>
            아침 기사로 고른 테마 종목을 지정가로 사서 손절·목표·5거래일째 정리로 빠져나옵니다.
          </p>
      <div className="stats">
          <div className="stat"><div className="label">보유</div><div className="value">{holding.length}/{SWING_RULES.slots}자리</div></div>
          <div className="stat"><div className="label">오늘 추천</div><div className="value">{todaySwing}건</div></div>
          <div className="stat"><div className="label">청산</div><div className="value">{closed.length}건</div></div>
          <div className="stat">
            <div className="label">누적 손익</div>
            <div className={`value ${tone(swingPnl)}`}>{closed.length ? signedWon(swingPnl) : "—"}</div>
          </div>
        </div>
        {holding.length > 0 && (
          <>
            <p className="small muted" style={{ margin: "14px 0 6px" }}>보유 중</p>
            <ul className="daylist">{holding.map((p) => <SwingRow key={p.id} p={p} base={base} />)}</ul>
          </>
        )}
        <p className="small muted" style={{ margin: "14px 0 6px" }}>최근 추천</p>
        {others.length === 0 ? (
          <p className="muted small">아직 추천이 없습니다.</p>
        ) : (
          <ul className="daylist">{others.map((p) => <SwingRow key={p.id} p={p} base={base} />)}</ul>
        )}
        </section>
      )}

      <footer>
        손익은 수수료 0.0140527% ×2 와 거래세 0.20% 를 뺀 금액입니다.
        체결 기록이 없는 거래는 주문가로 계산합니다. 시간외·NXT 수동 매수는 체결 조회에 안 잡히는 경우가 있습니다.
      </footer>
    </main>
  );
}
