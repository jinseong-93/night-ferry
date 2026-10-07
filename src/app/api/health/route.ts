// 배포 확인용. 인증 없이 열려 있지만 비밀은 담지 않습니다.
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * 반드시 대괄호로 읽습니다.
 *
 * Next.js 는 빌드할 때 `process.env.FOO` 를 그 시점의 값으로 치환합니다.
 * 환경변수가 없는 상태에서 빌드된 번들이 캐시로 재사용되면 undefined 가
 * 박힌 채 남아, 나중에 변수를 넣어도 계속 없는 것으로 보입니다.
 * 대괄호 접근은 치환 대상이 아니라 요청 시점에 실제 값을 읽습니다.
 */
const has = (key: string): boolean => Boolean(process.env[key]);

export function GET() {
  return NextResponse.json({
    ok: true,
    service: "night-ferry",
    time: new Date().toISOString(),
    // 설정이 들어갔는지만 봅니다. 값은 절대 내보내지 않습니다.
    configured: {
      db: has("DATABASE_URL"),
      kis: has("KIS_APP_KEY") && has("KIS_APP_SECRET"),
      telegram: has("TELEGRAM_BOT_TOKEN") && has("TELEGRAM_CHAT_ID"),
      cron: has("CRON_SECRET"),
      // 아래 셋은 4단계 briefing 과 실적 배치용입니다. 없어도 매매는 돕니다.
      dart: has("DART_API_KEY"),
      naver: has("NAVER_CLIENT_ID") && has("NAVER_CLIENT_SECRET"),
      anthropic: has("ANTHROPIC_API_KEY"),
      // 테마 스윙 계좌(docs/THEME_PLAN.md). 없으면 테마 스윙만 멈추고 D1 은 돕니다.
      swing: has("KIS_SWING_APP_KEY") && has("KIS_SWING_APP_SECRET") && has("KIS_SWING_ACCOUNT_NO"),
    },
    // 잠금 상태도 눈으로 확인합니다. 값 자체가 비밀이 아닙니다.
    locks: {
      mode: process.env["KIS_MODE"] ?? "(미설정)",
      dryRun: process.env["DRY_RUN"] ?? "(미설정)",
      allowRealTrading: process.env["ALLOW_REAL_TRADING"] ?? "(미설정)",
      swingDryRun: process.env["SWING_DRY_RUN"] ?? "(미설정)",
      swingAllowRealTrading: process.env["SWING_ALLOW_REAL_TRADING"] ?? "(미설정)",
    },
  });
}
