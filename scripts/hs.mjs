// Korean high-school baseball (KBSA, 18세 이하부) — season totals summed across tournaments.
import { getText, sleep, log, strip, num, thirds, SEASON, IN_SEASON, NOW, DAY } from "./lib.mjs";

const KS = "https://www.korea-baseball.com";
const PALETTE = ["#1F4E79", "#7A1F2B", "#1E6B4A", "#5B3A8C", "#8A5A00", "#2E5E6E", "#6B2E4F", "#3D5A1F", "#7A3E12", "#24476B"];

function parseList(html) {
  const out = [];
  for (const li of html.matchAll(/<li>\s*<h4>([\s\S]*?)<\/h4>\s*<dl class="records">([\s\S]*?)<\/dl>/gi)) {
    const h = li[1];
    const person = h.match(/person_no=(\d+)/)?.[1] || null;
    const club = h.match(/club_idx=(\d+)/)?.[1] || null;
    const pname = strip(h.match(/class="player">([\s\S]*?)<\/span>/)?.[1] || "");
    const team = strip(h.match(/class="team">([\s\S]*?)<\/span>/)?.[1] || h);
    const rec = {};
    const body = li[2].replace(/<!--[\s\S]*?-->/g, "");
    const dts = [...body.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/gi)];
    for (const [, k, v] of dts) rec[strip(k)] = strip(v);
    out.push({ person, club, pname, team, rec });
  }
  return out;
}
function parseTeams(html) {
  const names = [...html.matchAll(/team_player\?club_idx=(\d+)[^"]*"[^>]*>([^<]+)<\/a>/g)].map(m => ({ club: m[1], team: strip(m[2]) }));
  const recs = [...html.matchAll(/<dl class="records">([\s\S]*?)<\/dl>/gi)].map(m => {
    const rec = {};
    for (const [, k, v] of m[1].replace(/<!--[\s\S]*?-->/g, "").matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/gi)) rec[strip(k)] = strip(v);
    return rec;
  });
  if (names.length !== recs.length) return [];
  return names.map((n, i) => ({ person: null, club: n.club, pname: "", team: n.team, rec: recs[i] }));
}
const lastPage = html => Math.max(1, ...[...html.matchAll(/[?&](?:amp;)?page=(\d+)/g)].map(m => +m[1]));

async function listAll(lig, type) {
  const base = `${KS}/record/record/league_record?kind_cd=31&season=${SEASON}&lig_idx=${lig}&group_part_idx=0&group_no=0&part_no=0&record_type=${type}`;
  const parse = type === 1 ? parseTeams : parseList;
  const { text } = await getText(base + "&page=1");
  const rows = parse(text);
  const n = Math.min(lastPage(text), 80);
  for (let p = 2; p <= n; p++) {
    const { text: t } = await getText(base + "&page=" + p);
    rows.push(...parse(t));
    await sleep(120);
  }
  return rows;
}

async function rosterOf(club) {
  const { text } = await getText(`${KS}/info/team/team_player?club_idx=${club}&season=${SEASON}&kind_cd=31`);
  const out = {};
  for (const li of text.matchAll(/<div class="r_wrap">([\s\S]*?)<\/dl>/gi)) {
    const b = li[1];
    const person = b.match(/person_no=(\d+)/)?.[1];
    if (!person) continue;
    const dd = [...b.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/gi)].map(m => [strip(m[1]), strip(m[2])]);
    const get = k => dd.find(([a]) => a.startsWith(k))?.[1] || "";
    out[person] = { pos: get("선수구분"), grade: num(get("학년")) || "" };
  }
  return out;
}

const HK = ["경기수", "타석", "타수", "득점", "총안타", "2루타", "3루타", "홈런", "타점", "도루", "볼넷", "사구", "삼진", "희비"];
const PK = ["경기수", "승", "패", "이닝", "피안타", "피홈런", "볼넷", "사구", "탈삼진", "자책점"];
const POSHS = { 투수: "P", 포수: "C", 내야수: "IF", 외야수: "OF", "1루수": "1B", "2루수": "2B", "3루수": "3B", 유격수: "SS", 좌익수: "LF", 중견수: "CF", 우익수: "RF" };


// ---------- games (calendar + box score) → Elo, national results ----------
async function hsGames(hsCache) {
  hsCache.games ||= {};      // game_idx → {d, a, b, as, bs, t, r}
  hsCache.months ||= {};     // "YYYY-M" → fetchedAt
  const nowMonth = new Date(NOW + 9 * 3600e3).getUTCMonth() + 1;
  let boxes = 0;
  for (let m = 1; m <= 12; m++) {
    const key = `${SEASON}-${m}`;
    const done = hsCache.months[key] && (SEASON < new Date(NOW).getUTCFullYear() || m < nowMonth - 1);
    if (done) continue;
    let html = "";
    try { ({ text: html } = await getText(`${KS}/game/calendar?month=${m}&year=${SEASON}&kind_cd=31`)); } catch (e) { log("HS calendar", m, e.message); continue; }
    for (const li of html.matchAll(/box_score\?game_idx=(\d+)[^"]*">([\s\S]*?)<\/a>/g)) {
      const id = li[1], body = li[2];
      const sc = [...body.matchAll(/class="score">\s*(\d+)\s*</g)].map(x => +x[1]);
      if (sc.length !== 2) continue; // not played yet
      const g = hsCache.games[id] ||= { as: sc[0], bs: sc[1] };
      g.as = sc[0]; g.bs = sc[1];
      if (!g.t || !g.a || !g.b || !g.d) {
        try {
          const { text: bx } = await getText(`${KS}/game/box_score?game_idx=${id}`);
          g.t = strip(bx.match(/property="og:title" content="([^"]*)"/)?.[1] || "");
          const desc = strip(bx.match(/property="og:description" content="([^"]*)"/)?.[1] || "");
          const dm = desc.match(/^(\d{4}\.\d\d\.\d\d)\/\S+\s+(.+?)\s+(.+?)\s+vs\s+(.+)$/);
          if (dm) { g.d = dm[1]; g.a = dm[3].trim(); g.b = dm[4].trim(); }
          const txt = strip(bx);
          g.r = txt.match(/\d\d:\d\d \/ [^/]+ \/ (\S+)/)?.[1] || "";
          const sm = txt.match(/(\S+)\s+(?:승|패|무)\s+(\d+)\s+(\S+)\s+(?:승|패|무)\s+(\d+)/);
          if (sm) { g.a = sm[1]; g.as = +sm[2]; g.b = sm[3]; g.bs = +sm[4]; }
          if (!g.d) g.d = txt.match(/(\d{4}\.\d\d\.\d\d) \d\d:\d\d/)?.[1] || "";
          boxes++;
          await sleep(100);
        } catch (e) { log("HS box", id, e.message); }
      }
    }
    hsCache.months[key] = NOW;
    await sleep(150);
  }
  log("HS games", Object.keys(hsCache.games).length, "new boxes", boxes);
  return boxes;
}

function elo(games) {
  const R = {}, rec = {};
  const list = Object.entries(games).filter(([, g]) => g.a && g.b && g.d).sort((x, y) => x[1].d.localeCompare(y[1].d) || +x[0] - +y[0]);
  for (const [, g] of list) {
    const ra = R[g.a] ?? 1500, rb = R[g.b] ?? 1500;
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = g.as > g.bs ? 1 : g.as < g.bs ? 0 : 0.5;
    const margin = Math.abs(g.as - g.bs);
    const mult = Math.log(margin + 1) * (2.2 / ((sa === 1 ? ra - rb : rb - ra) * 0.001 + 2.2)); // 점수 차 보정 (FiveThirtyEight 방식)
    const k = 24 * (/결승|준결승|8강/.test(g.r || "") ? 1.25 : 1) * Math.max(0.6, mult || 0.6);
    R[g.a] = ra + k * (sa - ea);
    R[g.b] = rb + k * ((1 - sa) - (1 - ea));
    for (const [t, w] of [[g.a, sa], [g.b, 1 - sa]]) {
      const o = rec[t] ||= { g: 0, w: 0, l: 0, d: 0, rs: 0, ra: 0, last: "" };
      o.g++; if (w === 1) o.w++; else if (w === 0) o.l++; else o.d++;
      o.rs += t === g.a ? g.as : g.bs; o.ra += t === g.a ? g.bs : g.as; o.last = g.d;
    }
  }
  return { R, rec };
}

function nationalResults(games) {
  const by = {};
  for (const g of Object.values(games)) {
    if (!g.t || /주말리그/.test(g.t) && !/왕중왕전/.test(g.t)) continue;
    (by[g.t] ||= []).push(g);
  }
  const out = [];
  for (const [name, gs] of Object.entries(by)) {
    const win = g => g.as > g.bs ? g.a : g.b, lose = g => g.as > g.bs ? g.b : g.a;
    const fin = gs.filter(g => /^결승/.test(g.r)).sort((a, b) => b.d.localeCompare(a.d))[0];
    const semis = gs.filter(g => /준결승/.test(g.r)).map(lose);
    const dates = gs.map(g => g.d).filter(Boolean).sort();
    out.push({ name, champ: fin ? win(fin) : "", runner: fin ? lose(fin) : "", semis, games: gs.length, from: dates[0] || "", to: dates[dates.length - 1] || "" });
  }
  return out.sort((a, b) => (b.to || "").localeCompare(a.to || ""));
}

export async function updateHS({ hsCache }) {
  if (hsCache.season && hsCache.season !== SEASON) { hsCache.t = {}; hsCache.roster = {}; hsCache.games = {}; hsCache.months = {}; }
  hsCache.t ||= {};
  hsCache.roster ||= {};
  hsCache.season = SEASON;
  const { text } = await getText(`${KS}/record/record/league_record?kind_cd=31&season=${SEASON}`);
  const ligs = [...text.matchAll(/lig_idx="(\d+)"[^>]*>\s*([^<]+?)\s*</g)].map(m => ({ id: m[1], name: m[2].trim() }));
  if (!ligs.length) throw new Error("no tournaments found");
  let fetched = 0;
  for (const lg of ligs) {
    const c = hsCache.t[lg.id];
    const stale = !c || c.season !== SEASON || (!c.team?.length && c.hit?.length) || (IN_SEASON && NOW - c.at > 20 * 3600e3 && NOW - (c.lastChange || 0) < 30 * DAY);
    if (!stale) continue;
    try {
      const keep = keys => rows => rows.map(r => ({ person: r.person, club: r.club, pname: r.pname, team: r.team, rec: Object.fromEntries(keys.map(k => [k, r.rec[k] ?? ""])) }));
      const hit = keep(HK)(await listAll(lg.id, 4)), pit = keep(PK)(await listAll(lg.id, 5)), team = keep(["경기수", "승", "패", "무"])(await listAll(lg.id, 1));
      const sig = JSON.stringify([hit.length, pit.length, team.map(t => t.rec["경기수"])]);
      hsCache.t[lg.id] = { name: lg.name, season: SEASON, at: NOW, lastChange: c?.sig === sig ? c.lastChange : NOW, sig, hit, pit, team };
      fetched++;
      log("HS", lg.name, hit.length, pit.length, team.length);
    } catch (e) { log("HS tournament", lg.id, e.message); }
  }
  // aggregate
  const H = {}, Pi = {}, T = {};
  for (const lg of ligs) {
    const c = hsCache.t[lg.id];
    if (!c) continue;
    for (const r of c.hit) {
      if (!r.person) continue;
      const o = (H[r.person] ||= { name: r.pname.replace(/\(\d*\)$/, ""), club: r.club, team: r.team, s: {} });
      for (const k of ["경기수", "타석", "타수", "득점", "총안타", "2루타", "3루타", "홈런", "타점", "도루", "볼넷", "사구", "삼진", "희비"]) o.s[k] = (o.s[k] || 0) + num(r.rec[k]);
    }
    for (const r of c.pit) {
      if (!r.person) continue;
      const o = (Pi[r.person] ||= { name: r.pname.replace(/\(\d*\)$/, ""), club: r.club, team: r.team, s: {} });
      for (const k of ["경기수", "승", "패", "피안타", "피홈런", "볼넷", "사구", "탈삼진", "자책점"]) o.s[k] = (o.s[k] || 0) + num(r.rec[k]);
      o.s.IP = (o.s.IP || 0) + thirds(r.rec["이닝"]);
    }
    for (const r of c.team) {
      const ko = r.team.replace(/^\d+/, "").trim();
      const o = (T[ko] ||= { club: r.club, ko, g: 0, w: 0, l: 0, d: 0 });
      o.g += num(r.rec["경기수"]); o.w += num(r.rec["승"]); o.l += num(r.rec["패"]); o.d += num(r.rec["무"]);
    }
  }
  // rosters (grade/position) — weekly
  const clubs = [...new Set([...Object.values(H), ...Object.values(Pi)].map(o => o.club).filter(Boolean))];
  let rf = 0;
  for (const club of clubs) {
    const r = hsCache.roster[club];
    if (r && r.season === SEASON && NOW - r.at < 7 * DAY) continue;
    if (rf >= 120) break;
    try { hsCache.roster[club] = { season: SEASON, at: NOW, players: await rosterOf(club) }; rf++; await sleep(120); }
    catch (e) { log("HS roster", club, e.message); }
  }
  const info = (o, person) => hsCache.roster[o.club]?.players?.[person] || {};
  const code = club => "H" + club;
  const hitLines = [], pitLines = [];
  for (const [person, o] of Object.entries(H)) {
    const s = o.s;
    if (!o.club || s["타석"] < 10) continue;
    const ri = info(o, person);
    let pos = POSHS[ri.pos] || "UT";
    if (pos === "P") pos = "DH";
    const AB = s["타수"], BB = s["볼넷"], HBP = s["사구"], SF = s["희비"];
    const PA = Math.max(s["타석"], AB + BB + HBP + SF);
    const Hh = Math.min(s["총안타"], AB);
    hitLines.push([person, o.name, code(o.club), pos, ri.grade || "", s["경기수"], PA, AB, s["득점"], Hh, s["2루타"], s["3루타"], s["홈런"], s["타점"], s["도루"], BB, HBP, s["삼진"], SF, 0].join("|"));
  }
  for (const [person, o] of Object.entries(Pi)) {
    const s = o.s;
    if (!o.club || s.IP < 5) continue;
    const ri = info(o, person);
    const G = s["경기수"];
    const GS = s.IP / Math.max(1, G) >= 3 ? Math.min(G, Math.round(s.IP / 4.5)) : 0; // 고교 기록에는 선발 등판 수가 없어 이닝으로 추정
    pitLines.push([person, o.name, code(o.club), ri.grade || "", G, GS, s["승"], s["패"], 0, 0, s.IP.toFixed(3).replace(/\.000$/, ""), s["피안타"], s["피홈런"], s["볼넷"], s["사구"], s["탈삼진"], s["자책점"], 0].join("|"));
  }
  const nameToClub = {};
  for (const o of [...Object.values(H), ...Object.values(Pi)]) if (o.club) nameToClub[o.team.trim()] = o.club;
  for (const t of Object.values(T)) t.club ||= nameToClub[t.ko];
  const usedClubs = new Set([...hitLines, ...pitLines].map(l => l.split("|")[2]));
  const hsTeams = Object.values(T).filter(t => t.club && usedClubs.has(code(t.club))).map((t, i) => ({
    ab: code(t.club), ko: t.ko, g: t.g, w: t.w, l: t.l, d: t.d, color: PALETTE[+t.club % PALETTE.length] || PALETTE[i % PALETTE.length],
  }));
  for (const [name, club] of Object.entries(nameToClub)) {
    if (usedClubs.has(code(club)) && !hsTeams.some(t => t.ab === code(club))) hsTeams.push({ ab: code(club), ko: name, g: 0, w: 0, l: 0, d: 0, color: PALETTE[+club % PALETTE.length] });
  }
  const tournaments = ligs.filter(l => hsCache.t[l.id]).map(l => {
    const c = hsCache.t[l.id];
    const top = c.team.slice(0, 1).map(t => t.team.replace(/^\d+/, "").trim())[0] || "";
    return { name: l.name, teams: c.team.length, leader: top };
  });
  // weekend leagues by region (from tournament team records)
  const weekend = [];
  for (const l of ligs) {
    const m = l.name.match(/주말리그\s*(전반기|후반기)\s*\(([^)]+)\)/);
    const c = hsCache.t[l.id];
    if (!m || !c?.team?.length) continue;
    weekend.push({ half: m[1], region: m[2], name: l.name, rows: c.team.map(t => ({ ko: t.team.replace(/^\d+/, "").trim(), ab: t.club ? code(t.club) : "", g: num(t.rec["경기수"]), w: num(t.rec["승"]), l: num(t.rec["패"]), d: num(t.rec["무"]) })) });
  }
  let newBoxes = 0;
  try { newBoxes = await hsGames(hsCache); } catch (e) { log("HS games", e.message); }
  const { R, rec } = elo(hsCache.games || {});
  const nameToAb = {};
  for (const t of hsTeams) nameToAb[t.ko] = t.ab;
  const eloRows = Object.entries(R).map(([ko, r]) => ({ ko, ab: nameToAb[ko] || "", elo: Math.round(r), ...rec[ko] }))
    .filter(x => x.g >= 5).sort((a, b) => b.elo - a.elo);
  for (const t of hsTeams) {
    const e = eloRows.find(x => x.ko === t.ko);
    if (e) Object.assign(t, { elo: e.elo, g: e.g, w: e.w, l: e.l, d: e.d });
  }
  const national = nationalResults(hsCache.games || {});
  log("HS fetched tournaments", fetched, "rosters", rf, "hitters", hitLines.length, "pitchers", pitLines.length);
  return { hitLines, pitLines, hsTeams, tournaments, weekend, eloRows, national, changed: fetched > 0 || rf > 0 || newBoxes > 0 };
}

