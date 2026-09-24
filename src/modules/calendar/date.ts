// 날짜 문자열(YYYY-MM-DD) 산술. 타임존을 타지 않도록 UTC 기준으로만 계산합니다.

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function parse(ymd: string): Date {
  if (!YMD.test(ymd)) throw new Error(`날짜 형식이 YYYY-MM-DD 가 아닙니다: ${ymd}`);
  const d = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`유효하지 않은 날짜입니다: ${ymd}`);
  return d;
}

/** n일 뒤(음수면 앞)의 날짜. */
export function addDays(ymd: string, n: number): string {
  const d = parse(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** YYYY-MM-DD → YYYYMMDD. KIS API 입력 형식입니다. */
export function toCompact(ymd: string): string {
  parse(ymd);
  return ymd.replaceAll("-", "");
}

/** YYYYMMDD → YYYY-MM-DD. KIS API 응답 형식입니다. */
export function fromCompact(compact: string): string {
  if (!/^\d{8}$/.test(compact)) throw new Error(`날짜 형식이 YYYYMMDD 가 아닙니다: ${compact}`);
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}
