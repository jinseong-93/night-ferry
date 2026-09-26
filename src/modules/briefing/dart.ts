// DART 공시 수집.
//
// 종가매매에서 "왜 올랐는가"를 설명하는 1차 근거입니다.
// 브리프 3.4 의 "이유 불명 종목 제외" 가설을 검증하는 데 씁니다.
//
// list.json 응답에 stock_code 가 직접 들어 있어 corpCode.xml 매핑이 필요 없습니다.
// 일 20,000건 한도이고 2년치가 약 3,000회 호출이라 넉넉합니다.
import { db } from "@/lib/db";

const API = "https://opendart.fss.or.kr/api/list.json";
const PAGE_SIZE = 100;

export type Disclosure = {
  rceptNo: string;
  corpCode: string;
  corpName: string;
  stockCode: string | null;
  corpCls: string | null;
  reportNm: string;
  flrNm: string | null;
  rceptDt: string; // YYYY-MM-DD
  rm: string | null;
};

type ListItem = {
  rcept_no: string;
  corp_code: string;
  corp_name: string;
  stock_code?: string;
  corp_cls?: string;
  report_nm: string;
  flr_nm?: string;
  rcept_dt: string;
  rm?: string;
};

type ListResponse = {
  status: string;
  message: string;
  page_no?: number;
  total_page?: number;
  total_count?: number;
  list?: ListItem[];
};

export class DartError extends Error {
  readonly status: string;
  constructor(status: string, message: string) {
    super(`DART ${status}: ${message}`);
    this.name = "DartError";
    this.status = status;
  }
}

/** 하루치 공시를 전부 받습니다. 페이지를 끝까지 따라갑니다. */
export async function fetchDisclosures(day: string): Promise<Disclosure[]> {
  const key = process.env["DART_API_KEY"];
  if (!key) throw new Error("DART_API_KEY 환경변수가 설정되지 않았습니다.");

  const compact = day.replaceAll("-", "");
  const out: Disclosure[] = [];

  for (let page = 1; page <= 200; page++) {
    const url = new URL(API);
    url.searchParams.set("crtfc_key", key);
    url.searchParams.set("bgn_de", compact);
    url.searchParams.set("end_de", compact);
    url.searchParams.set("page_count", String(PAGE_SIZE));
    url.searchParams.set("page_no", String(page));

    const res = await fetch(url, { cache: "no-store" });
    const data = (await res.json()) as ListResponse;

    // 013 = 조회된 데이터가 없음. 휴장일이나 공시가 없는 날입니다.
    if (data.status === "013") break;
    if (data.status !== "000") throw new DartError(data.status, data.message);

    for (const x of data.list ?? []) {
      const d = x.rcept_dt;
      out.push({
        rceptNo: x.rcept_no,
        corpCode: x.corp_code,
        corpName: x.corp_name,
        stockCode: x.stock_code?.trim() || null,
        corpCls: x.corp_cls ?? null,
        reportNm: x.report_nm.trim(),
        flrNm: x.flr_nm ?? null,
        rceptDt: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
        rm: x.rm ?? null,
      });
    }

    if (!data.total_page || page >= data.total_page) break;
  }

  return out;
}

export async function saveDisclosures(rows: readonly Disclosure[]): Promise<number> {
  if (rows.length === 0) return 0;
  const sql = db();
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => ({
      rcept_no: r.rceptNo,
      corp_code: r.corpCode,
      corp_name: r.corpName,
      stock_code: r.stockCode,
      corp_cls: r.corpCls,
      report_nm: r.reportNm,
      flr_nm: r.flrNm,
      rcept_dt: r.rceptDt,
      rm: r.rm,
    }));
    await sql`
      insert into disclosures ${sql(chunk)}
      on conflict (rcept_no) do nothing
    `;
  }
  return rows.length;
}

export async function doneDays(): Promise<Set<string>> {
  const sql = db();
  const rows = await sql<{ d: string }[]>`
    select to_char(rcept_dt,'YYYY-MM-DD') as d from disclosure_progress where status = 'done'
  `;
  return new Set(rows.map((r) => r.d));
}

export async function markDay(
  day: string,
  rows: number,
  status: "done" | "failed",
  error?: string,
): Promise<void> {
  const sql = db();
  await sql`
    insert into disclosure_progress (rcept_dt, rows, status, error)
    values (${day}, ${rows}, ${status}, ${error ?? null})
    on conflict (rcept_dt) do update
      set rows = excluded.rows, status = excluded.status,
          error = excluded.error, updated_at = now()
  `;
}

/**
 * 날짜별·종목별 공시 제목을 읽습니다.
 * 백테스트에서 "그날 이 종목에 무슨 공시가 있었나"를 보기 위한 것입니다.
 */
export async function loadDisclosureTitles(
  fromDay: string,
  toDay: string,
): Promise<Map<string, Map<string, string[]>>> {
  const sql = db();
  const rows = await sql<{ d: string; code: string; report_nm: string }[]>`
    select to_char(rcept_dt,'YYYY-MM-DD') as d, stock_code as code, report_nm
    from disclosures
    where rcept_dt between ${fromDay} and ${toDay} and stock_code is not null
  `;

  const byDay = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    let day = byDay.get(r.d);
    if (!day) { day = new Map(); byDay.set(r.d, day); }
    const list = day.get(r.code);
    if (list) list.push(r.report_nm);
    else day.set(r.code, [r.report_nm]);
  }
  return byDay;
}
