// KBO: season stats, detail stats, standings (regular vs final), postseason series, careers.
import { getText, sleep, log, decodeEnt, attr, strip, num, tables, ipToDec, ipText, f3, SEASON, IN_SEASON, NOW, DAY } from "./lib.mjs";

const KB = "https://www.koreabaseball.com";
const P = "ctl00$ctl00$ctl00$cphContents$cphContents$cphContents$";
const KBO_SEL = ["SS", "KT", "HT", "LG", "OB", "SK", "LT", "NC", "HH", "WO"];
const SEL2CODE = { SS: "SS", KT: "KT", HT: "KIA", LG: "LG", OB: "OB", SK: "SSG", LT: "LT", NC: "NC", HH: "HH", WO: "WO" };
export const NAME2CODE = { 삼성: "SS", KT: "KT", KIA: "KIA", LG: "LG", 두산: "OB", SSG: "SSG", 롯데: "LT", NC: "NC", 한화: "HH", 키움: "WO" };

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

function makeSession() {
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
    const { text, res } = await getText(url, opt);
    for (const c of res.headers.getSetCookie?.() || []) {
      const kv = c.split(";")[0], k = kv.split("=")[0];
      cookie = cookie.split("; ").filter(x => x && !x.startsWith(k + "=")).concat(kv).join("; ");
    }
    return text;
  };
}

async function scrapeKboPage(pathname, teamSel, season) {
  const req = makeSession();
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
  const want = SEL2CODE[teamSel];
  all.rows = all.rows.filter(r => r.pid && NAME2CODE[r["팀명"]] === want);
  return all;
}

const POSMAP = { 포수: "C", "1루수": "1B", "2루수": "2B", "3루수": "3B", 유격수: "SS", 좌익수: "LF", 중견수: "CF", 우익수: "RF", 투수: "P" };

async function kboPlayerMeta(pid, isPitcher) {
  try {
    const { text } = await getText(`${KB}/Record/Player/${isPitcher ? "PitcherDetail" : "HitterDetail"}/Basic.aspx?playerId=${pid}`);
    const by = text.match(/생년월일[\s\S]{0,120}?(\d{4})년/)?.[1];
    return { by: by ? +by : null };
  } catch { return {}; }
}

// ---------- careers (KBO 기록실 연도별 통산) ----------
const HCOLS = ["연도", "팀", "G", "PA", "AVG", "OBP", "SLG", "HR", "RBI", "SB"];
const PCOLS = ["연도", "팀", "G", "W", "L", "SV", "HLD", "IP", "ERA", "SO"];
export function careerHit(rows) { // rows: [{year,team,G,PA,AB,H,BB,HBP,TB,HR,RBI,SB,OBP?}]
  const out = rows.map(r => [r.year, r.team, r.G, r.PA, r.AB ? f3(r.H / r.AB) : ".000", r.OBP ?? (r.PA ? f3((r.H + r.BB + r.HBP) / r.PA) : ".000"), r.AB ? f3(r.TB / r.AB) : ".000", r.HR, r.RBI, r.SB].map(String));
  const t = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const AB = t("AB"), H = t("H"), PA = t("PA");
  const obpNum = rows.reduce((s, r) => s + (r.OBP !== undefined ? parseFloat(r.OBP) * r.PA : r.H + r.BB + r.HBP), 0);
  out.push(["통산", `${new Set(rows.map(r => r.year)).size}시즌`, t("G"), PA, AB ? f3(H / AB) : ".000", PA ? f3(obpNum / PA) : ".000", AB ? f3(t("TB") / AB) : ".000", t("HR"), t("RBI"), t("SB")].map(String));
  return { cols: HCOLS, rows: out };
}
export function careerPit(rows) { // rows: [{year,team,G,W,L,SV,HLD,IP(dec),ER,SO}]
  const out = rows.map(r => [r.year, r.team, r.G, r.W, r.L, r.SV, r.HLD, ipText(r.IP), r.IP ? (r.ER * 9 / r.IP).toFixed(2) : "-", r.SO].map(String));
  const t = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const IP = t("IP");
  out.push(["통산", `${new Set(rows.map(r => r.year)).size}시즌`, t("G"), t("W"), t("L"), t("SV"), t("HLD"), ipText(IP), IP ? (t("ER") * 9 / IP).toFixed(2) : "-", t("SO")].map(String));
  return { cols: PCOLS, rows: out };
}

async function kboCareer(pid, pitcher) {
  const { text } = await getText(`${KB}/Record/Player/${pitcher ? "PitcherDetail" : "HitterDetail"}/Total.aspx?playerId=${pid}`);
  const t = tables(text).find(x => x.head[0] === "연도");
  if (!t) return null;
  const rows = t.rows.filter(r => /^\d{4}$/.test(r["연도"]));
  if (!rows.length) return null;
  if (!pitcher) {
    return careerHit(rows.map(r => ({
      year: r["연도"], team: r["팀명"], G: num(r.G), PA: num(r.PA), AB: num(r.AB), H: num(r.H), BB: num(r.BB), HBP: num(r.HBP),
      TB: num(r.TB), HR: num(r.HR), RBI: num(r.RBI), SB: num(r.SB), OBP: r.OBP ? f3(num(r.OBP)) : undefined,
    })));
  }
  return careerPit(rows.map(r => ({
    year: r["연도"], team: r["팀명"], G: num(r.G), W: num(r.W), L: num(r.L), SV: num(r.SV), HLD: num(r.HLD), IP: ipToDec(r.IP), ER: num(r.ER), SO: num(r.SO),
  })));
}

// ---------- postseason via schedule JSON ----------
const SERIES = [["4", "와일드카드 결정전"], ["3", "준플레이오프"], ["5", "플레이오프"], ["7", "한국시리즈"]];
async function kboPostseason(season) {
  const out = [];
  for (const [sr, name] of SERIES) {
    const games = [];
    for (const m of ["09", "10", "11"]) {
      try {
        const { text } = await getText(`${KB}/ws/Schedule.asmx/GetScheduleList`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest",
            Accept: "application/json, text/javascript, */*; q=0.01", Origin: KB, Referer: KB + "/Schedule/Schedule.aspx" },
          body: `leId=1&srIdList=${sr}&seasonId=${season}&gameMonth=${m}&teamId=`,
        });
        if (!/^\s*\{/.test(text)) throw new Error("non-JSON: " + strip(text).slice(0, 120));
        const j = JSON.parse(text);
        for (const row of j.rows || []) {
          const play = row.row.find(c => c.Class === "play");
          if (!play) continue;
          const t = strip(String(play.Text).replace(/<[^>]*>/g, " "));
          const g = t.match(/^(\S+)\s+(\d+)\s+vs\s+(\d+)\s+(\S+)$/);
          if (g) games.push({ away: g[1], as: +g[2], hs: +g[3], home: g[4] });
        }
      } catch (e) { log("kbo post", sr, m, e.message); }
    }
    if (!games.length) {
      // fallback: team pitching record filtered by series (W/L per team) via postback in a fresh session
      try {
        const req = makeSession();
        const url = KB + "/Record/Team/Pitcher/Basic1.aspx";
        const f = formState(await req(url));
        f[P + "ddlSeason$ddlSeason"] = String(season);
        f[P + "ddlSeries$ddlSeries"] = sr;
        f.__EVENTTARGET = P + "ddlSeries$ddlSeries";
        f.__EVENTARGUMENT = "";
        const html = await req(url, f);
        const rows = parseTable(html).rows.filter(r => NAME2CODE[r["팀명"]]);
        const sel = (html.match(/ddlSeries[\s\S]*?<option[^>]*selected[^>]*value="(\d+)"/) || html.match(/ddlSeries[\s\S]*?<option[^>]*value="(\d+)"[^>]*selected/))?.[1];
        if (rows.length === 2 && (!sel || sel === sr)) {
          const [x, y] = rows.sort((a, b) => num(b.W) - num(a.W));
          out.push({ round: name, a: NAME2CODE[x["팀명"]], aw: num(x.W), b: NAME2CODE[y["팀명"]], bw: num(y.W), games: num(x.G) });
        } else log("kbo post fallback", sr, "rows", rows.length, "sel", sel);
      } catch (e) { log("kbo post fallback", sr, e.message); }
      continue;
    }
    const teams = [...new Set(games.flatMap(g => [g.away, g.home]))];
    const wins = Object.fromEntries(teams.map(t => [t, 0]));
    for (const g of games) { if (g.as > g.hs) wins[g.away]++; else if (g.hs > g.as) wins[g.home]++; }
    const [a, b] = teams.sort((x, y) => wins[y] - wins[x]);
    out.push({ round: name, a: NAME2CODE[a] || a, aw: wins[a], b: NAME2CODE[b] || b, bw: wins[b], games: games.length });
  }
  return out;
}

export async function updateKBO({ cache, prevMeta, careers }) {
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
      await sleep(200);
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

  // Standings: official page shows the FINAL order after postseason; regular-season rank = win %
  const { text } = await getText(KB + "/Record/TeamRank/TeamRankDaily.aspx");
  const st = parseTable(text).rows;
  const kboTeams = (prevMeta.kboTeams || []).map(t => {
    const r = st.find(x => NAME2CODE[x["팀명"]] === t.ab);
    if (!r) return t;
    const { rank, ...rest } = t;
    return { ...rest, final: num(r["순위"]), g: num(r["경기"]), w: num(r["승"]), l: num(r["패"]), d: num(r["무"]) };
  });
  const pct = t => t.w / Math.max(1, t.w + t.l);
  [...kboTeams].sort((a, b) => pct(b) - pct(a) || (a.final ?? 99) - (b.final ?? 99)).forEach((t, i) => { t.rank = i + 1; });
  const post = await kboPostseason(SEASON);
  if (!post.length) kboTeams.forEach(t => { delete t.final; }); // final order only meaningful after postseason

  // Careers: refresh stale entries (weekly in season, every 60 days off-season), capped per run
  const maxAge = (IN_SEASON ? 7 : 60) * DAY;
  const want = [...hitLines.map(l => [l.split("|")[0], false]), ...pitLines.map(l => [l.split("|")[0], true])];
  let fetched = 0;
  for (const [pid, pitcher] of want) {
    const key = pid + (pitcher ? "p" : "h");
    const c = cache.kboCareer[key];
    if (c && NOW - c.t < maxAge) continue;
    if (fetched >= 520) break;
    try {
      const car = await kboCareer(pid, pitcher);
      cache.kboCareer[key] = { t: NOW, car };
      fetched++;
      await sleep(120);
    } catch (e) { log("kbo career", pid, e.message); }
  }
  for (const [pid, pitcher] of want) {
    const car = cache.kboCareer[pid + (pitcher ? "p" : "h")]?.car;
    if (car) (careers[pid] ||= {})[pitcher ? "p" : "h"] = car;
  }
  log("KBO careers fetched", fetched);
  return { hitLines, pitLines, hitDet, pitDet, kboTeams, post };
}
