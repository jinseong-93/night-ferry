// 미국 실적 추적 기업. docs/DECISIONS.md D6 에서 선정한 25개입니다.
//
// 국내 증시 영향도 기준으로 골랐습니다. 실적 발표일은 주 1회 배치로 갱신하며,
// 해당 기업 실적일에는 relatedSectors 에 걸리는 종목만 경고합니다(중요도 중, 전면 쉼 아님).

export type TrackedCompany = {
  ticker: string;
  name: string;
  country: "US";
  /** 이 기업 실적에 반응하는 국내 섹터 */
  relatedSectors: string[];
};

export const TRACKED_COMPANIES: readonly TrackedCompany[] = [
  // 반도체·AI
  { ticker: "NVDA", name: "엔비디아", country: "US", relatedSectors: ["반도체", "HBM", "AI"] },
  { ticker: "AMD", name: "AMD", country: "US", relatedSectors: ["반도체", "AI"] },
  { ticker: "AVGO", name: "브로드컴", country: "US", relatedSectors: ["반도체", "AI"] },
  { ticker: "MU", name: "마이크론", country: "US", relatedSectors: ["반도체", "메모리", "HBM"] },
  { ticker: "INTC", name: "인텔", country: "US", relatedSectors: ["반도체", "파운드리"] },
  { ticker: "QCOM", name: "퀄컴", country: "US", relatedSectors: ["반도체", "스마트폰"] },
  { ticker: "ARM", name: "ARM", country: "US", relatedSectors: ["반도체", "설계"] },

  // 반도체 장비·파운드리
  { ticker: "TSM", name: "TSMC", country: "US", relatedSectors: ["파운드리", "반도체", "소부장"] },
  { ticker: "ASML", name: "ASML", country: "US", relatedSectors: ["반도체장비", "소부장"] },
  { ticker: "AMAT", name: "어플라이드머티리얼즈", country: "US", relatedSectors: ["반도체장비", "소부장"] },
  { ticker: "LRCX", name: "램리서치", country: "US", relatedSectors: ["반도체장비", "소부장"] },
  { ticker: "KLAC", name: "KLA", country: "US", relatedSectors: ["반도체장비", "소부장"] },

  // 빅테크 (설비투자 → 반도체 수요)
  { ticker: "AAPL", name: "애플", country: "US", relatedSectors: ["스마트폰", "부품", "디스플레이"] },
  { ticker: "MSFT", name: "마이크로소프트", country: "US", relatedSectors: ["데이터센터", "AI", "반도체"] },
  { ticker: "GOOGL", name: "알파벳", country: "US", relatedSectors: ["데이터센터", "AI"] },
  { ticker: "AMZN", name: "아마존", country: "US", relatedSectors: ["데이터센터", "AI", "물류"] },
  { ticker: "META", name: "메타", country: "US", relatedSectors: ["데이터센터", "AI"] },

  // 2차전지·전기차
  { ticker: "TSLA", name: "테슬라", country: "US", relatedSectors: ["2차전지", "전기차", "양극재"] },
  { ticker: "GM", name: "제너럴모터스", country: "US", relatedSectors: ["2차전지", "전기차"] },
  { ticker: "ALB", name: "앨버말", country: "US", relatedSectors: ["2차전지", "리튬", "양극재"] },

  // 바이오
  { ticker: "LLY", name: "일라이릴리", country: "US", relatedSectors: ["바이오", "비만치료제", "CDMO"] },
  { ticker: "NVO", name: "노보노디스크", country: "US", relatedSectors: ["바이오", "비만치료제", "CDMO"] },

  // 매크로·기타
  { ticker: "JPM", name: "JP모건", country: "US", relatedSectors: ["금융", "실적시즌"] },
  { ticker: "BA", name: "보잉", country: "US", relatedSectors: ["항공", "기계", "방산"] },
  { ticker: "CAT", name: "캐터필러", country: "US", relatedSectors: ["기계", "건설"] },
];
