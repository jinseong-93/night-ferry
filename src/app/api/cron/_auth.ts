// Cron 엔드포인트 공통 인증.
//
// 스케줄러가 Authorization: Bearer <CRON_SECRET> 로 부릅니다.
// 어떤 스케줄러를 고르든(D8 미정) 호출 방식이 같도록 이 한 가지로 통일합니다.
import { NextResponse, type NextRequest } from "next/server";

export function requireCronSecret(req: NextRequest): NextResponse | null {
  const secret = process.env["CRON_SECRET"];
  // 설정이 없으면 통과시키지 않습니다. 열어두는 것보다 막는 쪽입니다.
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return null;
}
