// 예전 테마 스윙 상세 주소. 새 3칸 화면의 그 종목으로 넘깁니다(북마크가 깨지지 않게).
import { redirect } from "next/navigation";
import { requireSecret } from "@/app/_lib/privateGate";

export default async function SwingDetail({ params }: { params: Promise<{ secret: string; id: string }> }) {
  const { secret, id } = await params;
  requireSecret(secret);
  redirect(`/${secret}?tab=swing&sel=${encodeURIComponent(id)}`);
}
