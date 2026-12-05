// DUGOUT BRIEF data updater — runs hourly in GitHub Actions (Node 20+).
// Writes data/*.txt|json in the exact formats index.html reads.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const D = p => path.join(ROOT, "data", p);
const CACHE_PATH = path.join(ROOT, "scripts", "cache.json");
const cache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf8"));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const now = new Date();
const kst = new Date(now.getTime() + 9 * 3600e3);
const Y = kst.getUTCFullYear(), M = kst.getUTCMonth() + 1, DD = kst.getUTCDate();
// Season in progress or most recently finished (new season counted from 20 Mar)
const SEASON = M < 3 || (M === 3 && DD < 20) ? Y - 1 : Y;
const pad = n => String(n).padStart(2, "0");
const kstISO = `${Y}-${pad(M)}-${pad(DD)}T${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}+09:00`;

async function getText(url, opt = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opt, headers: { "User-Agent": UA, ...(opt.headers || {}) } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return { text: await r.text(), res: r };
    } catch (e) {
      if (i === tries - 1) throw new Error(url + " → " + e.message);
      await sleep(1500 * (i + 1));
    }
  }
}
const getJSON = async url => JSON.parse((await getText(url)).text);

// ───────────────────────────── KBO ─────────────────────────────
const KB = "https://www.koreabaseball.com";
const P = "ctl00$ctl00$ctl00$cphContents$cphContents$cphContents$";
const KBO_SEL = ["SS", "KT", "HT", "LG", "OB", "SK", "LT", "NC", "HH", "WO"];
const SEL2CODE = { SS: "SS", KT: "KT", HT: "KIA", LG: "LG", OB: "OB", SK: "SSG", LT: "LT", NC: "NC", HH: "HH", WO: "WO" };
const NAME2CODE = { 삼성: "SS", KT: "KT", KIA: "KIA", LG: "LG", 두산: "OB", SSG: "SSG", 롯데: "LT", NC: "NC", 한화: "HH", 키움: "WO" };

const decodeEnt = s => String(s ?? "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const attr = (tag, n) => { const m = tag.match(new RegExp("\\b" + n + "\\s*=\\s*\"([^\"]*)\"", "i")); return m ? decodeEnt(m[1]) : null; };
const strip = s => decodeEnt(String(s).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

export function formState(html) {
  const f = {};
  const form = html.match(/<form[\s\S]*?<\/form>/i)?.[0] || html;
  for (const m of form.matchAll(/<input\b[^>]*>/gi)) {
    const t = m[0], name = attr(t, "name");
    if (!name) continue;
    const type = (attr(t, "type") || "text").toLowerCase();
    if (["submit", "button", "image", "checkbox", "radio", "file"].includes(type)) continue;
    f[name] = attr(t, "value") || "";
  }
  for (const m of form.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const name = attr(m[1], "name");
    if (!name) continue;
    const opts = [...m[2].matchAll(/<option\b([^>]*)>/gi)].map(o => o[1]);
    const sel = opts.find(o => /\bselected\b/i.test(o)) || opts[0];
    f[name] = sel ? attr(sel, "value") ?? "" : "";
  }
  return f;
}

export function parseTable(html) {
  const t = html.match(/<table[^>]*class="[^"]*tData[^"]*"[\s\S]*?<\/table>/i)?.[0];
  if (!t) return { head: [], rows: [] };
  const head = [...(t.match(/<thead[\s\S]*?<\/thead>/i)?.[0] || "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(x => strip(x[1]));
  const body = t.match(/<tbody[\s\S]*?<\/tbody>/i)?.[0] || "";
  const rows = [];
  for (const tr of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x => x[1]);
    if (cells.length < 3) continue;
    const o = {};
    head.forEach((h, i) => { o[h] = strip(cells[i] ?? ""); });
    const pid = tr[1].match(/playerId=(\d+)/i);
    if (pid) o.pid = pid[1];
    rows.push(o);
  }
  return { head, rows };
}

// Minimal cookie-keeping session for ASP.NET postbacks
export function makeSession(fetchText) {
  let cookie = "";
  return async function req(url, body) {
    const opt = { headers: {} };
    if (cookie) opt.headers.Cookie = cookie;
    if (body) {
      opt.method = "POST";
      opt.headers["Content-Type"] = "application/x-www-form-urlencoded";
      opt.headers.Referer = url;
      opt.body = new URLSearchParams(body).toString();
    }
    const { text, res } = await fetchText(url, opt);
    const sc = res?.headers?.getSetCookie?.() || [];
    for (const c of sc) {
      const kv = c.split(";")[0], k = kv.split("=")[0];
      cookie = cookie.split("; ").filter(x => x && !x.startsWith(k + "=")).concat(kv).join("; ");
    }
    return text;
  };
}

export async function scrapeKboPage(pathname, teamSel, season, fetchText = getText) {
  const req = makeSession(fetchText);
  const url = KB + pathname;
  let html = await req(url);
  let f = formState(html);
  f[P + "ddlSeason$ddlSeason"] = String(season);
  if (f[P + "ddlSeries$ddlSeries"] !== undefined) f[P + "ddlSeries$ddlSeries"] = "0";
  f[P + "ddlTeam$ddlTeam"] = teamSel;
  f.__EVENTTARGET = P + "ddlTeam$ddlTeam";
  f.__EVENTARGUMENT = "";
  html = await req(url, f);
  const all = parseTable(html);
  for (let n = 2; n <= 8; n++) {
    if (!html.includes("ucPager$btnNo" + n)) break;
    f = formState(html);
    f.__EVENTTARGET = P + "ucPager$btnNo" + n;
    f.__EVENTARGUMENT = "";
    html = await req(url, f);
    all.rows.push(...parseTable(html).rows);
  }
  // Keep only this team's rows (guards against a postback that didn't apply)
  const want = SEL2CODE[teamSel];
  all.rows = all.rows.filter(r => r.pid && NAME2CODE[r["팀명"]] === want);
  return all;
}

const num = v => { const x = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(x) ? x : 0; };
function ipToDec(s) { // "162 1/3" | "162" | "1/3"
  const t = String(s).trim();
  let m = t.match(/^(\d+)\s+(\d)\/3$/); if (m) return +m[1] + +m[2] / 3;
  m = t.match(/^(\d)\/3$/); if (m) return +m[1] / 3;
  return num(t);
}
const POSMAP = { 포수: "C", "1루수": "1B", "2루수": "2B", "3루수": "3B", 유격수: "SS", 좌익수: "LF", 중견수: "CF", 우익수: "RF", 투수: "P" };

async function kboPlayerMeta(pid, isPitcher) {
  try {
    const { text } = await getText(`${KB}/Record/Player/${isPitcher ? "PitcherDetail" : "HitterDetail"}/Basic.aspx?playerId=${pid}`);
    const by = text.match(/생년월일[\s\S]{0,120}?(\d{4})년/)?.[1];
    return { by: by ? +by : null };
  } catch { return {}; }
}

async function updateKBO() {
  const H = {}, Pt = {}, pos = {};
  const pages = {
    hb1: "/Record/Player/HitterBasic/Basic1.aspx", hb2: "/Record/Player/HitterBasic/Basic2.aspx",
    hd1: "/Record/Player/HitterBasic/Detail1.aspx", run: "/Record/Player/Runner/Basic.aspx",
    def: "/Record/Player/Defense/Basic.aspx",
    pb1: "/Record/Player/PitcherBasic/Basic1.aspx", pb2: "/Record/Player/PitcherBasic/Basic2.aspx",
    pd1: "/Record/Player/PitcherBasic/Detail1.aspx", pd2: "/Record/Player/PitcherBasic/Detail2.aspx",
  };
  for (const team of KBO_SEL) {
    for (const [key, p] of Object.entries(pages)) {
      const { rows } = await scrapeKboPage(p, team, SEASON);
      for (const r of rows) {
        const code = NAME2CODE[r["팀명"]];
        if (key === "def") {
          const g = num(r.G), cur = pos[r.pid];
          const ps = POSMAP[r.POS] || null;
          if (ps && ps !== "P" && (!cur || g > cur.g)) pos[r.pid] = { p: ps, g };
          continue;
        }
        const tgt = key.startsWith("p") ? Pt : H;
        const o = (tgt[r.pid] ||= { pid: r.pid, name: r["선수명"], team: code });
        o[key] = r;
      }
      await sleep(250);
    }
    log("KBO", team, "hitters", Object.keys(H).length, "pitchers", Object.keys(Pt).length);
  }
  if (Object.keys(H).length < 100 || Object.keys(Pt).length < 100) throw new Error("KBO scrape looks incomplete");

  const hitLines = [], hitDet = ["pid|GO|AO|GW RBI|P/PA|XR|MH|RISP|PH-BA|IBB|SBA|CS"];
  for (const o of Object.values(H)) {
    const a = o.hb1 || {}, b = o.hb2 || {}, d = o.hd1 || {}, rn = o.run || {};
    const PA = num(a.PA);
    if (PA < 15) continue;
    const c = (cache.kbo[o.pid] ||= { name: o.name });
    if (!c.by) Object.assign(c, await kboPlayerMeta(o.pid, false));
    if (pos[o.pid]) c.pos = pos[o.pid].p; else if (!c.pos || c.pos === "P") c.pos = "DH";
    c.name = o.name;
    const age = c.by ? SEASON - c.by : "";
    hitLines.push([o.pid, o.name, o.team, c.pos, age, num(a.G), PA, num(a.AB), num(a.R), num(a.H), num(a["2B"]), num(a["3B"]), num(a.HR), num(a.RBI),
      num(rn.SB), num(b.BB), num(b.HBP), num(b.SO), num(a.SF), num(b.GDP)].join("|"));
    hitDet.push([o.pid, num(d.GO), num(d.AO), num(d["GW RBI"]), d["P/PA"] || 0, d.XR || 0, num(b.MH), b.RISP || "0.000", b["PH-BA"] || "0.000", num(b.IBB), num(rn.SBA), num(rn.CS)].join("|"));
  }
  const pitLines = [], pitDet = ["pid|CG|SHO|BSV|TBF|NP|WP|BK|GO|AO|GF|SVO|BABIP|AVG|OBP|SLG|IBB|Wgs|Wgr"];
  for (const o of Object.values(Pt)) {
    const a = o.pb1 || {}, b = o.pb2 || {}, d1 = o.pd1 || {}, d2 = o.pd2 || {};
    const IP = ipToDec(a.IP);
    if (IP < 8) continue;
    const c = (cache.kbo[o.pid] ||= { name: o.name, pos: "P" });
    if (!c.by) Object.assign(c, await kboPlayerMeta(o.pid, true));
    if (!c.pos) c.pos = "P";
    const age = c.by ? SEASON - c.by : "";
    pitLines.push([o.pid, o.name, o.team, age, num(a.G), num(d1.GS), num(a.W), num(a.L), num(a.SV), num(a.HLD), IP.toFixed(3).replace(/\.000$/, ""),
      num(a.H), num(a.HR), num(a.BB), num(a.HBP), num(a.SO), num(a.ER), num(b.QS)].join("|"));
    pitDet.push([o.pid, num(b.CG), num(b.SHO), num(b.BSV), num(b.TBF), num(b.NP), num(b.WP), num(b.BK), num(d1.GO), num(d1.AO), num(d1.GF), num(d1.SVO),
      d2.BABIP || "0.000", b.AVG || "0.000", d2.OBP || "0.000", d2.SLG || "0.000", num(b.IBB), num(d1.Wgs), num(d1.Wgr)].join("|"));
  }
  // Team standings
  const { text } = await getText(KB + "/Record/TeamRank/TeamRankDaily.aspx");
  const st = parseTable(text).rows;
  const prev = JSON.parse(fs.readFileSync(D("meta.json"), "utf8")).kboTeams || [];
  const kboTeams = prev.map(t => {
    const r = st.find(x => NAME2CODE[x["팀명"]] === t.ab);
    return r ? { ...t, rank: num(r["순위"]), g: num(r["경기"]), w: num(r["승"]), l: num(r["패"]), d: num(r["무"]) } : t;
  });
  return { hitLines, pitLines, hitDet, pitDet, kboTeams };
}

// ───────────────────────────── MLB ─────────────────────────────
const SA = "https://statsapi.mlb.com/api/v1";
const f3 = x => { const s = Number(x).toFixed(3); return s.startsWith("0.") ? s.slice(1) : s; };

function combine(splits) {
  // one entry per player; traded players: use the team-less total if present, team = last team
  const by = new Map();
  for (const s of splits) {
    const id = s.player?.id;
    if (!id) continue;
    const e = by.get(id) || { player: s.player, position: s.position, parts: [] };
    e.parts.push(s);
    by.set(id, e);
  }
  return [...by.values()].map(e => {
    const total = e.parts.find(p => !p.team) || (e.parts.length === 1 ? e.parts[0] : null);
    const withTeam = e.parts.filter(p => p.team);
    const last = withTeam[withTeam.length - 1] || e.parts[0];
    return { id: e.player.id, name: e.player.fullName, position: e.position || last.position, teamId: last.team?.id, stat: (total || last).stat };
  });
}

async function updateMLB() {
  const teams = await getJSON(`${SA}/teams?sportId=1&season=${SEASON}`);
  const AB = {};
  for (const t of teams.teams) AB[t.id] = t.abbreviation;
  const q = (type, group, extra = "") => getJSON(`${SA}/stats?stats=${type}&group=${group}&season=${SEASON}&sportId=1&playerPool=ALL&limit=3000${extra}`);
  const [hs, hsab, ps, psab] = await Promise.all([q("season", "hitting"), q("sabermetrics", "hitting"), q("season", "pitching"), q("sabermetrics", "pitching")]);
  const saber = res => { const m = {}; for (const s of res.stats[0]?.splits || []) { if (!s.player) continue; if (!m[s.player.id] || !s.team) m[s.player.id] = s.stat; } return m; };
  const hSab = saber(hsab), pSab = saber(psab);
  const H = combine(hs.stats[0]?.splits || []), Pi = combine(ps.stats[0]?.splits || []);
  // ages
  const ids = [...new Set([...H, ...Pi].map(x => x.id))];
  const age = {};
  for (let i = 0; i < ids.length; i += 150) {
    const r = await getJSON(`${SA}/people?personIds=${ids.slice(i, i + 150).join(",")}`);
    for (const p of r.people) age[p.id] = p.currentAge;
  }
  const topPerTeam = (arr, key, n) => {
    const g = {};
    for (const x of arr) (g[x.teamId] ||= []).push(x);
    return Object.values(g).flatMap(list => list.sort((a, b) => key(b) - key(a)).slice(0, n));
  };
  const outs = ip => { const [a, b = "0"] = String(ip).split("."); return +a * 3 + +b; };
  const hitLines = topPerTeam(H.filter(x => AB[x.teamId] && x.stat.plateAppearances >= 20), x => x.stat.plateAppearances, 14)
    .map(x => { const s = x.stat, sb = hSab[x.id] || {};
      return [x.name, AB[x.teamId], x.position?.abbreviation || "DH", age[x.id] ?? "", s.plateAppearances, s.avg, s.ops, s.homeRuns, s.rbi, s.stolenBases,
        Math.round(sb.wRcPlus ?? 100), (sb.war ?? 0).toFixed(1)].join("|"); });
  const pitLines = topPerTeam(Pi.filter(x => AB[x.teamId] && outs(x.stat.inningsPitched) >= 30), x => outs(x.stat.inningsPitched), 11)
    .map(x => { const s = x.stat, sb = pSab[x.id] || {};
      return [x.name, AB[x.teamId], age[x.id] ?? "", s.gamesPlayed, s.gamesStarted, s.inningsPitched, s.wins, s.losses, s.saves, s.holds,
        s.era, s.whip, s.strikeOuts, (sb.fip ?? 0).toFixed(2), (sb.war ?? 0).toFixed(1)].join("|"); });

  // standings
  const prevMeta = JSON.parse(fs.readFileSync(D("meta.json"), "utf8"));
  const stj = await getJSON(`${SA}/standings?leagueId=103,104&season=${SEASON}`);
  const rec = {};
  for (const r of stj.records) for (const t of r.teamRecords) rec[AB[t.team.id]] = t;
  const mlbTeams = prevMeta.mlbTeams.map(t => rec[t.ab] ? { ...t, w: rec[t.ab].wins, l: rec[t.ab].losses, rd: rec[t.ab].runDifferential } : t);

  // hot windows: last 7 / 30 days (clamped to regular season)
  const sea = (await getJSON(`${SA}/seasons/${SEASON}?sportId=1`)).seasons?.[0] || {};
  const todayStr = `${Y}-${pad(M)}-${pad(DD)}`;
  const end = sea.regularSeasonEndDate && todayStr > sea.regularSeasonEndDate ? sea.regularSeasonEndDate : todayStr;
  const minus = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const windows = { label7: "", label30: "" };
  for (const [key, days, minPA, minOuts] of [["mlb7", 7, 18, 24], ["mlb30", 30, 70, 75]]) {
    const start = minus(end, days - 1);
    const range = `&startDate=${start}&endDate=${end}`;
    const [h, p] = await Promise.all([q("byDateRange", "hitting", range), q("byDateRange", "pitching", range)]);
    const hh = combine(h.stats[0]?.splits || []).filter(x => x.stat.plateAppearances >= minPA)
      .sort((a, b) => +b.stat.ops - +a.stat.ops).slice(0, 6)
      .map(x => [x.name, AB[x.teamId] || "", `OPS ${f3(x.stat.ops)} · ${x.stat.homeRuns}홈런 ${x.stat.rbi}타점 (타율 ${x.stat.avg})`]);
    const pp = combine(p.stats[0]?.splits || []).filter(x => outs(x.stat.inningsPitched) >= minOuts)
      .sort((a, b) => +a.stat.era - +b.stat.era || b.stat.strikeOuts - a.stat.strikeOuts).slice(0, 4)
      .map(x => [x.name, AB[x.teamId] || "", `ERA ${x.stat.era} · ${x.stat.inningsPitched}이닝 ${x.stat.strikeOuts}K`]);
    if (hh.length + pp.length) windows[key] = [...hh, ...pp];
    const over = end !== todayStr;
    windows["label" + days] = `MLB ${over ? "정규시즌 마지막" : "최근"} ${days}일 (${md(start)}~${md(end)})`;
  }
  for (const k of ["mlb7", "mlb30"]) if (!windows[k]) windows[k] = prevMeta.windows[k];
  return { hitLines, pitLines, mlbTeams, windows };
}

// ───────────────────────────── NEWS ─────────────────────────────
async function rss(q) {
  const { text } = await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ko&gl=KR&ceid=KR:ko`);
  return text.split("<item>").slice(1).map(it => {
    const g = n => decodeEnt(it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    const source = g("source");
    let title = g("title");
    if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
    return { title, source, date: new Date(g("pubDate")), url: g("link") };
  });
}
async function updateNews(prev) {
  const Q = {
    kbo_today: ["KBO when:2d", "프로야구 when:2d", "프로야구 FA when:2d"],
    kbo_week: ["KBO 프로야구 when:7d", "프로야구 외국인 선수 when:7d", "프로야구 감독 when:7d"],
    mlb_today: ["MLB when:2d", "메이저리그 when:2d", "빅리그 한국인 when:2d"],
    mlb_week: ["메이저리그 when:7d", "MLB FA 트레이드 when:7d", "MLB 직장폐쇄 OR 노사 when:7d"],
  };
  const out = { collected: kstISO.replace("T", " ") + " (KST, 구글 뉴스 자동 수집)" };
  const norm = t => t.replace(/[\s\[\]【】()'"‘’“”·…,.!?~\-]/g, "").slice(0, 18);
  for (const [k, qs] of Object.entries(Q)) {
    const seen = new Set(), items = [];
    for (const q of qs) {
      let list = [];
      try { list = await rss(q); } catch (e) { log("news fail", q, e.message); }
      for (const n of list) {
        if (!/[가-힣]/.test(n.title) || /[\u0600-\u06FF]/.test(n.source) || /パ・リーグ|프리미엄콘텐츠/.test(n.source)) continue;
        const key = norm(n.title);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(n);
      }
      await sleep(400);
    }
    // relevance order from Google, then lightly favour recency inside the top block
    const top = items.slice(0, 40);
    out[k] = top.map((n, i) => ({
      rank: i + 1, title: n.title, summary: "", source: n.source || "출처 미상",
      date: isNaN(n.date) ? "" : new Date(n.date.getTime() + 9 * 3600e3).toISOString().slice(0, 10), url: n.url,
    }));
    if (out[k].length < 5 && prev?.[k]) out[k] = prev[k];
  }
  return out;
}

// ───────────────────────────── MAIN ─────────────────────────────
function writeIfChanged(file, content) {
  const p = D(file);
  const old = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
  if (old === content) return false;
  fs.writeFileSync(p, content);
  return true;
}

const meta = JSON.parse(fs.readFileSync(D("meta.json"), "utf8"));
const prevNews = JSON.parse(fs.readFileSync(D("news.json"), "utf8"));
const status = { checked: kstISO, season: SEASON, ok: {}, errors: {} };
let changed = false;

try {
  const k = await updateKBO();
  changed = writeIfChanged("kbo_hit.txt", k.hitLines.join("\n") + "\n") || changed;
  changed = writeIfChanged("kbo_pit.txt", k.pitLines.join("\n") + "\n") || changed;
  changed = writeIfChanged("kbo_hit_detail.txt", k.hitDet.join("\n") + "\n") || changed;
  changed = writeIfChanged("kbo_pit_detail.txt", k.pitDet.join("\n") + "\n") || changed;
  meta.kboTeams = k.kboTeams;
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache));
  status.ok.kbo = `${k.hitLines.length} hitters, ${k.pitLines.length} pitchers`;
} catch (e) { status.errors.kbo = e.message; log("KBO error", e.message); }

try {
  const m = await updateMLB();
  changed = writeIfChanged("mlb_hit.txt", m.hitLines.join("\n") + "\n") || changed;
  changed = writeIfChanged("mlb_pit.txt", m.pitLines.join("\n") + "\n") || changed;
  meta.mlbTeams = m.mlbTeams;
  meta.windows = m.windows;
  status.ok.mlb = `${m.hitLines.length} hitters, ${m.pitLines.length} pitchers`;
} catch (e) { status.errors.mlb = e.message; log("MLB error", e.message); }

let news = prevNews;
try {
  news = await updateNews(prevNews);
  const strip = n => JSON.stringify({ ...n, collected: "" });
  if (strip(news) !== strip(prevNews)) { fs.writeFileSync(D("news.json"), JSON.stringify(news)); changed = true; }
  status.ok.news = ["kbo_today", "kbo_week", "mlb_today", "mlb_week"].map(k => `${k}:${news[k].length}`).join(" ");
} catch (e) { status.errors.news = e.message; log("news error", e.message); }

// Briefing: today/week = top headlines (auto); month stays hand-written
const head = (k, n) => (news[k] || []).slice(0, n).map(x => `[${k.startsWith("kbo") ? "KBO" : "MLB"}] ${x.title} (${x.source})`);
if ((news.kbo_today || []).length) {
  meta.briefing = {
    ...meta.briefing,
    today: [...head("kbo_today", 3), ...head("mlb_today", 2)],
    week: [...head("kbo_week", 3), ...head("mlb_week", 2)],
  };
}
meta.season = SEASON;
const metaBody = JSON.stringify({ ...meta, updated: "" });
const oldMetaBody = JSON.stringify({ ...JSON.parse(fs.readFileSync(D("meta.json"), "utf8")), updated: "" });
if (changed || metaBody !== oldMetaBody) {
  meta.updated = kstISO;
  fs.writeFileSync(D("meta.json"), JSON.stringify(meta));
  changed = true;
}
status.changed = changed;
status.hash = crypto.createHash("sha1").update(metaBody).digest("hex").slice(0, 10);
fs.writeFileSync(D("status.json"), JSON.stringify(status, null, 1));
log("done", JSON.stringify(status));
if (Object.keys(status.errors).length === 3) process.exit(1);
