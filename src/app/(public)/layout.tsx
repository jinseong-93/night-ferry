// 공개 보조 화면(/about, /day, /rules) 공통 틀. 상단 메뉴를 둡니다. 메인(/)과 비공개 화면은 터미널 상단 줄을 씁니다.
import Link from "next/link";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="site">
        <div className="inner">
          <Link href="/" className="brand">밤배</Link>
          <nav>
            <Link href="/">차트</Link>
            <Link href="/about">소개</Link>
            <Link href="/rules">규칙</Link>
          </nav>
        </div>
      </header>
      {children}
    </>
  );
}
