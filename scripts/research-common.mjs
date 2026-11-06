// 이평선·RSI 백테스트 스크립트가 같이 쓰는 것 — 일봉 읽기(국내·미국), 비용, 시장 필터, 기준선(무작위 진입·시장 보유), 결과 줄.
//
// 같은 기준으로 비교하려고 한곳에 둡니다. 계산은 연구 DB 만 읽습니다.
import { db } from "../src/lib/db.ts";
import { settle } from "../src/modules/backtest/cost.ts";
import { loadBars } from "../src/modules/backtest/store.ts";
import { PRICE_SCALE } from "../src/modules/backtest/usPrices.ts";
import { pct, stats } from "./report-stats.mjs";

export const SPLIT = "2023-01-01";
/** 미국 수수료 편도 기본값. 본인 계좌 실제 값을 모르는 출발값입니다(context-notes 2026-11-06). --fee=0.0007 처럼 바꿉니다 */
export let US_COMMISSION = 0.0025;
export const USD_KRW = 1355;
/** 미국 20일 평균 거래대금 하한(달러). 2,000만 달러 ≈ 271억원 */
export const US_MIN_TRADE_VALUE = 20_000_000;

/** 명령줄 — --us, --fee=편도수수료(미국), 날짜 두 개 */
export function parseArgs(argv) {
  const us = argv.includes("--us");
  const fee = argv.find((a) => a.startsWith("--fee="));
  if (fee) US_COMMISSION = Number(fee.slice(6));
  const [from, to] = argv.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  return { us, from: from ?? "2000-01-01", to: to ?? "2099-12-31" };
}

/** 종목별 일봉(날짜 오름차순)과 전체 거래일. 미국은 가격을 달러(소수)로 바꿉니다 */
export async function loadByCode(us, fromDay, toDay) {
  const byCode = new Map();
  const push = (b) => {
    const list = byCode.get(b.code);
    if (list) list.push(b);
    else byCode.set(b.code, [b]);
  };
  if (!us) {
    const { days, barsByDay } = await loadBars(fromDay, toDay);
    for (const d of days) for (const b of barsByDay.get(d)) push(b);
    return { days, byCode };
  }
  const rows = await db()`
    select symbol, to_char(trade_day,'YYYY-MM-DD') as d, open, high, low, close, volume, trade_value
    from us_daily_prices where trade_day between ${fromDay} and ${toDay} order by symbol, trade_day`;
  const daySet = new Set();
  for (const r of rows) {
    daySet.add(r.d);
    push({ code: r.symbol, market: "US", tradeDay: r.d, open: Number(r.open) / PRICE_SCALE, high: Number(r.high) / PRICE_SCALE,
      low: Number(r.low) / PRICE_SCALE, close: Number(r.close) / PRICE_SCALE, volume: Number(r.volume), tradeValue: Number(r.trade_value) });
  }
  return { days: [...daySet].sort(), byCode };
}

/** 거래 → 비용 차감 수익률. 국내는 수수료·거래세(약 100만원어치), 미국은 수수료 편도(US_COMMISSION) */
export function withReturn(us, t) {
  if (us) return { ...t, netReturn: (t.sellPrice * (1 - US_COMMISSION)) / (t.buyPrice * (1 + US_COMMISSION)) - 1 };
  const qty = Math.max(1, Math.floor(1_000_000 / t.buyPrice));
  return { ...t, netReturn: settle({ buyPrice: t.buyPrice, sellPrice: t.sellPrice, qty, market: t.market }).netReturn };
}

/** 씨앗을 고정한 난수(0 이상 1 미만). 다시 돌려도 같은 결과가 나오게 */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const avgHold = (ts) => (ts.length ? ts.reduce((a, t) => a + t.holdDays, 0) / ts.length : NaN);

/** 시장 폭: 날짜별로 n일선 위에 있는 종목 비율 */
export function breadthByDay(byCode, n = 60) {
  const up = new Map(), all = new Map();
  for (const bars of byCode.values()) {
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      if (i < n - 1) continue;
      const d = bars[i].tradeDay;
      all.set(d, (all.get(d) ?? 0) + 1);
      if (bars[i].close > sum / n) up.set(d, (up.get(d) ?? 0) + 1);
    }
  }
  return new Map([...all].map(([d, c]) => [d, (up.get(d) ?? 0) / c]));
}

/** 지수 일봉(us_index_daily). 없으면 빈 배열 */
export async function loadIndex(code) {
  const rows = await db()`select to_char(trade_day,'YYYY-MM-DD') as d, close from us_index_daily where index_code = ${code} order by trade_day`;
  return rows.map((r) => ({ d: r.d, close: Number(r.close) }));
}

/** 종가가 n일선 위인 날 */
export function aboveMa(series, n) {
  const ok = new Set();
  let sum = 0;
  series.forEach((r, i) => {
    sum += r.close;
    if (i >= n) sum -= series[i - n].close;
    if (i >= n - 1 && r.close > sum / n) ok.add(r.d);
  });
  return ok;
}

/**
 * 시장 필터. 미국은 SPX 가 n일선 위, 국내(또는 SPX 가 없으면)는 n일선 위 종목 비율 50% 이상.
 * label 은 출력용입니다.
 */
export async function marketFilter(us, byCode, n) {
  if (us) {
    const spx = await loadIndex("SPX");
    if (spx.length >= n) {
      const ok = aboveMa(spx, n);
      return { ok: (d) => ok.has(d), label: `S&P500 지수가 ${n}일선 위` };
    }
  }
  const b = breadthByDay(byCode, n);
  return { ok: (d) => (b.get(d) ?? 0) >= 0.5, label: `${n}일선 위 종목 비율 50% 이상` };
}

/**
 * 시장을 그냥 들고 있었을 때의 날짜별 수익률. 미국은 SPX, 국내는 거래대금 10억↑ 종목 동일가중 평균(근사).
 */
export async function marketDailyReturns(us, byCode) {
  if (us) {
    const spx = await loadIndex("SPX");
    if (spx.length > 1) return { label: "S&P500 지수", ret: new Map(spx.slice(1).map((r, i) => [r.d, r.close / spx[i].close - 1])) };
  }
  const sum = new Map(), cnt = new Map();
  for (const bars of byCode.values()) {
    for (let i = 1; i < bars.length; i++) {
      // 거래대금은 **전날** 값으로 거릅니다. 그날 값으로 거르면 거래가 터진 날(대개 크게 오른 날)만 골라
      // 평균이 하루 35bp·연 +200% 처럼 부풀었습니다(2026-11-06 첫 실행).
      if (bars[i - 1].close <= 0 || bars[i - 1].tradeValue < 1e9) continue;
      const d = bars[i].tradeDay;
      sum.set(d, (sum.get(d) ?? 0) + bars[i].close / bars[i - 1].close - 1);
      cnt.set(d, (cnt.get(d) ?? 0) + 1);
    }
  }
  return { label: "전 종목 동일가중(근사)", ret: new Map([...sum].map(([d, s]) => [d, s / cnt.get(d)])) };
}

/** 시장 보유 기준선 출력 — 하루 평균(bp)과 연도별 수익률 */
export function printMarket(market) {
  const days = [...market.ret.keys()].sort();
  const bp = (ds) => (ds.length ? (ds.reduce((a, d) => a + market.ret.get(d), 0) / ds.length) * 1e4 : NaN);
  const early = days.filter((d) => d < SPLIT), late = days.filter((d) => d >= SPLIT);
  console.log(`  ${market.label} 하루 평균 — 전체 ${bp(days).toFixed(1)}bp · ~2022 ${bp(early).toFixed(1)}bp · 2023~ ${bp(late).toFixed(1)}bp`);
  const years = [...new Set(days.map((d) => d.slice(0, 4)))];
  const yr = years.map((y) => {
    const r = days.filter((d) => d.startsWith(y)).reduce((a, d) => a * (1 + market.ret.get(d)), 1) - 1;
    return `${y} ${pct(r)}`;
  });
  console.log(`  연도별 — ${yr.join(" · ")}`);
}

/** 한 줄 요약: 거래·승률·평균·평균−2SE·보유일·일당(bp)·앞/뒤 구간 평균 */
export function line(label, ts) {
  const all = stats(ts), early = stats(ts.filter((t) => t.buyDay < SPLIT)), late = stats(ts.filter((t) => t.buyDay >= SPLIT));
  const h = avgHold(ts);
  return "  " + label.padEnd(26) + String(all.n).padStart(7) + pct(all.win).padStart(9) + pct(all.avg).padStart(9) +
    pct(all.avg - 2 * all.se).padStart(10) + h.toFixed(1).padStart(7) + ((all.avg / h) * 1e4).toFixed(1).padStart(8) +
    pct(early.avg).padStart(12) + pct(late.avg).padStart(12);
}
export const LINE_HEAD = "  " + "".padEnd(26) + "거래".padStart(7) + "승률".padStart(9) + "평균".padStart(9) + "평균−2SE".padStart(10) +
  "보유일".padStart(7) + "일당bp".padStart(8) + "~2022 평균".padStart(12) + "2023~ 평균".padStart(12);

/** 날짜별 동시 보유 종목 수의 평균·최대 */
export function concurrency(trades, days) {
  const idx = new Map(days.map((d, i) => [d, i]));
  const diff = Array.from({ length: days.length + 1 }, () => 0);
  for (const t of trades) {
    const a = idx.get(t.buyDay), b = idx.get(t.sellDay);
    if (a === undefined || b === undefined) continue;
    diff[a]++;
    diff[b + 1]--;
  }
  let cur = 0, max = 0, sum = 0;
  for (let i = 0; i < days.length; i++) { cur += diff[i]; max = Math.max(max, cur); sum += cur; }
  return { avg: sum / days.length, max };
}

/**
 * 신호 거래와 무작위 진입 기준선을 같이 만듭니다. 기준선은 종목마다 신호 거래 수만큼, 씨앗 3개로 3번 뽑아 합칩니다.
 * simulate(bars) → 거래, randomize(bars, count, rand) → 거래. 데이터 끝까지 들고 있던 거래는 뺍니다.
 */
export function runWithBaseline(us, byCode, simulate, randomize) {
  const sig = [], counts = new Map();
  for (const [code, bars] of byCode) {
    const ts = simulate(bars);
    counts.set(code, ts.length);
    for (const t of ts) if (t.reason !== "end") sig.push(withReturn(us, t));
  }
  const rnd = [];
  for (const seed of [1, 2, 3]) {
    const rand = seeded(seed * 7919);
    for (const [code, bars] of byCode) {
      const n = counts.get(code);
      if (!n) continue;
      for (const t of randomize(bars, n, rand)) if (t.reason !== "end") rnd.push(withReturn(us, t));
    }
  }
  return { sig, rnd };
}
