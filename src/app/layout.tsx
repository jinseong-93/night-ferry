// 루트 레이아웃.
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "밤배 (Night Ferry)",
  description: "종가매매 알고리즘의 선정 기록. 투자 권유가 아닙니다.",
  applicationName: "밤배",
  // 개인 기록이라 검색엔진에 올리지 않습니다. 링크로만 봅니다.
  robots: { index: false, follow: false },
};

/** 라이트·다크 모두 지원합니다. globals.css 의 --bg 와 같은 값입니다. */
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0c0e" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        {/* globals.css 가 IBM Plex Sans KR 을 지정해 두고 불러오지 않아 기기 기본 글꼴로 보였습니다(2026-10-12). */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+KR:wght@400;600;700&display=swap" />
      </head>
      <body>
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
      </body>
    </html>
  );
}
