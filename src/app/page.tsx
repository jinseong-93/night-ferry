// 임시 첫 화면. 공개 웹 화면은 로드맵 7단계에서 만듭니다.
export default function Home() {
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "48px 20px" }}>
      <h1 style={{ fontSize: 22, marginBottom: 8 }}>밤배 (Night Ferry)</h1>
      <p style={{ color: "var(--text-muted)", marginTop: 0 }}>
        종가에 태워 밤을 건너, 아침에 내려주는 종가매매 기록입니다.
      </p>
      <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 40 }}>
        알고리즘 선정 기록이며 투자 권유가 아닙니다.
      </p>
    </main>
  );
}
