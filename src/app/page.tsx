// 공개 메인. HTS 처럼 3칸 — 왼쪽 검색·날짜별 추천 목록(종가매매·테마 스윙·미국 관찰 탭), 가운데 차트·이유, 오른쪽 가격·지표.
//
// 읽기 전용입니다(CLAUDE.md 안전 규칙 2). 검색은 주소의 q 로 거르는 GET 이라 아무것도 바꾸지 않습니다.
// 실제 매수 여부·수량·손익은 보여 주지 않습니다. 추천과 그 이유만 지난 기록으로 공개합니다(publicData.ts).
import Link from "next/link";
import { MarketClock } from "@/app/_components/MarketClock";
import {
  D1Center, D1List, D1SummaryBar, SwingSummaryBar, D1NoPickCenter, D1Right, NoPickRight, RANGE_DAYS, SwingCenter, SwingList, SwingNoPickCenter, SwingRight,
  UsCenter, UsList, UsRight, UsRule, dayKey, type Range,
} from "@/app/_components/PublicTerminal";
import { loadPublicCandles } from "@/app/_lib/candles";
import { d1Days, d1Summary, filteredDetail, swingDays, usWatchBars, usWatchDays, type D1Day, type SwingDay, type UsWatchDay } from "@/app/_lib/publicData";
import { swingRulePath } from "@/app/_lib/rulePath";
import { kstDate } from "@/lib/market";
import { isTradingDay, loadCalendar } from "@/modules/calendar";
import { addDays } from "@/modules/calendar/date";

export const dynamic = "force-dynamic";
export const metadata = { title: "밤배 — 알고리즘 추천 기록" };

type Tab = "d1" | "swing" | "us";

/** 이름·코드에 검색어가 들어간 추천만 남깁니다. 검색 중에는 추천 없는 날을 뺍니다. */
function filterDays<T extends { picks: { name: string; symbol: string }[] }>(days: T[], q: string): T[] {
  if (!q) return days;
  const s = q.toLowerCase();
  return days
    .map((d) => ({ ...d, picks: d.picks.filter((p) => p.name.toLowerCase().includes(s) || p.symbol.includes(s)) }))
    .filter((d) => d.picks.length > 0);
}

/** 차트 기간. 오른쪽 끝은 정리일 뒤 열흘(오늘을 넘지 않음), 왼쪽은 고른 기간만큼. 추천일은 꼭 들어가게 합니다. */
function chartWindow(krxDay: string, end: string, range: Range): { from: string; to: string } {
  const today = kstDate();
  const to = addDays(end, 10) < today ? addDays(end, 10) : today;
  const back = addDays(to, -RANGE_DAYS[range]);
  const from = back < addDays(krxDay, -10) ? back : addDays(krxDay, -10);
  return { from, to };
}

export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; sel?: string; q?: string; range?: string; only?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = sp.tab === "swing" || sp.tab === "us" ? sp.tab : "d1";
  // 추천 있는 날만 보기. 탭을 바꾸거나 검색·선택해도 유지합니다.
  const only = sp.only === "picks";
  const q = (sp.q ?? "").trim().slice(0, 30);
  const range: Range = sp.range && sp.range in RANGE_DAYS ? (sp.range as Range) : "3m";
  const today = kstDate();
  const url = (o: { tab?: Tab; sel?: string | null; range?: Range; only?: boolean }) => {
    const u = new URLSearchParams();
    const t = o.tab ?? tab;
    if (t !== "d1") u.set("tab", t);
    if (o.only ?? only) u.set("only", "picks");
    if (q && !o.tab) u.set("q", q);
    if (o.sel) u.set("sel", o.sel);
    const r = o.range ?? range;
    if (r !== "3m") u.set("range", r);
    const s = u.toString();
    return s ? `/?${s}` : "/";
  };

  const [d1All, swAll, usAll, cal] = await Promise.all([
    tab === "d1" ? d1Days() : Promise.resolve([] as D1Day[]),
    tab === "swing" ? swingDays() : Promise.resolve([] as SwingDay[]),
    tab === "us" ? usWatchDays().catch(() => [] as UsWatchDay[]) : Promise.resolve([] as UsWatchDay[]),
    loadCalendar(today, today).catch(() => null),
  ]);
  const withPicks = <T extends { picks: unknown[] }>(days: T[]) => (only ? days.filter((d) => d.picks.length > 0) : days);
  const d1 = withPicks(filterDays(d1All, q));
  const sw = withPicks(filterDays(swAll, q));
  const qs = q.toLowerCase();
  const us = usAll
    .map((d) => ({ ...d, hits: q ? d.hits.filter((h) => h.symbol.toLowerCase().includes(qs) || h.name.toLowerCase().includes(qs)) : d.hits }))
    .filter((d) => !(q || only) || d.hits.length > 0);

  // 선택. 없거나 틀리면 가장 최근 추천 종목입니다.
  let center: React.ReactNode = <div className="empty">아직 공개할 기록이 없습니다.</div>;
  let right: React.ReactNode = null;
  let sel: string | null = null;

  if (tab === "d1") {
    const pick = d1.flatMap((d) => d.picks.map((p) => ({ d, p }))).find((x) => x.p.key === sp.sel)
      ?? (sp.sel ? undefined : d1.flatMap((d) => d.picks.map((p) => ({ d, p })))[0]);
    const empty = d1.find((d) => dayKey("d1", d.krxDay) === sp.sel);
    if (pick) {
      sel = pick.p.key;
      const w = chartWindow(pick.d.krxDay, pick.d.sellDay ?? pick.d.krxDay, range);
      const { candles, error } = await loadPublicCandles(pick.p.symbol, w.from, w.to);
      center = <D1Center d={pick.d} p={pick.p} candles={candles} error={error} range={range} rangeHref={(r) => url({ sel, range: r })} />;
      right = <D1Right d={pick.d} p={pick.p} />;
    } else if (empty) {
      sel = dayKey("d1", empty.krxDay);
      center = <D1NoPickCenter d={empty} f={empty.screened > 0 || empty.status === "paused" ? await filteredDetail(empty.krxDay) : null} />;
      right = <NoPickRight kind="d1" d={empty} />;
    }
  } else if (tab === "us") {
    const all = us.flatMap((d) => d.hits.map((h) => ({ d, h })));
    const hit = all.find((x) => x.h.key === sp.sel) ?? (sp.sel ? undefined : all[0]);
    if (hit) {
      sel = hit.h.key;
      center = <UsCenter d={hit.d} h={hit.h} candles={await usWatchBars(hit.d.usDay, hit.h.symbol).catch(() => [])} />;
      right = <UsRight d={hit.d} h={hit.h} />;
    } else {
      center = <div className="empty">{us.length === 0 ? "아직 미국 스캔 기록이 없습니다." : "조건에 맞는 종목이 없습니다."}</div>;
      right = <UsRule />;
    }
  } else {
    const pick = sw.flatMap((d) => d.picks.map((p) => ({ d, p }))).find((x) => x.p.key === sp.sel)
      ?? (sp.sel ? undefined : sw.flatMap((d) => d.picks.map((p) => ({ d, p })))[0]);
    const empty = sw.find((d) => dayKey("sw", d.krxDay) === sp.sel);
    if (pick) {
      sel = pick.p.key;
      const w = chartWindow(pick.d.krxDay, pick.d.endDay ?? pick.d.krxDay, range);
      const { candles, error } = await loadPublicCandles(pick.p.symbol, w.from, w.to);
      const path = swingRulePath(candles, { krxDay: pick.d.krxDay, endDay: pick.d.endDay, buyHigh: pick.p.buyHigh, stop: pick.p.stop, target: pick.p.target });
      center = <SwingCenter d={pick.d} p={pick.p} path={path} candles={candles} error={error} range={range} rangeHref={(r) => url({ sel, range: r })} />;
      right = <SwingRight d={pick.d} p={pick.p} path={path} />;
    } else if (empty) {
      sel = dayKey("sw", empty.krxDay);
      center = <SwingNoPickCenter d={empty} />;
      right = <NoPickRight kind="swing" d={empty} />;
    }
  }
  if (!right) {
    right = (
      <>
        <div className="ph">이 화면은</div>
        <div className="box muted" style={{ fontSize: 12, lineHeight: 1.7 }}>
          알고리즘이 고른 종목과 그 이유를 매매가 끝난 뒤 기록으로 보여 줍니다. 왼쪽에서 종목을 고르면 차트가 열립니다.
          <br /><Link href="/about" className="more">이 프로젝트는? →</Link>
        </div>
      </>
    );
  }

  return (
    <div className="term">
      <header className="topbar">
        <Link href="/" className="brand">밤배</Link>
        <span className="kpi tagline"><span className="l">알고리즘 추천 기록 · 보기 전용</span></span>
        <Link href="/about" className="cta-dark">이 프로젝트는? →</Link>
        <Link href="/rules" className="kpi"><span className="l">규칙 변천사</span></Link>
        <MarketClock tradingDay={cal ? isTradingDay(today, cal) : false} />
      </header>
      <div className="panes">
        <aside className="pane scroll">
          <nav className="ttabs" aria-label="매매법">
            <Link href={url({ tab: "d1" })} className={tab === "d1" ? "on" : ""}>종가매매</Link>
            <Link href={url({ tab: "swing" })} className={tab === "swing" ? "on" : ""}>테마 스윙</Link>
            <Link href={url({ tab: "us" })} className={tab === "us" ? "on" : ""}>미국 관찰</Link>
          </nav>
          <form action="/" method="get" className="search" role="search">
            {tab !== "d1" && <input type="hidden" name="tab" value={tab} />}
            {only && <input type="hidden" name="only" value="picks" />}
            <input type="search" name="q" defaultValue={q} placeholder={tab === "us" ? "티커 · 이름 검색" : "종목명 · 코드 검색"} aria-label="종목 검색" maxLength={30} />
            {q && <Link href={url({ tab })} className="muted">지우기</Link>}
          </form>
          <nav className="daysel" aria-label="날짜 보기">
            <Link href={url({ only: false })} className={only ? "" : "on"} scroll={false}>모든 날</Link>
            <Link href={url({ only: true })} className={only ? "on" : ""} scroll={false}>{tab === "us" ? "종목 있는 날만" : "추천 있는 날만"}</Link>
          </nav>
          {tab === "d1" && d1.length > 0 && <D1SummaryBar s={d1Summary(d1)} />}
          {tab === "swing" && sw.length > 0 && <SwingSummaryBar days={sw} />}
          {tab === "d1"
            ? <D1List days={d1} sel={sel} href={(k) => url({ sel: k })} />
            : tab === "swing"
              ? <SwingList days={sw} sel={sel} href={(k) => url({ sel: k })} />
              : <UsList days={us} sel={sel} href={(k) => url({ sel: k })} />}
          <div className="foot">
            {tab === "d1"
              ? "장 마감 무렵 수급이 몰린 종목을 종가에 사서 다음 날 시초가에 파는 방식. 기록은 다음 날 09:10 뒤에 올라옵니다. 날짜 옆 숫자는 본 종목→조건 통과→추천. 시초가 옆 %는 추천일 종가 대비 다음 날 시초가 등락(비용 전)이고, 맨 위 줄은 지금 목록 전체의 누적입니다. 처음 기록부터 전부 보여 줍니다."
              : tab === "us"
                ? "S&P500 에서 20일선 아래로 내려갔다가 20·60일선 위로 돌아와 잠잠하게 버티는 종목입니다. 매매하지 않는 관찰 목록이며, 미국 장이 끝난 다음 날 아침에 갱신됩니다. 배지는 두 선 위로 돌아온 지 며칠째인지입니다."
                : "아침 기사로 테마를 골라 정한 매수가·익절가·손절가로 최대 5거래일 들고 가는 방식. 추천은 5거래일째 장 마감 뒤에 공개합니다. 처음 기록부터 전부 보여 줍니다."}
          </div>
        </aside>
        <main className="pane">{center}</main>
        <aside className="pane">
          {right}
          <div className="foot">
            알고리즘 선정 기록이며 투자 권유가 아닙니다. 과거 성과가 미래를 보장하지 않습니다.
            실제 매수 여부·잔고·수량·수익률은 공개하지 않습니다. 추천 이유는 LLM 이 공시·기사로 정리한 참고 자료입니다.
          </div>
        </aside>
      </div>
    </div>
  );
}
