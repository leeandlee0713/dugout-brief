// NPB (Japan) via npb.jp — season stats, standings, Japan Series, rosters, careers.
import crypto from "node:crypto";
import { getText, sleep, log, strip, num, tables, thirds, kanaToHangul, SEASON, IN_SEASON, NOW, DAY } from "./lib.mjs";
import { careerHit, careerPit } from "./kbo.mjs";

const NB = "https://npb.jp";
export const NPB_TEAMS = [
  ["G", "g", "読売ジャイアンツ", "요미우리 자이언츠", "CL", "#F97709"],
  ["T", "t", "阪神タイガース", "한신 타이거스", "CL", "#2B2B2B"],
  ["DB", "db", "横浜DeNAベイスターズ", "요코하마 DeNA 베이스타스", "CL", "#0055A5"],
  ["C", "c", "広島東洋カープ", "히로시마 도요 카프", "CL", "#E60012"],
  ["S", "s", "東京ヤクルトスワローズ", "도쿄 야쿠르트 스왈로스", "CL", "#006837"],
  ["D", "d", "中日ドラゴンズ", "주니치 드래곤스", "CL", "#002569"],
  ["H", "h", "福岡ソフトバンクホークス", "후쿠오카 소프트뱅크 호크스", "PL", "#C9A100"],
  ["F", "f", "北海道日本ハムファイターズ", "홋카이도 닛폰햄 파이터스", "PL", "#006298"],
  ["M", "m", "千葉ロッテマリーンズ", "지바 롯데 마린스", "PL", "#222222"],
  ["E", "e", "東北楽天ゴールデンイーグルス", "도호쿠 라쿠텐 골든이글스", "PL", "#860010"],
  ["L", "l", "埼玉西武ライオンズ", "사이타마 세이부 라이온스", "PL", "#1F366A"],
  ["B", "b", "オリックス・バファローズ", "오릭스 버펄로스", "PL", "#0B1C3F"],
];
const SHORT = { "読売": "요미우리", "巨人": "요미우리", "阪神": "한신", "ＤｅＮＡ": "DeNA", "DeNA": "DeNA", "横浜": "요코하마", "広島": "히로시마", "ヤクルト": "야쿠르트",
  "中日": "주니치", "ソフトバンク": "소프트뱅크", "日本ハム": "닛폰햄", "ロッテ": "롯데", "楽天": "라쿠텐", "西武": "세이부", "オリックス": "오릭스" };
const shortKo = s => { const k = String(s).replace(/[\s　]/g, ""); return SHORT[k] || k; };
const norm = s => String(s).replace(/[*＊+＋\s　]/g, "");
const POSJ = { 一塁手: "1B", 二塁手: "2B", 三塁手: "3B", 遊撃手: "SS", 外野手: "OF", 捕手: "C" };

function fixIP(t) { // merge split 投球回 cells
  const i = t.head.indexOf("投球回");
  if (i < 0) return t.rows;
  return t.rows.map(r => {
    const c = r._cells.slice();
    if (c.length === t.head.length + 1) { c.splice(i, 2, c[i] + (c[i + 1] || "")); }
    const o = { _cells: c };
    t.head.forEach((h, k) => { o[h] = c[k] ?? ""; });
    return o;
  });
}

async function roster(code) {
  const { text } = await getText(`${NB}/bis/teams/rst_${code}.html`);
  const out = {};
  let cat = "";
  for (const tr of text.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(x => strip(x[1]));
    const h = cells.find(c => /^(投手|捕手|内野手|外野手)$/.test(c));
    if (h) { cat = h; continue; }
    const link = tr[1].match(/\/bis\/players\/(\d+)\.html/);
    if (!link || cells.length < 3) continue;
    const by = cells[2].match(/^(\d{4})\./)?.[1];
    out[norm(cells[1])] = { pid: link[1], jp: cells[1].replace(/　/g, " "), by: by ? +by : null, cat };
  }
  return out;
}

async function playerPage(pid) {
  const { text } = await getText(`${NB}/bis/players/${pid}.html`);
  const kana = strip(text.match(/id="pc_v_kana"[^>]*>([\s\S]*?)<\//)?.[1] || "");
  const reading = kana.split(/[（(]/)[0].trim();
  const ts = tables(text);
  const car = {};
  const pit = ts.find(t => t.head[0] === "年度" && t.head.includes("登板"));
  const bat = ts.find(t => t.head[0] === "年度" && t.head.includes("打席"));
  if (pit) {
    const rows = fixIP(pit).filter(r => /^\d{4}$/.test(r["年度"]));
    if (rows.length) car.p = careerPit(rows.map(r => ({ year: r["年度"], team: shortKo(r["所属球団"]), G: num(r["登板"]), W: num(r["勝利"]), L: num(r["敗北"]),
      SV: num(r["セーブ"]), HLD: num(r["H"] ?? r["ホールド"]), IP: thirds(r["投球回"].replace(/^\./, "0.")), ER: num(r["自責点"]), SO: num(r["三振"]) })));
  }
  if (bat) {
    const rows = bat.rows.filter(r => /^\d{4}$/.test(r["年度"]));
    if (rows.length) car.h = careerHit(rows.map(r => ({ year: r["年度"], team: shortKo(r["所属球団"]), G: num(r["試合"]), PA: num(r["打席"]), AB: num(r["打数"]),
      H: num(r["安打"]), BB: num(r["四球"]), HBP: num(r["死球"]), TB: num(r["塁打"]), HR: num(r["本塁打"]), RBI: num(r["打点"]), SB: num(r["盗塁"]), OBP: r["出塁率"] || undefined })));
  }
  return { kana: reading, ko: kanaToHangul(reading), car };
}

export async function updateNPB({ cache, careers }) {
  cache.npb ||= {};
  const hit = [], pit = [], teams = [];
  for (const [ab, code, jp, ko, lg, color] of NPB_TEAMS) {
    let ros = {};
    try { ros = await roster(code); } catch (e) { log("npb roster", code, e.message); }
    const { text: bt } = await getText(`${NB}/bis/${SEASON}/stats/idb1_${code}.html`);
    const { text: pt } = await getText(`${NB}/bis/${SEASON}/stats/idp1_${code}.html`);
    let ft = "";
    try { ({ text: ft } = await getText(`${NB}/bis/${SEASON}/stats/idf1_${code}.html`)); } catch {}
    // fielding: most games at a position
    const pos = {};
    for (const t of tables(ft)) {
      const before = ft.slice(Math.max(0, t.start - 400), t.start);
      const label = [...before.matchAll(/<h\d[^>]*>([\s\S]*?)<\/h\d>/gi)].map(m => strip(m[1])).pop();
      const p = POSJ[label];
      if (!p) continue;
      for (const r of t.rows) { const k = norm(r["選手"]), g = num(r["試合"]); if (!pos[k] || g > pos[k].g) pos[k] = { p, g }; }
    }
    const idFor = name => ros[norm(name)]?.pid || "x" + crypto.createHash("sha1").update(ab + norm(name)).digest("hex").slice(0, 9);
    const bat = tables(bt).find(t => t.head[0] === "選手" && t.head.includes("打席"));
    for (const r of bat?.rows || []) {
      if (!r["選手"] || num(r["打席"]) < 15) continue;
      const name = r["選手"].replace(/^[*＊+＋]+/, "");
      hit.push({ pid: idFor(name), jp: name, ab, by: ros[norm(name)]?.by, pos: pos[norm(name)]?.p || "DH",
        v: [num(r["試合"]), num(r["打席"]), num(r["打数"]), num(r["得点"]), num(r["安打"]), num(r["二塁打"]), num(r["三塁打"]), num(r["本塁打"]), num(r["打点"]),
          num(r["盗塁"]), num(r["四球"]), num(r["死球"]), num(r["三振"]), num(r["犠飛"]), num(r["併殺打"])] });
    }
    const pt1 = tables(pt).find(t => t.head[0] === "選手" && t.head.includes("登板"));
    for (const r of pt1 ? fixIP(pt1) : []) {
      if (!r["選手"]) continue;
      const IP = thirds(String(r["投球回"]).replace(/^\./, "0."));
      if (IP < 8) continue;
      const name = r["選手"].replace(/^[*＊+＋]+/, "");
      const G = num(r["登板"]);
      const GS = IP / Math.max(1, G) >= 3.6 ? Math.min(G, Math.round(IP / 5.6)) : 0; // NPB 표에는 선발 등판 수가 없어 이닝으로 추정
      pit.push({ pid: idFor(name), jp: name, ab, by: ros[norm(name)]?.by,
        v: [G, GS, num(r["勝利"]), num(r["敗北"]), num(r["セーブ"]), num(r["ホールド"]), IP.toFixed(3).replace(/\.000$/, ""), num(r["安打"]), num(r["本塁打"]),
          num(r["四球"]), num(r["死球"]), num(r["三振"]), num(r["自責点"]), 0] });
    }
    teams.push({ ab, ko, jp, lg, color });
    log("NPB", ab, "hit", hit.length, "pit", pit.length);
    await sleep(200);
  }
  if (hit.length < 120 || pit.length < 120) throw new Error("NPB scrape looks incomplete");
  // a player can appear twice (traded mid-season or same-name roster match) — keep the bigger line
  const dedupe = (arr, size) => { const m = new Map(); for (const x of arr) { const o = m.get(x.pid); if (!o || size(x) > size(o)) m.set(x.pid, x); } return [...m.values()]; };
  hit.splice(0, hit.length, ...dedupe(hit, x => x.v[1]));
  pit.splice(0, pit.length, ...dedupe(pit, x => +x.v[6]));

  // standings
  for (const lg of ["c", "p"]) {
    const { text } = await getText(`${NB}/bis/${SEASON}/stats/std_${lg}.html`);
    const t = tables(text).find(x => x.head[0] === "チーム");
    (t?.rows || []).forEach((r, i) => {
      const tm = teams.find(x => r["チーム"].includes(x.jp) || x.jp.includes(r["チーム"]));
      if (tm) Object.assign(tm, { rank: i + 1, g: num(r["試合"]), w: num(r["勝利"]), l: num(r["敗北"]), d: num(r["引分"]) });
    });
  }
  // Japan Series
  const post = [];
  try {
    const { text } = await getText(`${NB}/nippons/${SEASON}/`);
    for (const tr of text.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const c = [...tr[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(x => strip(x[1]));
      const w = c.map(x => x.match(/^(\d+)勝$/)?.[1]).filter(Boolean);
      if (w.length === 2 && c.includes("vs")) {
        const ta = teams.find(x => c[0].includes(x.jp)), tb = teams.find(x => c[c.length - 1].includes(x.jp));
        if (ta && tb) {
          const [aw, bw] = w.map(Number);
          post.push(aw >= bw ? { round: "일본시리즈", a: ta.ab, aw, b: tb.ab, bw } : { round: "일본시리즈", a: tb.ab, aw: bw, b: ta.ab, bw: aw });
        }
        break;
      }
    }
  } catch (e) { log("npb post", e.message); }

  // player pages: reading (→ Korean name), birth year, career — refresh weekly in season / 60 days off
  const maxAge = (IN_SEASON ? 7 : 60) * DAY;
  let fetched = 0;
  for (const x of [...hit, ...pit]) {
    if (x.pid.startsWith("x")) continue;
    const c = cache.npb[x.pid];
    if (c && NOW - c.t < maxAge) continue;
    if (fetched >= 700) break;
    try { cache.npb[x.pid] = { t: NOW, ...(await playerPage(x.pid)) }; fetched++; await sleep(120); }
    catch (e) { log("npb player", x.pid, e.message); }
  }
  log("NPB player pages", fetched);
  const nameOf = x => cache.npb[x.pid]?.ko || x.jp;
  const hitLines = hit.map(x => [x.pid, nameOf(x), x.ab, x.pos, x.by ? SEASON - x.by : "", ...x.v].join("|"));
  const pitLines = pit.map(x => [x.pid, nameOf(x), x.ab, x.by ? SEASON - x.by : "", ...x.v].join("|"));
  for (const x of [...hit, ...pit]) {
    const c = cache.npb[x.pid];
    careers[x.pid] = { jp: x.jp, kana: c?.kana || "", ...(c?.car || {}) };
  }
  // dedupe two-way names in teams list output
  const npbTeams = teams.map(({ jp, ...t }) => ({ ...t, jpName: jp }));
  return { hitLines, pitLines, npbTeams, post };
}
