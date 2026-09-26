// 텔레그램 웹훅을 등록·확인·해제합니다.
//
//   npm run webhook:set https://<배포주소>
//   npm run webhook:info
//   npm run webhook:delete
//
// secret token 은 .env.local 의 TELEGRAM_WEBHOOK_SECRET 을 씁니다.
// 배포한 Vercel 환경변수와 같은 값이어야 합니다. 다르면 모든 요청이 401 로 떨어집니다.
import { deleteWebhook, getWebhookInfo, setWebhook } from "@/modules/notifier/telegram";

const cmd = process.argv[2];
const url = process.argv[3];

const show = async () => {
  const info = await getWebhookInfo();
  console.log("URL            ", info.url || "(없음)");
  console.log("대기 중 업데이트", info.pending_update_count);
  // 마지막 오류가 남아 있으면 웹훅이 등록만 되고 실제로는 실패하고 있는 것입니다.
  if (info.last_error_message) console.log("마지막 오류    ", info.last_error_message);
};

try {
  if (cmd === "set") {
    if (!url) throw new Error("배포 주소가 필요합니다. 예: npm run webhook:set https://night-ferry.vercel.app");
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret) throw new Error("TELEGRAM_WEBHOOK_SECRET 이 없습니다. 이게 없으면 웹훅이 무방비로 열립니다.");
    const endpoint = `${url.replace(/\/$/, "")}/api/telegram/webhook`;
    await setWebhook(endpoint, secret);
    console.log("등록했습니다:", endpoint, "\n");
    await show();
  } else if (cmd === "delete") {
    await deleteWebhook();
    console.log("해제했습니다.\n");
    await show();
  } else {
    await show();
  }
} catch (e) {
  console.error("실패:", e instanceof Error ? e.message : e);
  process.exit(1);
}
