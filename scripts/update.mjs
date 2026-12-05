// DUGOUT BRIEF data updater — runs hourly in GitHub Actions (Node 20+).
// Writes data/* in the formats index.html reads. Each source fails independently.
import fs from "node:fs";
import { D, S, log, readJSON, writeIfChanged, kstISO, SEASON, HH, NOW, IN_SEASON } from "./lib.mjs";
import { updateKBO } from "./kbo.mjs";
import { updateMLB } from "./mlb.mjs";
import { updateNPB, NPB_TEAMS } from "./npb.mjs";
import { updateHS } from "./hs.mjs";
import { analyzeHS } from "./hs-analysis.mjs";
import { updateNews } from "./news.mjs";
import { updateProfileMeta } from "./profile-meta.mjs";
import { updateMLBDraft } from "./draft.mjs";

const only = (process.env.ONLY || "").split(",").filter(Boolean); // e.g. ONLY=news,mlb
const run = k => !only.length || only.includes(k);

const cache = readJSON(S("cache.json"), {});
cache.kbo ||= {}; cache.kboCareer ||= {}; cache.npb ||= {};
const hsCache = readJSON(S("hs_cache.json"), {});
const pool = readJSON(S("news_pool.json"), {});
const meta = readJSON(D("meta.json"), {});
const oldMeta = JSON.stringify({ ...meta, updated: "" });
const prevNews = readJSON(D("news.json"), {});
const status = { checked: kstISO, season: SEASON, ok: {}, errors: {} };
let changed = false;
const w = (f, c) => { if (writeIfChanged(D(f), c)) { changed = true; return true; } return false; };
const lines = a => a.join("\n") + "\n";

async function step(name, fn) {
  if (!run(name)) return;
  const t = Date.now();
  try { await fn(); status.ok[name] = (status.ok[name] || "") + ` (${Math.round((Date.now() - t) / 1000)}s)`; }
  catch (e) { status.errors[name] = String(e.message || e).slice(0, 300); log(name, "ERROR", e.message); }
}

await step("kbo", async () => {
  const careers = {};
  const k = await updateKBO({ cache, prevMeta: meta, careers });
  w("kbo_hit.txt", lines(k.hitLines)); w("kbo_pit.txt", lines(k.pitLines));
  w("kbo_hit_detail.txt", lines(k.hitDet)); w("kbo_pit_detail.txt", lines(k.pitDet));
  w("careers_kbo.json", JSON.stringify(careers));
  meta.kboTeams = k.kboTeams;
  meta.kboPost = k.post;
  status.ok.kbo = `${k.hitLines.length} hitters, ${k.pitLines.length} pitchers, post ${k.post.length}`;
});

await step("profiles", async () => {
  const result=await updateProfileMeta();
  w("profile_meta.json",JSON.stringify(result));
  status.ok.profiles=`${Object.keys(result.players).length} verified profiles`;
});

await step("mlb", async () => {
  const careers = readJSON(D("careers_mlb.json"), {});
  const m = await updateMLB({ prevMeta: meta, careers, forceCareers: !fs.existsSync(D("careers_mlb.json")) });
  w("mlb_hit.txt", lines(m.hitLines)); w("mlb_pit.txt", lines(m.pitLines)); w("mlb_ext.json", JSON.stringify(m.ext));
  if (m.careersUpdated) w("careers_mlb.json", JSON.stringify(careers));
  meta.mlbTeams = m.mlbTeams; meta.windows = m.windows; meta.mlbPost = m.post;
  status.ok.mlb = `${m.hitLines.length} hitters, ${m.pitLines.length} pitchers, post ${m.post.length}`;
});

await step("npb", async () => {
  const careers = {};
  const n = await updateNPB({ cache, careers });
  w("npb_hit.txt", lines(n.hitLines)); w("npb_pit.txt", lines(n.pitLines));
  w("careers_npb.json", JSON.stringify(careers));
  meta.npbTeams = n.npbTeams; meta.npbPost = n.post;
  status.ok.npb = `${n.hitLines.length} hitters, ${n.pitLines.length} pitchers`;
});

// High school: heavy, so at most every 3 hours (and whenever files are missing)
await step("hs", async () => {
  if (!only.includes("hs") && fs.existsSync(D("hs_hit.txt")) && HH % 3 !== 0) { status.ok.hs = "skipped (runs every 3h)"; return; }
  const h = await updateHS({ hsCache });
  w("hs_hit.txt", lines(h.hitLines)); w("hs_pit.txt", lines(h.pitLines));
  meta.hsTeams = h.hsTeams; meta.hsTournaments = h.tournaments;
  const analysis = analyzeHS(hsCache, { ...meta, season: SEASON });
  meta.hsTeams = analysis.teams; meta.hsWeekend = analysis.weekend;
  meta.hsElo = analysis.scopes.all; meta.hsEloScopes = analysis.scopes;
  meta.hsNational = analysis.national; meta.hsCoverage = analysis.coverage;
  w("hs_details.json", JSON.stringify(analysis.details));
  w("hs_games.json", JSON.stringify(analysis.games));
  status.ok.hs = `${h.hitLines.length} hitters, ${h.pitLines.length} pitchers, ${h.hsTeams.length} schools`;
});

// Draft results do not change after the draft: fetch only when missing (or ONLY=draft)
await step("draft", async () => {
  const year = SEASON;
  const old = readJSON(D("draft_mlb.json"), null);
  if (!only.includes("draft") && old?.year === year && old.picks?.length) { status.ok.draft = `kept ${old.picks.length} picks`; return; }
  let d;
  try { d = await updateMLBDraft(year); }
  catch (e) {
    if (old?.picks?.length) { status.ok.draft = `kept ${old.year} (${year} not available yet)`; return; }
    d = await updateMLBDraft(year - 1);
  }
  w("draft_mlb.json", JSON.stringify(d));
  status.ok.draft = `${d.picks.length} MLB picks`;
});

let news = prevNews;
await step("news", async () => {
  news = await updateNews({ pool, prev: prevNews });
  const body = n => JSON.stringify({ ...n, collected: "" });
  if (body(news) !== body(prevNews)) { fs.writeFileSync(D("news.json"), JSON.stringify(news)); changed = true; }
  status.ok.news = ["kbo", "hs", "mlb", "npb"].flatMap(l => ["today", "week", "month", "latest"].map(p => l + "_" + p)).map(k => `${k}:${news[k]?.length ?? 0}`).join(" ");
});

// Briefing: today/week = top headlines (auto); month stays hand-written
const LGN = { kbo: "KBO", hs: "고교", mlb: "MLB", npb: "NPB" };
const head = (k, n) => (news[k] || []).slice(0, n).map(x => `[${LGN[k.split("_")[0]]}] ${x.title} (${x.source})`);
if ((news.kbo_today || []).length) meta.briefing = { ...meta.briefing, today: [...head("kbo_today", 3), ...head("mlb_today", 2)], week: [...head("kbo_week", 3), ...head("mlb_week", 2)] };
meta.season = SEASON;
meta.note = `${SEASON} 시즌 기록 기준${IN_SEASON ? "(시즌 진행 중, 매시간 갱신)" : "(비시즌 · 최종 기록)"}. KBO는 KBO 공식 기록실, 고교야구는 대한야구소프트볼협회, MLB는 MLB 공식 Stats API, NPB는 NPB 공식 사이트에서 수집합니다. KBO·고교·NPB의 WAR는 공개 기록으로 계산한 추정치(eWAR)입니다.`;
if (changed || JSON.stringify({ ...meta, updated: "" }) !== oldMeta) {
  meta.updated = kstISO;
  fs.writeFileSync(D("meta.json"), JSON.stringify(meta));
  changed = true;
}
writeIfChanged(S("cache.json"), JSON.stringify(cache));
writeIfChanged(S("hs_cache.json"), JSON.stringify(hsCache));
writeIfChanged(S("news_pool.json"), JSON.stringify(pool));
status.changed = changed;
fs.writeFileSync(D("status.json"), JSON.stringify(status, null, 1));
log("done", JSON.stringify(status));
if (Object.keys(status.errors).length && !Object.keys(status.ok).length) process.exit(1);

