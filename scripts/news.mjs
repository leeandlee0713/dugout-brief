// News: a persistent article pool scored by buzz (how many outlets cover the same story,
// how high Google ranks it, how often it keeps appearing). Lists are re-judged each run
// instead of being replaced wholesale; "latest" is refreshed every 6 hours.
import fs from "node:fs";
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
const OFFTOPIC = /드라마|첫방|첫 방송|예능|시청률|배우|아이돌|웹툰|영화|뮤지컬|콘서트|방송 출연|출연 확정|인물관계도|몇부작|몇 부작|OTT|로맨스|기프트|불꽃야구|불꽃 ?파이터즈|: 연예|포토엔|최강야구|OST|퀴즈|정답|시구|골프|축구|농구|배구|e스포츠/;

// League relevance: a headline must name its league (league name, clubs, competitions) to be listed there.
// A story can belong to more than one league only when its title names both (e.g. a KBO player signing with an NPB club).
const KW = {
  kbo: /KBO|프로야구|퓨처스|LG ?트윈스|두산 ?베어스|SSG|랜더스|키움|히어로즈|한화 ?이글스|삼성 ?라이온즈|KIA|기아 ?타이거즈|롯데 ?자이언츠|NC ?다이노스|kt ?위즈|KT ?위즈|(?<![가-힣A-Za-z])(?<!(?:지바|치바) )(?:LG|두산|한화|삼성|롯데|NC|kt|KT|키움|기아)(?![A-Za-z])(?!전자|그룹|오션|에어로|생명|카드|월드|백화점|마트|쇼핑|디스플레이|바이오|화재|증권|자동차|차 |홀딩스|케미칼|건설|물산|중공업)|황금장갑|골든글러브|아시아쿼터/,
  hs: /고교|고등학교|고3|고2|고1|청소년 ?대표|U-?18|U-?17|U-?16|주말리그|황금사자기|청룡기|봉황대기|대통령배|협회장기|이마트배|신세계 ?이마트배|대한야구소프트볼|KBSA|아마추어|[가-힣]{1,4}고(?:교)? ?(?:투수|타자|포수|내야수|외야수|에이스|야구부|감독|선수|졸업|3학년|2학년|1학년)|드래프트 지명/,
  mlb: /MLB|메이저리그|빅리그|ML(?![A-Za-z])|메이저리거|메이저 ?도전|빅리거|(?<![A-Za-z])(?:WS|SD|LAD|NYY)(?![A-Za-z])|美 ?도전|미국 ?(?:도전|진출)|시애틀|콜로라도|미네소타|탬파베이|토론토|볼티모어|피츠버그|애리조나|Dodgers|Yankees|Mets|Cubs|Red Sox|Giants|Padres|Mariners|Astros|Braves|Phillies|Blue Jays|월드시리즈|내셔널리그|아메리칸리그|직장 ?폐쇄|CBA|사치세|포스팅|(?<![가-힣])(?:다저스|양키스|메츠|레드삭스|컵스|화이트삭스|애슬레틱스)|(?<!(?:롯데|요미우리) ?)자이언츠|파드리스|샌디에이고|샌프란시스코|에인절스|매리너스|애스트로스|레인저스|블루제이스|오리올스|(?<![가-힣])레이스|가디언스|(?<!한신 ?)타이거스|로열스|트윈스(?<!LG ?트윈스)|브루어스|카디널스|(?<![가-힣])레즈|파이리츠|브레이브스|필리스|말린스|내셔널스|다이아몬드백스|로키스|오타니|김혜성|이정후|김하성|송성문|고우석|배지환|샐러리 ?캡|선수 ?노조|노사 ?협상|사이 ?영|BBWAA|마이너리그|트리플A|명예의 ?전당|스킨스|스쿠벌|소토|애런 ?저지|게레로|트라웃|美 ?(?:매체|언론|현지)/,
  npb: /NPB|일본프로야구|일본 ?프로야구|日|일본 ?(?:구단|무대|진출|이적|리그)|요미우리|한신|소프트뱅크|지바 ?롯데|치바 ?롯데|오릭스|세이부|라쿠텐|닛폰햄|니혼햄|주니치|야쿠르트|히로시마|요코하마|DeNA|퍼시픽리그|센트럴리그|재팬시리즈|일본시리즈|고시엔|사무라이 ?재팬/,
};
// Names from the collected data: KBO/NPB players (3+ letters) and high-school team names.
const DATA = new URL("../data/", import.meta.url);
const readLines = f => { try { return fs.readFileSync(new URL(f, DATA), "utf8").split("\n"); } catch { return []; } };
const NAMES = {};
for (const lg of ["kbo", "npb"]) NAMES[lg] = new Set([...readLines(lg + "_hit.txt"), ...readLines(lg + "_pit.txt")].map(r => r.split("|")[1]?.trim()).filter(n => n && n.length >= 3 && /^[가-힣 ]+$/.test(n)));
let HS_SCHOOLS = [];
try { HS_SCHOOLS = (JSON.parse(fs.readFileSync(new URL("meta.json", DATA), "utf8")).hsTeams || []).map(t => t.ko).filter(n => n && n.length >= 3); } catch {}
const hasName = (set, t) => { for (const n of set) if (t.includes(n)) return true; return false; };
const school = t => HS_SCHOOLS.some(n => new RegExp("(?<![가-힣])" + n + "(?![가-힣])|(?<![가-힣])" + n + "(?:와|과|의|에|는|가|을|를|이|도|서)").test(t));
const tag = t => ({
  kbo: KW.kbo.test(t) || hasName(NAMES.kbo, t),
  hs: KW.hs.test(t) || school(t),
  mlb: KW.mlb.test(t),
  npb: KW.npb.test(t) || hasName(NAMES.npb, t),
});
const LEGENDS = /한일 ?레전드|드림 ?플레이어즈|레전드 ?맞대결|레전드 ?매치/;
export function relevant(lg, title) {
  const t = tag(title);
  if (lg === "hs") return t.hs;
  if (lg === "npb") return t.npb && !(LEGENDS.test(title) && !/NPB|일본프로야구/.test(title));
  // KBO 검색어는 KBO 기사가 대부분이고 선수 이름만 쓴 제목이 많음 → 명시 키워드·선수 이름이 있거나, 다른 리그 키워드가 전혀 없을 때 유지
  if (lg === "kbo") return t.kbo || !(t.mlb || t.npb || t.hs);
  if (lg === "mlb") return t.mlb;
  return true;
}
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

export async function updateNews({ pool, prev, offline = false }) {
  pool.articles ||= {};
  const out = { collected: kstISO.replace("T", " ") + " (KST, 구글 뉴스 자동 수집 · 화제성 순)" };
  for (const lg of ["kbo", "hs", "mlb", "npb"]) {
    const A = pool.articles[lg] ||= {};
    for (const [bucket, qs] of offline ? [] : Object.entries(Q[lg])) {
      for (const q of qs) {
        let list = [];
        try { list = await rss(q); } catch (e) { log("news", q, e.message); }
        for (const n of list) {
          if (bad(n) || !relevant(lg, n.title)) continue;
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
    if (!offline) for (const a of Object.values(A)) if (a.last !== NOW) a.rank *= 0.85; // not seen this run → buzz fades
    // forget articles older than 8 days
    for (const [k, a] of Object.entries(A)) if (NOW - a.pub > 8 * 24 * HOUR) delete A[k];
    const arts = Object.values(A).filter(a => !OFFTOPIC.test(a.title) && relevant(lg, a.title));
    const all = stories(arts);
    const fresh = (s, h) => NOW - s.latest <= h * HOUR;
    // 오늘: 최근 48시간 이슈를 화제성으로 — 시간이 지나도 화제성이 높으면 유지, 밀리면 빠짐
    const today = all.filter(s => fresh(s, 48)).sort((a, b) => b.buzz - a.buzz).slice(0, 30);
    const week = all.filter(s => fresh(s, 24 * 7)).sort((a, b) => b.buzz - a.buzz).slice(0, 40);
    out[lg + "_today"] = today.map((s, i) => toItem(s, i));
    out[lg + "_week"] = week.map((s, i) => toItem(s, i));
    // 한 달: 매 실행의 주간 상위 이슈를 최대 화제성으로 보관(31일), 화제성 순 30개
    const M = (pool.month ||= {})[lg] ||= {};
    for (const it of out[lg + "_week"]) {
      const key = it.url || it.title;
      const m = M[key];
      if (!m || it.buzz >= m.buzz) M[key] = { ...it, pub: Date.parse(it.date + "T00:00:00+09:00") || NOW };
    }
    for (const [k, m] of Object.entries(M)) if (NOW - m.pub > 31 * 24 * HOUR || OFFTOPIC.test(m.title) || !relevant(lg, m.title)) delete M[k];
    const monthStories = [];
    for (const m of Object.values(M).sort((a, b) => b.buzz - a.buzz)) {
      const g = grams(m.title);
      if (monthStories.some(x => sim(grams(x.title), g) >= 0.55)) continue;
      monthStories.push(m);
      if (monthStories.length >= 30) break;
    }
    out[lg + "_month"] = monthStories.map(({ pub, ...m }, i) => ({ ...m, rank: i + 1 }));
    // 최신: 6시간마다 — 최근 12시간 기사를 최신성 + 화제성으로
    const lastLatest = pool.latestAt?.[lg] || 0;
    if (offline || NOW - lastLatest >= 6 * HOUR - 10 * 60e3 || !prev?.[lg + "_latest"]?.length) {
      // 최근 12시간 기사가 없으면(비시즌 고교 등) 가장 최근 이슈 10개로 대신
      const pickFrom = all.some(s => fresh(s, 12)) ? all.filter(s => fresh(s, 12)) : all.slice().sort((a, b) => b.latest - a.latest).slice(0, 10);
      const latest = pickFrom
        .map(s => ({ s, score: s.buzz * Math.exp(-(NOW - s.latest) / (8 * HOUR)) }))
        .sort((a, b) => b.score - a.score).slice(0, 20)
        .sort((a, b) => b.s.latest - a.s.latest)
        .map(({ s }, i) => ({ ...toItem(s, i), time: new Date(s.latest + 9 * HOUR).toISOString().slice(0, 16).replace("T", " ") }));
      out[lg + "_latest"] = latest.length ? latest : (prev?.[lg + "_latest"] || []).filter(x => !OFFTOPIC.test(x.title) && relevant(lg, x.title));
      (pool.latestAt ||= {})[lg] = NOW;
      out[lg + "_latestAt"] = kstISO;
    } else {
      out[lg + "_latest"] = (prev[lg + "_latest"] || []).filter(x => !OFFTOPIC.test(x.title) && relevant(lg, x.title));
      out[lg + "_latestAt"] = prev[lg + "_latestAt"];
    }
    if (out[lg + "_today"].length < 5 && prev?.[lg + "_today"]) out[lg + "_today"] = prev[lg + "_today"].filter(x => !OFFTOPIC.test(x.title) && relevant(lg, x.title));
    log("news", lg, "pool", arts.length, "stories", all.length);
  }
  return out;
}
