// 루트 레이아웃.
import type { Metadata, Viewport } from "next";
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
      <body>{children}</body>
    </html>
  );
}
