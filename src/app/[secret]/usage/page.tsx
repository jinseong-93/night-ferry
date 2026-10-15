// 비공개 LLM 사용량 화면. llm_usage 에 남긴 실제 토큰 수와 비용을 이번 달·일별로 보여 줍니다.
import Link from "next/link";
import { llmUsage } from "@/app/_lib/privateData";
import { PURPOSE_LABEL, usd } from "@/app/_lib/privateLabels";
import { requireSecret } from "@/app/_lib/privateGate";

export const dynamic = "force-dynamic";
export const metadata = { title: "밤배 LLM 사용량", robots: { index: false, follow: false } };

const PURPOSES = ["swing-brief", "d1-reason", "earnings"];
const n = (v: number) => v.toLocaleString();

export default async function Usage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  requireSecret(secret);
  const r = await llmUsage();
  const days = r.days.length;
  const recent = r.days.reduce((a, d) => a + d.costMicroUsd, 0);

  return (
    <div className="term">
      <header className="topbar">
        <Link href={`/${secret}`} className="brand">밤배</Link>
        <span className="kpi"><span className="l">이번 달 LLM</span><span className="v">{usd(r.monthMicroUsd)}</span></span>
        <span className="kpi"><span className="l">최근 31일</span><span className="v">{usd(recent)}</span></span>
        <span className="kpi"><span className="l">쓴 날 평균</span><span className="v">{days ? usd(recent / days) : "—"}</span></span>
      </header>
      <main className="usage">
        <h2>이번 달 용도별</h2>
        {r.byPurpose.length === 0 ? <p className="muted">아직 기록이 없습니다. 다음 LLM 호출부터 쌓입니다.</p> : (
          <div className="tbl">
            <table>
              <thead><tr><th>용도</th><th>호출</th><th>입력 토큰</th><th>출력 토큰</th><th>웹 검색</th><th>비용</th></tr></thead>
              <tbody>
                {r.byPurpose.map((p) => (
                  <tr key={p.purpose}>
                    <td>{PURPOSE_LABEL[p.purpose] ?? p.purpose}</td><td>{n(p.calls)}</td><td>{n(p.inputTokens)}</td>
                    <td>{n(p.outputTokens)}</td><td>{n(p.webSearches)}</td><td>{usd(p.costMicroUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <h2>최근 31일 일별</h2>
        {days === 0 ? <p className="muted">기록 없음</p> : (
          <div className="tbl">
            <table>
              <thead><tr><th>날짜</th>{PURPOSES.map((p) => <th key={p}>{PURPOSE_LABEL[p]}</th>)}<th>합계</th></tr></thead>
              <tbody>
                {r.days.map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    {PURPOSES.map((p) => <td key={p}>{d.byPurpose[p] ? usd(d.byPurpose[p]) : "—"}</td>)}
                    <td>{usd(d.costMicroUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">
          응답에 찍힌 토큰 수에 공식 단가를 곱해 계산한 금액입니다. 입력 토큰에는 캐시 읽기·쓰기가 들어 있습니다.
          청구액은 Anthropic Console 이 기준이고 세금·환율은 빠져 있습니다. 2026-10-15 이전 호출은 기록이 없습니다.
        </p>
      </main>
    </div>
  );
}
