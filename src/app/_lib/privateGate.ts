// 비공개 화면의 주소 확인. /[secret] 아래 모든 화면이 처음에 부릅니다.
//
// 경로는 PRIVATE_PAGE_PATH 환경변수에만 있습니다(코드에 박으면 저장소 공개 때 노출).
// 설정이 없으면 열지 않습니다. 누락이 구멍이 되면 안 됩니다(안전 규칙 5).
import { notFound } from "next/navigation";

export function requireSecret(secret: string): void {
  const expected = process.env["PRIVATE_PAGE_PATH"];
  if (!expected || secret !== expected) notFound();
}
