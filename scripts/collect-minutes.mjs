// 청산일 장 초반 분봉을 수집합니다. 실행: npm run minutes:collect
//
// 실제 매수 후보가 된 (종목, 청산일) 조합만 받습니다. 전 종목이 아니라
// 643건 남짓이라 몇 분이면 끝납니다.
import { asJson, closeDb, db } from "../src/lib/db.ts";
import { settle } from "../src/modules/backtest/cost.ts";
import { MINUTE_HISTORY_FROM, doneMinutes, fetchMinuteBars, markMinute, saveMinuteBars } from "../src/modules/backtest/minuteBars.ts";
import { loadBars, loadStockMeta } from "../src/modules/backtest/store.ts";
import { loadDisclosureTitles } from "../src/modules/briefing/dart.ts";
import { classifyReason } from "../src/modules/briefing/reason.ts";

for (const n of ["DATABASE_URL","KIS_APP_KEY","KIS_APP_SECRET","KIS_ACCOUNT_NO"]) {
  if (!process.env[n]) { console.error(`환경변수 ${n} 없음`); process.exit(1); }
}

try {
  const sql = db();
  const CACHE = "minute_targets";
  const cached = await sql`select value from strategy_params where key = ${CACHE}`;
  let targets;

  const cachedVal = asJson(cached[0]?.value);
  if (cachedVal?.list) {
    targets = cachedVal.list;
    console.log(`대상 캐시 사용 (${targets.length}건)`);
  } else {
    console.log("대상 계산 중...");
    const { days, barsByDay } = await loadBars("2000-01-01","2099-12-31");
    const meta = await loadStockMeta();
    const disc = await loadDisclosureTitles(days[0], days[days.length-1]);
    const hist = new Map(), past = new Map();
    const list = [];

    for (let i=1;i<days.length-1;i++){
      const day=days[i], next=days[i+1];
      const bars=barsByDay.get(day)??[];
      const nb2=new Map((barsByDay.get(next)??[]).map(b=>[b.code,b]));
      const dd=disc.get(day)??new Map();
      for(const b of bars){
        const h=hist.get(b.code)??[], prev=h[h.length-1];
        if(prev&&prev.close>0){
          const chg=b.close/prev.close-1, m=meta.get(b.code);
          if(!m?.excludedByMaster&&(m?.marketCap??0)>=1000&&b.tradeValue>=1e10
             &&chg>=0.02&&chg<0.22&&prev.volume>0&&b.volume/prev.volume>=1.5){
            const nb=nb2.get(b.code);
            if(nb&&nb.open>0){
              const po=past.get(b.code)??[]; const range=b.high-b.low;
              // 분봉이 있는 구간만. 청산 시점 비교는 진입 조건과 독립이므로
              // D1 을 전부 걸지 않고 넓게 모읍니다(표본을 키우기 위해).
              // D1 통과 여부는 따로 표시해 두고 분석에서 나눠 봅니다.
              if(next >= MINUTE_HISTORY_FROM){
                const d1 = po.length>=3 && po.reduce((a,x)=>a+x,0)/po.length>0.005
                  && b.open>0 && (b.close-b.open)/b.open<=0.02
                  && range>0 && (b.close-b.low)/range<0.7
                  && range/prev.close<0.10
                  && classifyReason(dd.get(b.code)??[]).kind!=="악재";
                // 넓은 후보: 기본 조건 + 종가 상단 아님 (청산 비교에 쓸 만한 모집단)
                if(d1 || (range>0 && (b.close-b.low)/range<0.7)){
                  list.push({code:b.code, buyDay:day, sellDay:next, buyPrice:b.close, market:b.market, d1});
                }
              }
              po.push(settle({buyPrice:b.close,sellPrice:nb.open,qty:1,market:b.market}).netReturn);
              past.set(b.code,po);
            }
          }
        }
        h.push({close:b.close,high:b.high,low:b.low,open:b.open,volume:b.volume});
        if(h.length>70)h.shift(); hist.set(b.code,h);
      }
      barsByDay.delete(days[i-1]);
    }
    targets = list;
    await sql`
      insert into strategy_params (key, value, note)
      values (${CACHE}, ${sql.json({list})}, 'D2 검증용 분봉 수집 대상')
      on conflict (key) do update set value=excluded.value, updated_at=now()
    `;
    console.log(`대상 계산·저장 완료 (${targets.length}건)`);
  }

  const done = await doneMinutes();
  const todo = targets.filter(t => !done.has(`${t.code}|${t.sellDay}`));
  console.log(`전체 ${targets.length}건, 완료 ${done.size}, 남은 ${todo.length}`);
  if (todo.length) console.log(`예상 약 ${Math.ceil(todo.length*0.6/60)}분\n`);

  const started=Date.now(); let ok=0, failed=0, rows=0;
  for (const [i,t] of todo.entries()) {
    try {
      const bars = await fetchMinuteBars(t.code, t.sellDay);
      await saveMinuteBars(bars);
      await markMinute(t.code, t.sellDay, bars.length, "done");
      ok++; rows += bars.length;
    } catch(e) {
      const msg = e instanceof Error ? e.message : String(e);
      await markMinute(t.code, t.sellDay, 0, "failed", msg);
      failed++;
      if (failed<=5) console.error(`  ${t.code} ${t.sellDay}: ${msg}`);
    }
    const n=i+1;
    if (n%100===0 || n===todo.length) {
      const mins=(Date.now()-started)/60000;
      console.log(`${n}/${todo.length}  성공 ${ok} 실패 ${failed}  분봉 ${rows.toLocaleString()}개  경과 ${mins.toFixed(1)}분  남은 ${((mins/n)*(todo.length-n)).toFixed(0)}분`);
    }
  }
  console.log(`\n완료: 성공 ${ok}, 실패 ${failed}, 분봉 ${rows.toLocaleString()}개`);
} finally { await closeDb(); }
