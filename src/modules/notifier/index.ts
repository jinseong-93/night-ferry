// 텔레그램 알림·승인·명령 처리.
//
// 제어는 여기로만 합니다. 공개 웹에는 쓰기 API 를 두지 않습니다(CLAUDE.md).
//
// 보안 두 겹
//   1. 웹훅 secret token — 우리 서버를 직접 때린 요청을 거부
//   2. chat_id — 본인이 아니면 전부 무시
export {
  approve, approvedCandidates, createApproval, loadApproval, reject, setMessageId,
  type Approval, type ApprovalStatus, type Candidate,
} from "@/modules/notifier/approval";
export {
  balanceMessage, candidateMessage, decidedMessage, errorMessage,
  noCandidateMessage, orderResultMessage, pausedMessage,
} from "@/modules/notifier/messages";
export {
  answerCallback, clearButtons, deleteWebhook, getWebhookInfo, ownerChatId,
  sendMessage, setWebhook, TelegramError, type Button, type SendOptions, type WebhookInfo,
} from "@/modules/notifier/telegram";
export { handleUpdate, isOwner, verifySecret, type HandleResult, type SwingHandlers, type Update } from "@/modules/notifier/webhook";
