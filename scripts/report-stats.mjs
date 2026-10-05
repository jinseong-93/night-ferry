// 두 번째 바구니 백테스트(A·B)가 같이 쓰는 결과 표. 같은 기준으로 비교하려고 한곳에 둡니다.
//
// 컬럼 — 거래·승률·평균·10bp(거래마다 0.10% 뺀 근사)·중앙값·평균−2SE(0 보다 커야 우연이 아니라는 최소 근거)·합계(거래 수 × 평균, %p).
export const pct = (v) => (Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : "-");

export function stats(trades) {
  const rs = trades.map((t) => t.netReturn);
  const n = rs.length;
  if (n === 0) return { n, win: NaN, avg: NaN, med: NaN, se: NaN, sum: 0 };
  const avg = rs.reduce((a, r) => a + r, 0) / n;
  const sd = n > 1 ? Math.sqrt(rs.reduce((a, r) => a + (r - avg) ** 2, 0) / (n - 1)) : NaN;
  const sorted = [...rs].sort((a, b) => a - b);
  return {
    n,
    win: rs.filter((r) => r > 0).length / n,
    avg,
    med: sorted[Math.floor(n / 2)],
    se: sd / Math.sqrt(n),
    sum: rs.reduce((a, r) => a + r, 0),
  };
}

export function row(label, s) {
  // 10bp 는 매도 슬리피지 0.10% 를 거래마다 뺀 근사치, "평균−2SE" 가 0 보다 커야 우연이 아니라는 최소 근거입니다.
  // 합계는 거래 수 × 평균(%p). 평균만 높고 거래가 극소수면 실전에 쓸 수 없습니다.
  return (
    `  ${label.padEnd(14)}` +
    `${String(s.n).padStart(6)}` +
    `${pct(s.win).padStart(9)}` +
    `${pct(s.avg).padStart(9)}` +
    `${pct(s.avg - 0.001).padStart(9)}` +
    `${pct(s.med).padStart(9)}` +
    `${pct(s.avg - 2 * s.se).padStart(10)}` +
    `${(s.sum * 100).toFixed(0).padStart(8)}`
  );
}
export const HEADER =
  "  구간".padEnd(16) + "거래".padStart(6) + "승률".padStart(9) + "평균".padStart(9) + "10bp".padStart(9) +
  "중앙값".padStart(9) + "평균−2SE".padStart(10) + "합계".padStart(8);

