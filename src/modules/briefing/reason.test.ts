import { describe, expect, it } from "vitest";
import { classifyReason } from "@/modules/briefing/reason";

describe("classifyReason", () => {
  it("공시가 없으면 '없음' 이다", () => {
    expect(classifyReason([]).kind).toBe("없음");
  });

  it("수주·실적 공시는 호재다", () => {
    expect(classifyReason(["단일판매ㆍ공급계약체결"]).kind).toBe("호재");
    expect(classifyReason(["영업(잠정)실적(공정공시)"]).kind).toBe("호재");
  });

  it("유상증자·CB 는 악재다", () => {
    expect(classifyReason(["주요사항보고서(유상증자결정)"]).kind).toBe("악재");
    expect(classifyReason(["주요사항보고서(전환사채권발행결정)"]).kind).toBe("악재");
  });

  it("악재가 섞여 있으면 악재로 본다", () => {
    // 브리프 3.4 가 악재성 공시를 무조건 제외 조건으로 두었습니다.
    const r = classifyReason(["단일판매ㆍ공급계약체결", "주요사항보고서(유상증자결정)"]);
    expect(r.kind).toBe("악재");
    expect(r.labels).toContain("유상증자");
  });

  it("정기보고서 같은 건 중립이다", () => {
    expect(classifyReason(["분기보고서", "주주총회소집공고"]).kind).toBe("중립");
  });

  it("시장경보·관리종목은 악재다", () => {
    expect(classifyReason(["투자주의종목지정"]).kind).toBe("악재");
    expect(classifyReason(["불성실공시법인지정"]).kind).toBe("악재");
  });

  it("공시 건수를 센다", () => {
    expect(classifyReason(["분기보고서", "주주총회소집공고"]).count).toBe(2);
  });

  it("같은 라벨은 중복 제거한다", () => {
    const r = classifyReason(["단일판매ㆍ공급계약체결", "단일판매ㆍ공급계약체결(자율공시)"]);
    expect(r.labels).toEqual(["수주·공급계약"]);
  });
});
