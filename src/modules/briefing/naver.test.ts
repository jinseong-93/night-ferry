// 네이버 응답 정리. 태그와 엔티티를 그대로 두면 LLM 입력이 지저분해집니다.
import { describe, expect, it } from "vitest";
import { clean, inRange, toKstDay } from "@/modules/briefing/naver";

describe("clean", () => {
  it("검색어 강조 태그를 지웁니다", () => {
    expect(clean("<b>삼성전자</b> 3분기 실적 발표")).toBe("삼성전자 3분기 실적 발표");
  });

  it("HTML 엔티티를 되돌립니다", () => {
    expect(clean("&quot;호실적&quot; &amp; 목표가 상향")).toBe('"호실적" & 목표가 상향');
  });

  it("&amp; 를 마지막에 풀어 이중 디코딩을 피합니다", () => {
    // &amp;lt; 는 문자 그대로 "&lt;" 여야 합니다. 태그로 되살아나면 안 됩니다.
    expect(clean("&amp;lt;b&amp;gt;")).toBe("&lt;b&gt;");
  });

  it("앞뒤 공백을 자릅니다", () => {
    expect(clean("  기사 제목  ")).toBe("기사 제목");
  });
});

describe("toKstDay", () => {
  it("RFC 1123 을 KST 날짜로 바꿉니다", () => {
    expect(toKstDay("Wed, 23 Sep 2026 14:30:00 +0900")).toBe("2026-09-23");
  });

  it("UTC 를 KST 로 옮겨 날짜가 넘어갑니다", () => {
    // 22일 16:00 UTC = 23일 01:00 KST
    expect(toKstDay("Tue, 22 Sep 2026 16:00:00 +0000")).toBe("2026-09-23");
  });

  it("파싱할 수 없으면 null 입니다", () => {
    expect(toKstDay("어제")).toBeNull();
  });
});

describe("inRange", () => {
  it("fromDay 가 없으면 그날 하루만", () => {
    expect(inRange("2026-10-07", "2026-10-07")).toBe(true);
    expect(inRange("2026-10-06", "2026-10-07")).toBe(false);
  });
  it("fromDay 가 있으면 그 사이 — 미래 기사(날짜 오류)는 뺀다", () => {
    expect(inRange("2026-10-05", "2026-10-07", "2026-10-05")).toBe(true);
    expect(inRange("2026-10-04", "2026-10-07", "2026-10-05")).toBe(false);
    expect(inRange("2026-10-08", "2026-10-07", "2026-10-05")).toBe(false);
  });
  it("날짜를 모르면 뺀다", () => expect(inRange(null, "2026-10-07", "2026-10-05")).toBe(false));
});
