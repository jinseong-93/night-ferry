// 비공개 화면. HTS 처럼 3칸 — 왼쪽 종목 목록(종가매매·테마 스윙 탭), 가운데 차트·이유, 오른쪽 가격대·보유·타임라인.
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
// 선택(탭·종목·기간)은 주소로 합니다(context-notes 2026-10-12).
import Link from "next/link";
import { MarketClock } from "@/app/_components/MarketClock";
import { accountSummaries, d1CashDiag, quotes, type AccountSummary } from "@/app/_lib/accounts";
import { loadCandles } from "@/app/_lib/candles";
import { tone } from "@/app/_lib/format";
import { d1Timeline, swingPicks, swingTimeline, tradeHistory } from "@/app/_lib/privateData";
import { signedWon } from "@/app/_lib/privateLabels";
import { requireSecret } from "@/app/_lib/privateGate";
import { kstDate } from "@/lib/market";
import { addDays } from "@/modules/calendar/date";
import { isTradingDay, loadCalendar } from "@/modules/calendar";
import { SWING_RULES } from "@/modules/swing/rules";
import {
  D1Center, D1List, D1Right, RANGE_DAYS, SwingCenter, SwingList, SwingRight, d1Key, type Range,
} from "./_parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "밤배 터미널", robots: { index: false, follow: false } };

const OPEN = new Set(["buying", "open", "closing"]);
type Tab = "d1" | "swing";

function Kpi({ label, a, children }: { label: string; a: AccountSummary | null; children: (a: AccountSummary) => React.ReactNode }) {
  return (
    <span className="kpi">
      <span className="l">{label}</span>
      {a ? children(a) : <span className="v muted">조회 실패</span>}
    </span>
  );
}

export default async function Terminal({ params, searchParams }: {
  params: Promise<{ secret: string }>; searchParams: Promise<{ tab?: string; sel?: string; range?: string }>;
}) {
  const { secret } = await params;
  requireSecret(secret);
  const sp = await searchParams;
  const tab: Tab = sp.tab === "swing" ? "swing" : "d1";
  const range: Range = sp.range && sp.range in RANGE_DAYS ? (sp.range as Range) : "3m";
  const today = kstDate();
  const url = (q: { tab: Tab; sel?: string | null; range?: Range }) => {
    const u = new URLSearchParams({ tab: q.tab });
    if (q.sel) u.set("sel", q.sel);
    if (q.range && q.range !== "3m") u.set("range", q.range);
    return `/${secret}?${u}`;
  };

  const [d1, swing, accounts, cal, diag] = await Promise.all([
    tradeHistory(60), swingPicks(40), accountSummaries(), loadCalendar(today, today).catch(() => null), d1CashDiag(),
  ]);
  const holding = swing.filter((p) => p.position && OPEN.has(p.position.status));
  const todayPicks = swing.filter((p) => p.krxDay === today && !holding.includes(p));
  const past = swing.filter((p) => !holding.includes(p) && !todayPicks.includes(p));

  // 선택. 없거나 틀리면 맨 위 항목입니다.
  const swingSel = swing.find((p) => String(p.id) === sp.sel) ?? holding[0] ?? todayPicks[0] ?? past[0] ?? null;
  const d1Sel = d1.find((r) => d1Key(r) === sp.sel) ?? d1[0] ?? null;
  const sel = tab === "swing" ? swingSel : d1Sel;

  // 시세는 보유·오늘 추천과 선택한 종목만 부릅니다.
  const live = tab === "swing" ? [...holding, ...todayPicks].map((p) => p.symbol) : [];
  const qs = await quotes(sel ? [...live, sel.symbol] : live);
  const selPrice = sel ? (qs.get(sel.symbol)?.price ?? null) : null;

  let center: React.ReactNode = <div className="empty">왼쪽에서 종목을 고르세요.</div>;
  let right: React.ReactNode = null;
  if (tab === "swing" && swingSel) {
    const end = swingSel.position?.soldDay ? addDays(swingSel.position.soldDay, 14) : today;
    const to = end < today ? end : today;
    const [{ candles, error }, timeline] = await Promise.all([
      loadCandles(swingSel.symbol, addDays(to, -RANGE_DAYS[range]), to), swingTimeline(swingSel.id),
    ]);
    const price = selPrice ?? candles.at(-1)?.close ?? null;
    center = <SwingCenter p={swingSel} price={price} candles={candles} error={error} range={range} rangeHref={(r) => url({ tab, sel: String(swingSel.id), range: r })} />;
    right = <SwingRight p={swingSel} price={price} timeline={timeline} />;
  } else if (tab === "d1" && d1Sel) {
    const end = d1Sel.sellDay ? addDays(d1Sel.sellDay, 14) : addDays(d1Sel.krxDay, 14);
    const to = end < today ? end : today;
    const [{ candles, error }, timeline] = await Promise.all([
      loadCandles(d1Sel.symbol, addDays(to, -RANGE_DAYS[range]), to), d1Timeline(d1Sel.krxDay, d1Sel.symbol),
    ]);
    const price = selPrice ?? candles.at(-1)?.close ?? null;
    center = <D1Center r={d1Sel} price={price} candles={candles} error={error} range={range} rangeHref={(r) => url({ tab, sel: d1Key(d1Sel), range: r })} />;
    right = <D1Right r={d1Sel} timeline={timeline} />;
  }

  return (
    <div className="term">
      <header className="topbar">
        <Link href={`/${secret}`} className="brand">밤배</Link>
        <Kpi label="종가매매 주문가능" a={accounts.d1}>{(a) => <span className="v">{a.cash.toLocaleString()}</span>}</Kpi>
        <Kpi label="테마 평가" a={accounts.swing}>
          {(a) => (
            <>
              <span className="v">{(a.cash + a.evalAmt).toLocaleString()}</span>
              {a.evalAmt > 0 && <span className={`v ${tone(a.evalPnl)}`}>{signedWon(a.evalPnl)}</span>}
            </>
          )}
        </Kpi>
        <span className="kpi"><span className="l">테마 보유</span><span className="v">{holding.length}/{SWING_RULES.slots}</span></span>
        <MarketClock tradingDay={cal ? isTradingDay(today, cal) : false} />
      </header>
      {/* 임시 진단(2026-10-13). 재사용 금액이 어느 필드에 있는지 확인하면 지웁니다. */}
      <div className="topbar" style={{ height: "auto", padding: "6px 16px", fontSize: 11, flexWrap: "wrap", gap: "4px 14px", whiteSpace: "normal" }}>
        <span className="muted">🔧 종가매매 현금 진단 (KIS 원래 값)</span>
        {diag.map((d) => <span key={d.key}><span className="muted">{d.key}</span> <span className="num">{d.value}</span></span>)}
      </div>

      <div className="panes">
        <aside className="pane">
          <nav className="ttabs" aria-label="매매법">
            <Link href={url({ tab: "d1" })} className={tab === "d1" ? "on" : ""}>종가매매</Link>
            <Link href={url({ tab: "swing" })} className={tab === "swing" ? "on" : ""}>테마 스윙</Link>
          </nav>
          {tab === "swing"
            ? <SwingList holding={holding} todayPicks={todayPicks} past={past} quotes={qs} selId={swingSel?.id ?? null} href={(id) => url({ tab, sel: String(id), range })} />
            : <D1List rows={d1} selKey={d1Sel ? d1Key(d1Sel) : null} href={(k) => url({ tab, sel: k, range })} />}
          <div className="foot">
            {tab === "swing"
              ? "아침 기사로 고른 테마 종목을 지정가로 사서 손절·목표·5거래일째 정리로 나옵니다."
              : "장 마감 무렵 수급이 몰린 종목을 시간외 종가에 사서 다음 날 시초가에 팝니다."}
          </div>
        </aside>
        <main className="pane">{center}</main>
        <aside className="pane">
          {right}
          <div className="foot">
            보기 전용 화면입니다. 승인·주문은 텔레그램으로만 합니다. 손익은 수수료·거래세를 뺀 금액이고,
            체결 기록이 없으면 주문가로 계산합니다. 추천 이유는 LLM 이 기사로 만든 참고 자료입니다.
          </div>
        </aside>
      </div>
    </div>
  );
}
