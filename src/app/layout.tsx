// 루트 레이아웃.
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "밤배 (Night Ferry)",
  description: "종가매매 알고리즘의 선정 기록. 투자 권유가 아닙니다.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
