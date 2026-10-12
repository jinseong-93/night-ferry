// 홈. 무엇을 하는 도구인지 알려주고 최근 선정 기록을 보여줍니다.
//
// 읽기 전용입니다. 이 화면에서 바뀌는 것은 아무것도 없습니다(CLAUDE.md 안전 규칙 2).
import Link from "next/link";
import { krDay } from "@/app/_lib/format";
import { recentDays, upcomingEvents } from "@/app/_lib/publicData";

// 하루 한 번만 바뀌는 자료라 5분 캐시로 충분합니다.
export const revalidate = 300;

export default async function Home() {
  const [days, events] = await Promise.all([recentDays(30), upcomingEvents(6)]);

  return (
    <main className="wrap">
      <h1>밤배 (Night Ferry)</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        종가에 태워 밤을 건너, 아침에 내려주는 종가매매 기록입니다.
      </p>

      <div className="card" style={{ marginTop: 24 }}>
        <div className="small" style={{ lineHeight: 1.8 }}>
          장 마감 무렵 거래가 몰린 종목을 규칙으로 추리고, 오늘 오른 이유를 공시와
          뉴스로 확인해 <strong>시간외 종가에 사서 다음 날 시초가에 전량 팝니다.</strong>
          <br />
          조건은 2년치 일봉으로 검증하고 앞뒤 기간을 나눠 다시 확인했습니다. 아래는 그
          알고리즘이 무엇을 골랐는지에 대한 기록입니다.
        </div>
      </div>

      <p className="small" style={{ marginTop: 16 }}>
        <Link href="/rules">규칙이 어떻게 바뀌어 왔는지 보기 →</Link>
      </p>

      <h2>어떻게 검증했나</h2>
      <div className="stats">
        <div className="stat"><div className="label">측정 기간</div><div className="value">487 거래일</div></div>
        <div className="stat"><div className="label">측정 대상</div><div className="value">2,570 종목</div></div>
        <div className="stat"><div className="label">승률</div><div className="value">60.2%</div></div>
        <div className="stat"><div className="label">하루 평균 후보</div><div className="value">1.4 종목</div></div>
      </div>
      <div className="card">
        <p className="small muted" style={{ margin: 0 }}>
          2년치 일봉 121만 행으로 측정했습니다.
          조건을 앞 1년으로 정하고 <strong>손대지 않은 뒤 1년으로 다시 확인했습니다.</strong>{" "}
          같은 데이터로 조건을 고르고 같은 데이터로 확인하면 과최적화를 걸러낼 수 없습니다.
        </p>
      </div>
      <div className="card">
        <div className="small" style={{ lineHeight: 1.8 }}>
          <strong>믿지 말아야 할 부분도 적어 둡니다.</strong>
          <br />· 상장폐지된 종목이 데이터에 없습니다 (생존 편향)
          <br />· 상위 10% 거래를 빼면 성과가 거의 0 입니다 (꼬리 의존)
          <br />· 시간외 종가 미체결 위험은 아직 모델에 없습니다
        </div>
      </div>

      <h2>선정 기록</h2>
      {days.length === 0 ? (
        <p className="muted small">아직 공개할 기록이 없습니다.</p>
      ) : (
        <ul className="daylist">
          {days.map((d) => (
            <li key={d.krxDay}>
              <Link href={`/day/${d.krxDay}`}>
                <span>
                  <span className="num">{krDay(d.krxDay)}</span>{" "}
                  {d.picks.length === 0 ? (
                    <span className="muted small">선정 없음</span>
                  ) : (
                    <span className="pick">
                      {d.picks.map((p) => p.name ?? p.symbol).join(", ")}
                    </span>
                  )}
                </span>
                <span className="funnel">
                  {d.screened.toLocaleString()} → {d.passed} → {d.picks.length}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small" style={{ marginTop: 8 }}>
        숫자는 <strong>본 종목 → 조건 통과 → 최종 선정</strong> 순입니다.
      </p>

      <h2>다가오는 일정</h2>
      {events.length === 0 ? (
        <p className="muted small">등록된 일정이 없습니다.</p>
      ) : (
        <ul className="bars">
          {events.map((e) => (
            <li key={`${e.krxDay}-${e.name}`}>
              <span>
                {e.importance === 3 && <span className="tag">쉼</span>}{" "}
                {e.name}
              </span>
              <span className="num muted">{krDay(e.krxDay)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small" style={{ marginTop: 8 }}>
        중요도가 높은 날은 밤사이 변동이 커서 아예 쉽니다.
      </p>

      <footer>
        알고리즘 선정 기록이며 투자 권유가 아닙니다. 과거 성과가 미래를 보장하지 않습니다.
        <br />
        잔고·보유 종목·주문 내역은 공개하지 않습니다. 기록은 다음 날 청산이 끝난 뒤에 올라갑니다.
      </footer>
    </main>
  );
}
