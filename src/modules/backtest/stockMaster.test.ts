import { describe, expect, it } from "vitest";
import { isExcludedByMaster, parseMaster } from "@/modules/backtest/stockMaster";

/**
 * 실제 마스터 파일에서 떼어낸 삼성전자 한 줄입니다.
 * 앞부분(단축코드 9 + 표준코드 12 + 한글명) + 고정폭 227자.
 */
function buildLine(opts: {
  code: string;
  name: string;
  groupCode?: string;
  거래정지?: string;
  관리종목?: string;
  우선주?: string;
  상장일자?: string;
  상장주수?: string;
  시가총액?: string;
  업종?: [string, string, string];
}): string {
  const W = [
    2, 1, 4, 4, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 9, 5, 5, 1, 1, 1, 2, 1, 1,
    1, 2, 2, 2, 3, 1, 3, 12, 12, 8, 15, 21, 2, 7, 1, 1, 1, 1, 1, 9,
    9, 9, 5, 9, 8, 9, 3, 1, 1, 1,
  ];
  const f = W.map((w) => "0".repeat(w));
  const put = (i: number, v: string) => {
    f[i] = v.padStart(W[i]!, "0").slice(0, W[i]!);
  };
  f[0] = (opts.groupCode ?? "ST").padEnd(2).slice(0, 2);
  if (opts.업종) { put(2, opts.업종[0]); put(3, opts.업종[1]); put(4, opts.업종[2]); }
  put(34, opts.거래정지 ?? "N");
  put(35, "N");
  put(36, opts.관리종목 ?? "N");
  put(37, "00");
  put(38, "N");
  put(39, "N");
  put(49, opts.상장일자 ?? "19750611");
  put(50, opts.상장주수 ?? "000000005846278");
  put(54, opts.우선주 ?? "0");
  put(65, opts.시가총액 ?? "016164960");
  const head = opts.code.padEnd(9) + "KR7005930003".padEnd(12) + opts.name;
  return head + f.join("");
}

describe("parseMaster", () => {
  it("고정폭 필드를 올바른 위치에서 읽는다", () => {
    const rows = parseMaster(buildLine({ code: "005930", name: "삼성전자" }), "KOSPI");
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    expect(r.code).toBe("005930");
    expect(r.name).toBe("삼성전자");
    expect(r.market).toBe("KOSPI");
    expect(r.listedDate).toBe("1975-06-11");
    expect(r.listedShares).toBe(5_846_278);
    expect(r.marketCap).toBe(16_164_960);
    expect(r.isSuspended).toBe(false);
    expect(r.isManaged).toBe(false);
    expect(r.isPreferred).toBe(false);
    expect(r.groupCode).toBe("ST");
  });

  it("ETF·ETN 은 증권그룹구분코드로 걸러낸다", () => {
    // ETP 플래그는 ETF 에서도 false 로 나와 믿을 수 없습니다.
    const etf = parseMaster(buildLine({ code: "069500", name: "KODEX 200", groupCode: "EF" }), "KOSPI")[0]!;
    expect(etf.isEtp).toBe(true);
    expect(isExcludedByMaster(etf)).toBe(true);

    const etn = parseMaster(buildLine({ code: "550001", name: "테스트ETN", groupCode: "EN" }), "KOSPI")[0]!;
    expect(isExcludedByMaster(etn)).toBe(true);

    const reit = parseMaster(buildLine({ code: "0030R0", name: "대신밸류리츠", groupCode: "RT" }), "KOSPI")[0]!;
    expect(isExcludedByMaster(reit)).toBe(true);
  });

  it("지수업종 대·중·소분류를 읽고, 0000 은 미분류(null)로 둔다", () => {
    const r = parseMaster(buildLine({ code: "005930", name: "삼성전자", 업종: ["0001", "0013", "0000"] }), "KOSPI")[0]!;
    expect(r.sectorL).toBe("0001");
    expect(r.sectorM).toBe("0013");
    expect(r.sectorS).toBeNull();
    // 업종 필드가 앞쪽에 있어 뒤 필드 위치를 밀지 않는지 함께 확인합니다.
    expect(r.marketCap).toBe(16_164_960);
  });

  it("일반 주식은 통과시킨다", () => {
    const st = parseMaster(buildLine({ code: "005930", name: "삼성전자" }), "KOSPI")[0]!;
    expect(isExcludedByMaster(st)).toBe(false);
  });

  it("플래그를 Y 와 1 둘 다 인식한다", () => {
    // 마스터 파일이 필드마다 다른 표기를 씁니다.
    const a = parseMaster(buildLine({ code: "000001", name: "테스트", 거래정지: "Y" }), "KOSPI")[0]!;
    expect(a.isSuspended).toBe(true);
    const b = parseMaster(buildLine({ code: "000002", name: "테스트우", 우선주: "1" }), "KOSPI")[0]!;
    expect(b.isPreferred).toBe(true);
  });

  it("관리종목을 잡는다", () => {
    const r = parseMaster(buildLine({ code: "000003", name: "관리", 관리종목: "Y" }), "KOSPI")[0]!;
    expect(r.isManaged).toBe(true);
  });

  it("CRLF 줄바꿈에도 필드가 밀리지 않는다", () => {
    const withCr = buildLine({ code: "005930", name: "삼성전자" }) + "\r";
    const r = parseMaster(withCr, "KOSPI")[0]!;
    expect(r.listedDate).toBe("1975-06-11");
  });

  it("짧은 줄과 잘못된 코드는 건너뛴다", () => {
    expect(parseMaster("너무짧음", "KOSPI")).toHaveLength(0);
  });
});
