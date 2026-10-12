// 예전 종가매매 상세 주소. 새 3칸 화면의 그 종목으로 넘깁니다(북마크가 깨지지 않게).
import { redirect } from "next/navigation";
import { requireSecret } from "@/app/_lib/privateGate";

export default async function D1Detail({ params }: { params: Promise<{ secret: string; day: string; symbol: string }> }) {
  const { secret, day, symbol } = await params;
  requireSecret(secret);
  redirect(`/${secret}?tab=d1&sel=${encodeURIComponent(`${day}_${symbol}`)}`);
}
