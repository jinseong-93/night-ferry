// 공시로 "왜 올랐는가"를 분류합니다.
//
// 브리프 3.4 의 두 조건을 LLM 없이 공시 제목만으로 1차 판정합니다.
//   - 악재성 공시 제외 (유상증자, CB·BW 발행, 전환청구 물량 상장)
//   - 이유 불명 제외 (상승을 설명할 공시가 없음)
//
// 한계: 공시로 안 잡히는 이유가 많습니다. 정책 수혜, 테마 확산, 해외 동종기업
// 등은 뉴스에만 있습니다. 즉 "공시 없음"이 곧 "이유 불명"은 아닙니다.
// 그래도 공시가 있는 쪽이 명확히 나으면 사유 확인이 값어치를 한다는 신호입니다.

/** 악재로 보는 공시. 주가 희석이나 부실 신호입니다. */
const BAD_PATTERNS: readonly [RegExp, string][] = [
  [/유상증자/, "유상증자"],
  [/전환사채|CB\s*발행/, "전환사채"],
  [/신주인수권부사채|BW\s*발행/, "신주인수권부사채"],
  [/교환사채/, "교환사채"],
  [/전환청구권행사/, "전환청구"],
  [/신주인수권행사/, "신주인수권행사"],
  [/무상감자|자본감소/, "감자"],
  [/불성실공시/, "불성실공시"],
  [/관리종목/, "관리종목"],
  [/상장폐지/, "상장폐지"],
  [/투자주의|투자경고|투자위험/, "시장경보"],
  [/횡령|배임/, "횡령·배임"],
  [/감사의견|의견거절|한정/, "감사의견"],
  [/회생절차|파산/, "회생·파산"],
];

/** 상승을 설명할 만한 호재성 공시. */
const GOOD_PATTERNS: readonly [RegExp, string][] = [
  [/단일판매|공급계약/, "수주·공급계약"],
  // 실제 제목이 "영업(잠정)실적(공정공시)" 라 괄호가 문자 그대로 들어갑니다.
  [/영업\(?잠정\)?실적|매출액또는손익구조|결산실적/, "실적"],
  [/신규시설투자|유형자산취득/, "설비투자"],
  [/타법인주식및출자증권취득/, "지분투자"],
  [/자기주식취득|자기주식|자사주/, "자사주"],
  [/무상증자/, "무상증자"],
  [/주식분할|액면분할/, "액면분할"],
  [/합병|분할|영업양수/, "합병·양수"],
  [/특허|기술이전|임상|품목허가|승인/, "기술·인허가"],
  [/현금·현물배당|배당/, "배당"],
  [/최대주주변경|경영권/, "경영권"],
];

export type ReasonKind = "호재" | "악재" | "중립" | "없음";

export type ReasonResult = {
  kind: ReasonKind;
  /** 판정 근거가 된 공시 제목들 */
  labels: string[];
  /** 그날 해당 종목의 공시 건수 */
  count: number;
};

function match(title: string, patterns: readonly [RegExp, string][]): string | null {
  for (const [re, label] of patterns) if (re.test(title)) return label;
  return null;
}

/**
 * 하루치 공시 제목들로 사유를 분류합니다.
 *
 * 악재가 하나라도 있으면 악재입니다. 호재와 섞여 있어도 그렇습니다.
 * 브리프 3.4 가 악재성 공시를 무조건 제외 조건으로 두었기 때문입니다.
 */
export function classifyReason(titles: readonly string[]): ReasonResult {
  if (titles.length === 0) return { kind: "없음", labels: [], count: 0 };

  const bad: string[] = [];
  const good: string[] = [];
  for (const t of titles) {
    const b = match(t, BAD_PATTERNS);
    if (b) { bad.push(b); continue; }
    const g = match(t, GOOD_PATTERNS);
    if (g) good.push(g);
  }

  if (bad.length > 0) return { kind: "악재", labels: [...new Set(bad)], count: titles.length };
  if (good.length > 0) return { kind: "호재", labels: [...new Set(good)], count: titles.length };
  // 공시는 있는데 호재도 악재도 아닌 경우입니다. 정기보고서, 주주총회 소집 등.
  return { kind: "중립", labels: [], count: titles.length };
}
