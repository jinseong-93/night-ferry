// 공개 화면(/, /day, /rules) 공통 틀. 상단 메뉴를 둡니다. 비공개 화면은 자기 상단 줄을 씁니다.
import Link from "next/link";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="site">
        <div className="inner">
          <Link href="/" className="brand">밤배</Link>
          <nav>
            <Link href="/">선정 기록</Link>
            <Link href="/rules">규칙</Link>
          </nav>
        </div>
      </header>
      {children}
    </>
  );
}
