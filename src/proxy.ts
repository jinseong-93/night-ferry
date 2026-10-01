// /my 비공개 화면을 비밀번호로 막습니다.
//
// Next 16 에서 middleware 가 proxy 로 바뀌었습니다.
//
// 공개 웹과 API 라우트는 건드리지 않습니다. cron 과 텔레그램 웹훅이
// 막히면 매매가 멈추므로 matcher 를 /my 로만 좁혔습니다.
import { NextResponse, type NextRequest } from "next/server";

export default function proxy(req: NextRequest) {
  // 비밀번호가 설정돼 있지 않으면 열지 않습니다.
  // 설정 누락이 보안 구멍이 되면 안 됩니다(CLAUDE.md 안전 규칙 5).
  const expected = process.env["PRIVATE_PAGE_PASSWORD"];
  if (!expected) {
    return new NextResponse("PRIVATE_PAGE_PASSWORD 가 설정되지 않았습니다.", { status: 503 });
  }

  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Basic ")) {
    const [, pass] = atob(auth.slice(6)).split(":");
    // 사용자명은 보지 않습니다. 비밀번호만 맞으면 됩니다.
    if (pass === expected) return NextResponse.next();
  }

  return new NextResponse("인증이 필요합니다.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="night-ferry", charset="UTF-8"' },
  });
}

export const config = { matcher: "/my/:path*" };
