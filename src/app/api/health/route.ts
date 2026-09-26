// 배포 확인용. 인증 없이 열려 있지만 비밀은 담지 않습니다.
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({
    ok: true,
    service: "night-ferry",
    time: new Date().toISOString(),
    // 설정이 들어갔는지만 봅니다. 값은 절대 내보내지 않습니다.
    configured: {
      db: Boolean(process.env.DATABASE_URL),
      kis: Boolean(process.env.KIS_APP_KEY && process.env.KIS_APP_SECRET),
      telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      cron: Boolean(process.env.CRON_SECRET),
    },
  });
}
