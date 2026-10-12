// 비공개 화면 상단 줄의 장 상태 시계. 1초마다 KST 시각과 장중·시간외·마감을 보여 줍니다.
//
// 휴장일은 브라우저가 모르므로 서버가 tradingDay 로 알려 줍니다. 표시용일 뿐 매매 판단에 쓰지 않습니다.
"use client";

import { useEffect, useState } from "react";

const FMT = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
const HM = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

function phase(now: Date, tradingDay: boolean): { text: string; live: boolean } {
  if (!tradingDay) return { text: "휴장", live: false };
  const [h, m] = HM.format(now).split(":").map(Number);
  const t = h! * 60 + m!;
  if (t >= 8 * 60 + 30 && t < 9 * 60) return { text: "장전 동시호가", live: true };
  if (t >= 9 * 60 && t < 15 * 60 + 20) return { text: "장중", live: true };
  if (t >= 15 * 60 + 20 && t < 15 * 60 + 30) return { text: "장마감 동시호가", live: true };
  if (t >= 15 * 60 + 40 && t < 16 * 60) return { text: "시간외 종가", live: true };
  return { text: "장 마감", live: false };
}

export function MarketClock({ tradingDay }: { tradingDay: boolean }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!now) return <span className="clock" />;
  const p = phase(now, tradingDay);
  return (
    <span className="clock">
      <span className={`dot${p.live ? " live" : ""}`} />
      <span>{p.text}</span>
      <span className="num muted">{FMT.format(now)}</span>
    </span>
  );
}
