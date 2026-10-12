// 선정 규칙 변천사. "무엇을 왜 바꿨나"를 버전별로 보여줍니다.
//
// 이 프로젝트에서 가장 볼 만한 부분입니다. 최종 조건보다 **통념이 뒤집힌 과정**이
// 알고리즘을 믿을 만한지 판단할 근거가 됩니다.
import Link from "next/link";
import { krDay } from "@/app/_lib/format";
import { CURRENT_RULES, RULE_HISTORY, type RuleChange } from "@/app/_lib/ruleHistory";

export const metadata = { title: "선정 규칙 변천사 · 밤배" };

const MARK: Record<RuleChange["kind"], { sign: string; cls: string; label: string }> = {
  added: { sign: "+", cls: "up", label: "추가" },
  removed: { sign: "−", cls: "down", label: "삭제" },
  changed: { sign: "~", cls: "flat", label: "변경" },
};

export default function RulesPage() {
  return (
    <main className="wrap">
      <p className="small">
        <Link href="/" className="muted">← 기록 목록</Link>
      </p>
      <h1>선정 규칙 변천사</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        종목을 고르는 규칙이 어떻게 바뀌었는지, 무엇을 재서 그렇게 정했는지.
      </p>

      <div className="card" style={{ marginTop: 24 }}>
        <div className="small" style={{ lineHeight: 1.8 }}>
          처음 조건은 전부 <strong>추측</strong>이었습니다. 2년치 데이터로 하나씩 시험하면서
          절반 가까이 버렸고, 그중 하나는 <strong>정반대로 작동</strong>했습니다.
          <br />
          아래는 그 과정을 버전별로 정리한 것입니다.
        </div>
      </div>

      <h2>지금 적용되는 조건</h2>
      {CURRENT_RULES.map((g) => (
        <div className="card" key={g.group}>
          <h3 style={{ fontSize: 14 }}>{g.group}</h3>
          <ul className="small muted" style={{ margin: "8px 0 0", paddingLeft: 18, lineHeight: 1.8 }}>
            {g.items.map((it) => <li key={it}>{it}</li>)}
          </ul>
        </div>
      ))}

      <h2>어떻게 여기까지 왔나</h2>
      {[...RULE_HISTORY].reverse().map((v) => (
        <div className="card" key={v.version}>
          <div className="spread">
            <h3>
              <span className="tag num" style={{ marginRight: 8 }}>{v.version}</span>
              {v.title}
            </h3>
            <span className="muted small num" style={{ whiteSpace: "nowrap" }}>{krDay(v.day)}</span>
          </div>

          <p className="small" style={{ margin: "10px 0 0" }}>{v.change}</p>
          <p className="small muted" style={{ margin: "6px 0 0" }}>{v.why}</p>

          {v.rules.length > 0 && (
            <ul className="bars" style={{ marginTop: 12 }}>
              {v.rules.map((r) => (
                <li key={r.name}>
                  <span>
                    <span className={MARK[r.kind].cls} style={{ fontWeight: 600, marginRight: 6 }}>
                      {MARK[r.kind].sign}
                    </span>
                    {r.name}
                    {r.note && <span className="muted"> — {r.note}</span>}
                  </span>
                  <span className="muted">{MARK[r.kind].label}</span>
                </li>
              ))}
            </ul>
          )}

          {v.evidence.length > 0 && (
            <ul className="bars" style={{ marginTop: 12 }}>
              {v.evidence.map((e) => (
                <li key={e.label}>
                  <span className="muted">{e.label}</span>
                  <span className="num">{e.value}</span>
                </li>
              ))}
            </ul>
          )}

          {v.result && (
            <p className="small" style={{ margin: "12px 0 0", paddingTop: 10, borderTop: "1px solid var(--border)" }}>
              <strong>{v.result}</strong>
            </p>
          )}
        </div>
      ))}

      <footer>
        각 항목의 근거는 저장소의 <code>DEVLOG.md</code> · <code>docs/RESEARCH_NOTES.md</code> ·
        <code> docs/BACKTEST_RESULT.md</code> 에 있습니다.
        <br />
        알고리즘 선정 기록이며 투자 권유가 아닙니다.
      </footer>
    </main>
  );
}
