// News: a persistent article pool scored by buzz (how many outlets cover the same story,
// how high Google ranks it, how often it keeps appearing). Lists are re-judged each run
// instead of being replaced wholesale; "latest" is refreshed every 6 hours.
import { getText, sleep, log, decodeEnt, NOW, kstISO } from "./lib.mjs";

const Q = {
  kbo: { d2: ["KBO when:2d", "프로야구 when:2d", "프로야구 FA when:2d", "프로야구 감독 when:2d"], d7: ["KBO 프로야구 when:7d", "프로야구 외국인 선수 when:7d", "프로야구 트레이드 when:7d"], h: ["프로야구 when:1d", "KBO when:1d"] },
  hs: { d2: ["고교야구 when:2d", "고교 야구 유망주 when:2d"], d7: ["고교야구 when:7d", "고교야구 드래프트 when:7d", "청소년 야구 대표 when:7d"], h: ["고교야구 when:1d"] },
  npb: { d2: ["일본프로야구 when:2d", "NPB when:2d", "요미우리 OR 한신 OR 소프트뱅크 야구 when:2d"], d7: ["일본프로야구 when:7d", "NPB 이적 when:7d"], h: ["일본프로야구 when:1d"] },
  mlb: { d2: ["MLB when:2d", "메이저리그 when:2d", "빅리그 한국인 when:2d"], d7: ["메이저리그 when:7d", "MLB FA 트레이드 when:7d", "MLB 노사 when:7d"], h: ["MLB when:1d", "메이저리그 when:1d"] },
};
const HOUR = 3600e3;

async function rss(q) {
  const { text } = await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ko&gl=KR&ceid=KR:ko`);
  return text.split("<item>").slice(1).map((it, i) => {
    const g = n => decodeEnt(it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    let source = g("source");
    if (/^https?:\/\//.test(source)) try { source = new URL(source).hostname.replace(/^www\./, ""); } catch {}
    let title = g("title");
    const rawSrc = g("source");
    if (rawSrc && title.endsWith(" - " + rawSrc)) title = title.slice(0, -(rawSrc.length + 3));
    else if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
    return { title, source, pub: Date.parse(g("pubDate")) || NOW, url: g("link"), pos: i };
  });
}

const grams = t => { const s = t.replace(/[^가-힣A-Za-z0-9]/g, ""); const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
const sim = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n / Math.max(1, Math.min(a.size, b.size)); };
const toks = t => t.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").split(/[^가-힣A-Za-z0-9]+/).filter(w => w.length >= 2);
const tokSim = (a, b) => { let n = 0; for (const x of a) if (b.some(y => x.startsWith(y) || y.startsWith(x))) n++; return n / Math.max(1, Math.min(a.length, b.length)); };
const OFFTOPIC = /드라마|첫방|예능|시청률|배우|아이돌|웹툰|영화|뮤지컬|콘서트|방송 출연|OST|골프|축구|농구|배구|e스포츠/;
const bad = n => OFFTOPIC.test(n.title) || !/[가-힣]/.test(n.title) || /[؀-ۿ]/.test(n.source) || /パ・リーグ|프리미엄콘텐츠/.test(n.source) || n.title.length < 8;

function stories(articles) {
  const list = articles.slice().sort((a, b) => b.rank - a.rank);
  const out = [];
  for (const a of list) {
    const g = grams(a.title), tk = toks(a.title);
    const s = out.find(s => sim(s.g, g) >= 0.55 || (tk.length >= 3 && tokSim(s.tk, tk) >= 0.5));
    if (s) { s.items.push(a); s.sources.add(a.source); s.latest = Math.max(s.latest, a.pub); s.first = Math.min(s.first, a.pub); s.rank += a.rank; s.hits += a.hits; }
    else out.push({ g, tk, rep: a, items: [a], sources: new Set([a.source]), latest: a.pub, first: a.pub, rank: a.rank, hits: a.hits });
  }
  for (const s of out) s.buzz = s.sources.size * 3 + Math.log2(1 + s.hits) * 2 + s.rank;
  return out;
}

function toItem(s, i, now) {
  const n = s.sources.size;
  return { rank: i + 1, title: s.rep.title, summary: n > 1 ? `${n}개 매체가 다룬 이슈` : "", source: String(s.rep.source || "출처 미상").replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""),
    date: new Date(s.rep.pub + 9 * HOUR).toISOString().slice(0, 10), url: s.rep.url, buzz: Math.round(s.buzz * 10) / 10, outlets: n };
}

export async function updateNews({ pool, prev }) {
  pool.articles ||= {};
  const out = { collected: kstISO.replace("T", " ") + " (KST, 구글 뉴스 자동 수집 · 화제성 순)" };
  for (const lg of ["kbo", "hs", "mlb", "npb"]) {
    const A = pool.articles[lg] ||= {};
    for (const [bucket, qs] of Object.entries(Q[lg])) {
      for (const q of qs) {
        let list = [];
        try { list = await rss(q); } catch (e) { log("news", q, e.message); }
        for (const n of list) {
          if (bad(n)) continue;
          const key = n.url || n.title;
          const a = A[key] ||= { title: n.title, source: n.source, url: n.url, pub: n.pub, seen: NOW, hits: 0, rank: 0 };
          a.hits++;
          a.last = NOW;
          // Google relevance: earlier positions are worth more; recent runs count more
          a.rank = Math.max(a.rank * 0.85, (bucket === "d7" ? 1 : 1.5) * Math.max(0, 1 - n.pos / 40));
        }
        await sleep(300);
      }
    }
    for (const a of Object.values(A)) if (a.last !== NOW) a.rank *= 0.85; // not seen this run → buzz fades
    // forget articles older than 8 days
    for (const [k, a] of Object.entries(A)) if (NOW - a.pub > 8 * 24 * HOUR) delete A[k];
    const arts = Object.values(A).filter(a => !OFFTOPIC.test(a.title));
    const all = stories(arts);
    const fresh = (s, h) => NOW - s.latest <= h * HOUR;
    // 오늘: 최근 48시간 이슈를 화제성으로 — 시간이 지나도 화제성이 높으면 유지, 밀리면 빠짐
    const today = all.filter(s => fresh(s, 48)).sort((a, b) => b.buzz - a.buzz).slice(0, 30);
    const week = all.filter(s => fresh(s, 24 * 7)).sort((a, b) => b.buzz - a.buzz).slice(0, 40);
    out[lg + "_today"] = today.map((s, i) => toItem(s, i));
    out[lg + "_week"] = week.map((s, i) => toItem(s, i));
    // 최신: 6시간마다 — 최근 12시간 기사를 최신성 + 화제성으로
    const lastLatest = pool.latestAt?.[lg] || 0;
    if (NOW - lastLatest >= 6 * HOUR - 10 * 60e3 || !prev?.[lg + "_latest"]?.length) {
      const latest = all.filter(s => fresh(s, 12))
        .map(s => ({ s, score: s.buzz * Math.exp(-(NOW - s.latest) / (8 * HOUR)) }))
        .sort((a, b) => b.score - a.score).slice(0, 20)
        .sort((a, b) => b.s.latest - a.s.latest)
        .map(({ s }, i) => ({ ...toItem(s, i), time: new Date(s.latest + 9 * HOUR).toISOString().slice(0, 16).replace("T", " ") }));
      out[lg + "_latest"] = latest.length ? latest : prev?.[lg + "_latest"] || [];
      (pool.latestAt ||= {})[lg] = NOW;
      out[lg + "_latestAt"] = kstISO;
    } else {
      out[lg + "_latest"] = (prev[lg + "_latest"] || []).filter(x => !OFFTOPIC.test(x.title));
      out[lg + "_latestAt"] = prev[lg + "_latestAt"];
    }
    if (out[lg + "_today"].length < 5 && prev?.[lg + "_today"]) out[lg + "_today"] = prev[lg + "_today"];
    log("news", lg, "pool", arts.length, "stories", all.length);
  }
  return out;
}
