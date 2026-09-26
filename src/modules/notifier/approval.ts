// 승인 상태 관리.
//
// 서버리스는 요청 사이에 메모리가 남지 않습니다. 15:40 에 후보를 보낸 프로세스와
// 버튼을 눌렀을 때 응답하는 프로세스가 다르고, 매수 사이클은 또 다른 프로세스입니다.
// 그래서 승인 상태를 DB 에 둡니다.
import { asJson, db } from "@/lib/db";
import type { Market } from "@/modules/backtest/cost";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

export type Candidate = {
  symbol: string;
  name: string;
  close: number;
  market: Market;
  /** 정량 지표 요약. 항상 있습니다. */
  reason: string;
  /** LLM 이 정리한 상승 사유 한 줄. 분석 전이거나 실패하면 없습니다. */
  why?: string;
  /** 하룻밤 보유에 불리한 재료. 있으면 메시지에 경고로 붙습니다. */
  warn?: string;
};

export type Approval = {
  krxDay: string;
  status: ApprovalStatus;
  candidates: Candidate[];
  /** 승인된 종목코드. 아직 결정 전이면 null */
  approved: string[] | null;
  messageId: number | null;
};

type Row = {
  krx_day: string;
  status: ApprovalStatus;
  candidates: unknown;
  approved: unknown;
  message_id: number | null;
};

const toApproval = (r: Row): Approval => ({
  krxDay: r.krx_day,
  status: r.status,
  candidates: asJson<Candidate[]>(r.candidates) ?? [],
  approved: asJson<string[]>(r.approved),
  messageId: r.message_id,
});

/** 후보를 등록합니다. 같은 날 다시 부르면 기존 것을 덮어씁니다. */
export async function createApproval(
  krxDay: string,
  candidates: readonly Candidate[],
): Promise<void> {
  const sql = db();
  await sql`
    insert into approvals (krx_day, status, candidates, approved, message_id, decided_at)
    values (${krxDay}, 'pending', ${sql.json([...candidates])}, null, null, null)
    on conflict (krx_day) do update
      set status = 'pending', candidates = excluded.candidates,
          approved = null, message_id = null, decided_at = null, created_at = now()
  `;
}

export async function setMessageId(krxDay: string, messageId: number): Promise<void> {
  const sql = db();
  await sql`update approvals set message_id = ${messageId} where krx_day = ${krxDay}`;
}

export async function loadApproval(krxDay: string): Promise<Approval | null> {
  const sql = db();
  const rows = await sql<Row[]>`
    select to_char(krx_day,'YYYY-MM-DD') as krx_day, status, candidates, approved, message_id
    from approvals where krx_day = ${krxDay}
  `;
  return rows[0] ? toApproval(rows[0]) : null;
}

/**
 * 승인합니다. symbols 를 주면 그것만, 생략하면 후보 전체입니다.
 *
 * 이미 결정된 건은 바꾸지 않습니다. 버튼을 두 번 눌러도 한 번만 반영됩니다.
 * 돌려주는 값이 null 이면 "이미 처리됨" 입니다.
 */
export async function approve(
  krxDay: string,
  symbols?: readonly string[],
): Promise<Approval | null> {
  const sql = db();
  const current = await loadApproval(krxDay);
  if (!current || current.status !== "pending") return null;

  const valid = new Set(current.candidates.map((c) => c.symbol));
  const picked = symbols
    ? symbols.filter((s) => valid.has(s))
    : current.candidates.map((c) => c.symbol);

  const rows = await sql<Row[]>`
    update approvals
    set status = 'approved', approved = ${sql.json(picked)}, decided_at = now()
    where krx_day = ${krxDay} and status = 'pending'
    returning to_char(krx_day,'YYYY-MM-DD') as krx_day, status, candidates, approved, message_id
  `;
  return rows[0] ? toApproval(rows[0]) : null;
}

/** 오늘 쉽니다. */
export async function reject(krxDay: string): Promise<Approval | null> {
  const sql = db();
  const rows = await sql<Row[]>`
    update approvals
    set status = 'rejected', approved = ${sql.json([])}, decided_at = now()
    where krx_day = ${krxDay} and status = 'pending'
    returning to_char(krx_day,'YYYY-MM-DD') as krx_day, status, candidates, approved, message_id
  `;
  return rows[0] ? toApproval(rows[0]) : null;
}

/**
 * 승인된 종목만 돌려줍니다. 매수 사이클이 이걸 씁니다.
 *
 * 승인이 없거나 아직 대기 중이면 빈 배열입니다.
 * **대기 중을 승인으로 오인하면 안 됩니다.** 사람이 안 눌렀는데 사면 규칙 위반입니다.
 */
export async function approvedCandidates(krxDay: string): Promise<Candidate[]> {
  const a = await loadApproval(krxDay);
  if (!a || a.status !== "approved" || !a.approved) return [];
  const picked = new Set(a.approved);
  return a.candidates.filter((c) => picked.has(c.symbol));
}
