// 프로젝트 소개. 무엇을 하는 도구인지, 두 매매법이 어떻게 종목을 고르는지, 무엇을 믿지 말아야 하는지.
//
// 읽기 전용입니다. 숫자는 저장소 문서(docs/BACKTEST_RESULT.md · docs/THEME_PLAN.md)의 값을 옮겼습니다.
import Link from "next/link";
import { krDay } from "@/app/_lib/format";
import { upcomingEvents } from "@/app/_lib/publicData";
import { CURRENT_RULES } from "@/app/_lib/ruleHistory";
import { SWING_RULES } from "@/modules/swing/rules";

export const revalidate = 300;
export const metadata = { title: "이 프로젝트는 · 밤배" };

const pctAbs = (v: number) => `${Math.round(Math.abs(v) * 100)}%`;

function Flow({ steps }: { steps: readonly [string, string][] }) {
  return (
    <ul className="bars flow">
      {steps.map(([t, s]) => (
        <li key={t}>
          <span className="num muted">{t}</span>
          <span>{s}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function About() {
  const events = await upcomingEvents(6);

  return (
    <main className="wrap">
      <p className="small"><Link href="/" className="muted">← 차트로</Link></p>
      <h1>이 프로젝트는</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        한국투자증권 Open API 로 국내 주식 매매를 반자동화한 개인 도구입니다. 혼자 쓰고, 추천 기록만 공개합니다.
      </p>

      <div className="card" style={{ marginTop: 24 }}>
        <div className="small" style={{ lineHeight: 1.8 }}>
          프로그램이 <strong>규칙으로 종목을 추리고</strong>, LLM 이 공시·뉴스로 <strong>오른 이유를 정리</strong>하면,
          사람이 텔레그램 버튼으로 <strong>승인할 때만</strong> 주문이 나갑니다.
          <br />
          버튼을 누르지 않으면 사지 않습니다. 기본값은 언제나 "안 사는 쪽"입니다.
        </div>
      </div>

      <h2>두 가지 매매법</h2>
      <div className="card">
        <div className="spread"><h3>종가매매</h3><span className="tag">하룻밤 보유</span></div>
        <p className="small muted" style={{ margin: "6px 0 10px" }}>
          장 마감 무렵 거래가 몰린 종목을 시간외 종가에 사서, 다음 날 시초가에 전량 팝니다.
        </p>
        <Flow steps={[
          ["15:00", "수급 스크리닝 — 거래대금·상승률·거래량이 튄 종목을 규칙으로 추림"],
          ["15:30", "사유 분석 — 오늘 공시·뉴스로 왜 올랐는지 LLM 이 정리, 악재 공시는 탈락"],
          ["15:40", "텔레그램으로 후보와 이유 발송, 사람이 승인"],
          ["15:40~16:00", "승인한 종목만 시간외 종가로 매수"],
          ["다음 날 09:00", "시초가에 전량 매도"],
        ]} />
      </div>
      <div className="card">
        <div className="spread"><h3>테마 스윙</h3><span className="tag">최대 {SWING_RULES.holdDays}거래일</span></div>
        <p className="small muted" style={{ margin: "6px 0 10px" }}>
          아침 기사로 며칠 움직일 만한 테마를 고르고, 정해진 손절·목표·기간 안에서 사고팝니다.
        </p>
        <Flow steps={[
          ["08:02", "간밤 미국 지수·기사·공시·거래대금 상위·앞으로 7일 일정을 LLM 에 넣어 테마와 종목 제안"],
          ["", "코드가 제안을 검증 — 근거 기사가 실제로 있는지, 살 수 있는 가격·규모인지, 값이 범위 안인지"],
          ["", "텔레그램으로 추천과 이유 발송, 사람이 종목별로 승인"],
          ["09:00~10:00", "매수 상한 이하에서 지정가 매수, 안 되면 10:00 에 취소"],
          ["보유 중", `손절 ${pctAbs(SWING_RULES.stopMax)}~${pctAbs(SWING_RULES.stopMin)} 자동 · 목표 도달 시 알림`],
          [`${SWING_RULES.holdDays}거래일째`, "15:10 에 남은 물량 정리"],
        ]} />
      </div>

      <h2>종가매매는 이렇게 고릅니다</h2>
      {CURRENT_RULES.map((g) => (
        <div className="card" key={g.group}>
          <h3 style={{ fontSize: 14 }}>{g.group}</h3>
          <ul className="small muted" style={{ margin: "8px 0 0", paddingLeft: 18, lineHeight: 1.8 }}>
            {g.items.map((it) => <li key={it}>{it}</li>)}
          </ul>
        </div>
      ))}
      <p className="small"><Link href="/rules">이 조건이 어떻게 정해졌는지 보기 →</Link></p>

      <h2>LLM 이 하는 일과 안 하는 일</h2>
      <div className="card">
        <div className="small" style={{ lineHeight: 1.8 }}>
          LLM 은 <strong>이유를 정리하고 테마를 제안</strong>할 뿐 주문 기능에 연결되어 있지 않습니다.
          <br />· 사는지 마는지는 코드의 규칙과 사람의 승인이 정합니다
          <br />· 손절·목표·매수 상한은 코드가 정한 범위 안으로 잘라 씁니다
          <br />· 기사 본문 속 "이 종목을 사라" 같은 문장은 조작 시도로 보고 근거에서 뺍니다
        </div>
      </div>

      <h2>쉬는 날</h2>
      <div className="card">
        <div className="small" style={{ lineHeight: 1.8 }}>
          FOMC·CPI 처럼 밤사이 변동이 큰 일정에 걸리면 종가매매는 아예 쉽니다. 휴장일 달력을 모르면 사지 않습니다.
        </div>
      </div>
      {events.length > 0 && (
        <ul className="bars">
          {events.map((e) => (
            <li key={`${e.krxDay}-${e.name}`}>
              <span>{e.importance === 3 && <span className="tag">쉼</span>} {e.name}</span>
              <span className="num muted">{krDay(e.krxDay)}</span>
            </li>
          ))}
        </ul>
      )}

      <h2>어떻게 검증했나</h2>
      <div className="stats">
        <div className="stat"><div className="label">측정 기간</div><div className="value">487 거래일</div></div>
        <div className="stat"><div className="label">측정 대상</div><div className="value">2,570 종목</div></div>
        <div className="stat"><div className="label">승률</div><div className="value">60.2%</div></div>
        <div className="stat"><div className="label">하루 평균 후보</div><div className="value">1.4 종목</div></div>
      </div>
      <div className="card">
        <p className="small muted" style={{ margin: 0 }}>
          종가매매 조건은 2년치 일봉 121만 행으로 측정했습니다. 앞 1년으로 정하고 <strong>손대지 않은 뒤 1년으로 다시 확인했습니다.</strong>{" "}
          테마 스윙은 근거가 약한 출발값으로 시작했고, 청산 기록이 쌓이면 다시 봅니다.
        </p>
      </div>
      <div className="card">
        <div className="small" style={{ lineHeight: 1.8 }}>
          <strong>믿지 말아야 할 부분도 적어 둡니다.</strong>
          <br />· 상장폐지된 종목이 데이터에 없습니다 (생존 편향)
          <br />· 상위 10% 거래를 빼면 성과가 거의 0 입니다 (꼬리 의존)
          <br />· 시간외 종가 미체결 위험은 아직 모델에 없습니다
          <br />· LLM 의 이유 정리는 틀릴 수 있습니다
        </div>
      </div>

      <h2>공개 원칙</h2>
      <div className="card">
        <div className="small" style={{ lineHeight: 1.8 }}>
          잔고·보유 종목·주문 내역·매수 수량·수익률은 공개하지 않습니다.
          <br />기록은 매매가 끝난 뒤에 올라옵니다. 종가매매는 다음 날 09:10, 테마 스윙은 {SWING_RULES.holdDays}거래일째 장 마감 뒤입니다.
          <br />이 웹은 보기 전용입니다. 주문과 설정 변경은 텔레그램으로만 합니다.
        </div>
      </div>

      <h2>만든 방법</h2>
      <div className="card">
        <p className="small muted" style={{ margin: 0, lineHeight: 1.8 }}>
          Next.js · Supabase Postgres · Vercel · 한국투자증권 Open API · DART · 네이버 뉴스 · Anthropic Claude ·
          텔레그램 봇. 정확한 시각 실행은 외부 스케줄러가 맡고, 모든 실행은 상태 기반으로 두 번 불려도 안전하게 짰습니다.
        </p>
      </div>

      <p style={{ marginTop: 24 }}><Link href="/" className="cta">추천 차트 보러 가기 →</Link></p>

      <footer>
        알고리즘 선정 기록이며 투자 권유가 아닙니다. 과거 성과가 미래를 보장하지 않습니다.
      </footer>
    </main>
  );
}
