// PWA 매니페스트. 홈 화면에 추가해 앱처럼 열 수 있게 합니다(브리프 9장).
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "밤배 (Night Ferry)",
    short_name: "밤배",
    description: "종가매매 알고리즘의 선정 기록. 투자 권유가 아닙니다.",
    start_url: "/",
    display: "standalone",
    // 라이트/다크 어느 쪽에서 열어도 튀지 않는 값입니다. globals.css 의 --bg 와 맞췄습니다.
    background_color: "#0c0c0e",
    theme_color: "#0c0c0e",
    lang: "ko",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
