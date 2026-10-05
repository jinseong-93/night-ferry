// KIS 공개 종목 마스터 파일을 받아 파싱합니다.
//
// API 가 아니라 공개 CDN 의 zip 파일입니다. cp949 고정폭 포맷입니다.
// 파싱 규격은 KIS 공식 저장소를 따랐습니다.
//   https://github.com/koreainvestment/open-trading-api/tree/main/stocks_info
//
// ⚠️ KOSPI 와 KOSDAQ 은 필드 수와 배치가 다릅니다. 공식 저장소도 파일이 둘로 나뉘어 있습니다.
//    KOSPI  70개 필드, 고정폭부 227자
//    KOSDAQ 64개 필드, 고정폭부 221자
//
// ⚠️ 공식 파이썬 코드는 228 / 222 로 자르는데, 파일을 한 줄씩 읽을 때 줄바꿈 문자가
//    포함돼 있어서 그렇습니다. 줄바꿈을 먼저 떼면 227 / 221 이 맞습니다.
//    한 칸 밀려도 에러가 나지 않고 조용히 틀린 값이 들어가므로 주의해야 합니다.
//
// ⚠️ 현재 상장 종목만 들어 있습니다. 상장폐지 종목이 빠져 백테스트에 생존 편향이
//    생깁니다. 피할 수 없는 한계이므로 결과 해석 시 감안하세요.
import { inflateRawSync } from "node:zlib";
import type { Market } from "@/modules/backtest/cost";

const URLS: Record<Market, string> = {
  KOSPI: "https://new.real.download.dws.co.kr/common/master/kospi_code.mst.zip",
  KOSDAQ: "https://new.real.download.dws.co.kr/common/master/kosdaq_code.mst.zip",
};

/** 우리가 쓰는 필드의 인덱스. 시장마다 다릅니다. */
type FieldIndex = {
  /** 증권그룹구분코드. ST=주식, EF=ETF, EN=ETN, RT=리츠, BC/SW/SR/IF/MF=펀드·워런트 */
  groupCode: number;
  /** 지수업종 대·중·소분류. 공식 kis_kospi_code_mst.py 의 part2_columns 2·3·4번째와 대조했습니다. */
  sectorL: number;
  sectorM: number;
  sectorS: number;
  etp: number;
  spac: number;
  overheated: number;
  suspended: number;
  liquidating: number;
  managed: number;
  warnLevel: number;
  warnPending: number;
  unfaithful: number;
  parValue: number;
  listedDate: number;
  listedShares: number;
  preferred: number;
  marketCap: number;
  /** 코스닥 전용: 투자주의환기종목 */
  alertKosdaq?: number;
};

type Spec = { widths: readonly number[]; idx: FieldIndex; tailLen: number };

const KOSPI_WIDTHS = [
  2, 1, 4, 4, 4, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 9, 5, 5, 1, 1, 1, 2, 1, 1,
  1, 2, 2, 2, 3, 1, 3, 12, 12, 8,
  15, 21, 2, 7, 1, 1, 1, 1, 1, 9,
  9, 9, 5, 9, 8, 9, 3, 1, 1, 1,
] as const;

const KOSDAQ_WIDTHS = [
  2, 1, 4, 4, 4, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 9, 5, 5, 1,
  1, 1, 2, 1, 1, 1, 2, 2, 2, 3,
  1, 3, 12, 12, 8, 15, 21, 2, 7, 1,
  1, 1, 1, 9, 9, 9, 5, 9, 8, 9,
  3, 1, 1, 1,
] as const;

const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);

const SPECS: Record<Market, Spec> = {
  KOSPI: {
    widths: KOSPI_WIDTHS,
    tailLen: sum(KOSPI_WIDTHS),
    idx: {
      groupCode: 0, sectorL: 2, sectorM: 3, sectorS: 4, etp: 12, spac: 19, overheated: 22,
      suspended: 34, liquidating: 35, managed: 36,
      warnLevel: 37, warnPending: 38, unfaithful: 39,
      parValue: 48, listedDate: 49, listedShares: 50,
      preferred: 54, marketCap: 65,
    },
  },
  KOSDAQ: {
    widths: KOSDAQ_WIDTHS,
    tailLen: sum(KOSDAQ_WIDTHS),
    idx: {
      groupCode: 0, sectorL: 2, sectorM: 3, sectorS: 4, etp: 8, spac: 14, overheated: 17, alertKosdaq: 20,
      suspended: 29, liquidating: 30, managed: 31,
      warnLevel: 32, warnPending: 33, unfaithful: 34,
      parValue: 43, listedDate: 44, listedShares: 45,
      preferred: 49, marketCap: 59,
    },
  },
};

export type StockRow = {
  code: string;
  name: string;
  market: Market;
  /** 증권그룹구분코드. 일반 주식은 "ST" 입니다. */
  groupCode: string;
  /** 지수업종 대·중·소분류 코드. "0000" 은 미분류라 null 로 둡니다. */
  sectorL: string | null;
  sectorM: string | null;
  sectorS: string | null;
  isSpac: boolean;
  isPreferred: boolean;
  isEtp: boolean;
  isManaged: boolean;
  isSuspended: boolean;
  isLiquidating: boolean;
  warnLevel: string | null;
  isWarnPending: boolean;
  isUnfaithful: boolean;
  isOverheated: boolean;
  /** 상장주수. 마스터 파일 단위가 천주입니다. */
  listedShares: number | null;
  /** 시가총액(억원) */
  marketCap: number | null;
  parValue: number | null;
  listedDate: string | null;
};

function splitFixed(s: string, widths: readonly number[]): string[] {
  const out: string[] = [];
  let at = 0;
  for (const w of widths) {
    out.push(s.slice(at, at + w).trim());
    at += w;
  }
  return out;
}

/** 마스터 파일은 플래그를 Y/N 과 1/0 으로 섞어 씁니다. 둘 다 받습니다. */
const yes = (v: string | undefined) => v === "Y" || v === "1";

const num = (v: string | undefined): number | null => {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const sector = (v: string | undefined): string | null => (v && /[1-9]/.test(v) ? v : null);

const toDate = (v: string | undefined): string | null =>
  v && /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null;

/** 마스터 파일 본문(cp949 디코드 완료)을 파싱합니다. */
export function parseMaster(text: string, market: Market): StockRow[] {
  const spec = SPECS[market];
  const rows: StockRow[] = [];

  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    // 앞부분은 단축코드(9) + 표준코드(12) + 한글명 이라 최소 22자는 더 필요합니다.
    if (line.length < spec.tailLen + 22) continue;

    const head = line.slice(0, line.length - spec.tailLen);
    const code = head.slice(0, 9).trim();
    if (!/^[0-9A-Z]{6}$/.test(code)) continue;

    const f = splitFixed(line.slice(-spec.tailLen), spec.widths);
    const i = spec.idx;

    const warn = f[i.warnLevel] ?? "";
    // 코스닥 투자주의환기종목도 제외 대상이라 경고로 취급합니다.
    const alerted = i.alertKosdaq !== undefined && yes(f[i.alertKosdaq]);
    const warnLevel = warn && warn !== "00" ? warn : alerted ? "환기" : null;

    rows.push({
      code,
      name: head.slice(21).trim(),
      market,
      groupCode: f[i.groupCode] ?? "",
      sectorL: sector(f[i.sectorL]),
      sectorM: sector(f[i.sectorM]),
      sectorS: sector(f[i.sectorS]),
      isSpac: yes(f[i.spac]),
      isPreferred: yes(f[i.preferred]),
      // ETP 플래그는 믿을 수 없습니다. ETF 가 전부 false 로 나옵니다.
      // 증권그룹구분코드로 판정합니다.
      isEtp: (f[i.groupCode] ?? "") === "EF" || (f[i.groupCode] ?? "") === "EN",
      isManaged: yes(f[i.managed]),
      isSuspended: yes(f[i.suspended]),
      isLiquidating: yes(f[i.liquidating]),
      warnLevel,
      isWarnPending: yes(f[i.warnPending]),
      isUnfaithful: yes(f[i.unfaithful]),
      isOverheated: yes(f[i.overheated]),
      listedShares: num(f[i.listedShares]),
      marketCap: num(f[i.marketCap]),
      parValue: num(f[i.parValue]),
      listedDate: toDate(f[i.listedDate]),
    });
  }
  return rows;
}

/** 마스터 파일을 내려받아 파싱합니다. */
export async function fetchMaster(market: Market): Promise<StockRow[]> {
  const res = await fetch(URLS[market]);
  if (!res.ok) throw new Error(`마스터 파일 다운로드 실패 (${market}): HTTP ${res.status}`);
  const raw = extractSingleFile(Buffer.from(await res.arrayBuffer()));
  // 한글 종목명이 cp949 입니다. euc-kr 디코더가 cp949 확장 영역까지 처리합니다.
  return parseMaster(new TextDecoder("euc-kr").decode(raw), market);
}

/** zip 에서 첫 번째 파일을 꺼냅니다. 마스터 zip 은 파일이 하나뿐입니다. */
function extractSingleFile(zip: Buffer): Buffer {
  if (zip.readUInt32LE(0) !== 0x04034b50) throw new Error("zip 형식이 아닙니다.");
  const method = zip.readUInt16LE(8);
  const start = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28);
  const body = zip.subarray(start);
  if (method === 0) return body;
  // zip 안의 deflate 는 zlib 헤더가 없는 raw 형식이라 inflateRaw 를 써야 합니다.
  // unzipSync 를 쓰면 "incorrect header check" 가 납니다.
  if (method === 8) return inflateRawSync(body);
  throw new Error(`지원하지 않는 압축 방식입니다: ${method}`);
}

/**
 * D1 의 하드 제외 조건 중 마스터 파일만으로 판정되는 부분입니다.
 *
 * ETF·ETN·리츠·펀드·워런트는 증권그룹구분코드로 걸러냅니다.
 * 마스터의 ETP 플래그는 믿을 수 없습니다 — ETF 가 전부 false 로 나옵니다.
 *
 * DR(외국주식예탁증권)과 FS(외국주식)도 제외합니다. 20종목 남짓이고
 * 국내 종목과 성격이 달라 종가매매 대상으로 보기 어렵습니다.
 */
export function isExcludedByMaster(s: StockRow): boolean {
  if (s.groupCode !== "ST") return true;
  return (
    s.isSpac || s.isPreferred ||
    s.isManaged || s.isSuspended || s.isLiquidating ||
    s.warnLevel !== null || s.isUnfaithful
  );
}
