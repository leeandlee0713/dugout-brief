// MLB via the official Stats API.
import { getJSON, log, f3, SEASON, TODAY, HH, ipText, thirds } from "./lib.mjs";
import { careerHit, careerPit } from "./kbo.mjs";

const SA = "https://statsapi.mlb.com/api/v1";
const pad = n => String(n).padStart(2, "0");

function combine(splits) {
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

const ROUND = { F: "와일드카드 시리즈", D: "디비전 시리즈", L: "챔피언십 시리즈", W: "월드시리즈" };

export async function updateMLB({ prevMeta, careers, forceCareers }) {
  const teams = await getJSON(`${SA}/teams?sportId=1&season=${SEASON}`);
  const AB = {}, LG = {};
  for (const t of teams.teams) { AB[t.id] = t.abbreviation; LG[t.id] = t.league?.id === 103 ? "AL" : "NL"; }
  const q = (type, group, extra = "") => getJSON(`${SA}/stats?stats=${type}&group=${group}&season=${SEASON}&sportId=1&playerPool=ALL&limit=3000${extra}`);
  const [hs, hsab, ps, psab] = await Promise.all([q("season", "hitting"), q("sabermetrics", "hitting"), q("season", "pitching"), q("sabermetrics", "pitching")]);
  const saber = res => { const m = {}; for (const s of res.stats[0]?.splits || []) { if (!s.player) continue; if (!m[s.player.id] || !s.team) m[s.player.id] = s.stat; } return m; };
  const hSab = saber(hsab), pSab = saber(psab);
  const H = combine(hs.stats[0]?.splits || []), Pi = combine(ps.stats[0]?.splits || []);
  const ids = [...new Set([...H, ...Pi].map(x => x.id))];
  const age = {}, bio = {};
  for (let i = 0; i < ids.length; i += 150) {
    const r = await getJSON(`${SA}/people?personIds=${ids.slice(i, i + 150).join(",")}`);
    for (const p of r.people) {
      age[p.id] = p.currentAge;
      const cm = String(p.height || "").match(/(\d+)' ?(\d+)/);
      bio[p.id] = { bats: p.batSide?.code || "", throws: p.pitchHand?.code || "", hcm: cm ? Math.round((+cm[1] * 12 + +cm[2]) * 2.54) : null, kg: p.weight ? Math.round(p.weight * 0.4536) : null };
    }
  }
  const topPerTeam = (arr, key, n) => {
    const g = {};
    for (const x of arr) (g[x.teamId] ||= []).push(x);
    return Object.values(g).flatMap(list => list.sort((a, b) => key(b) - key(a)).slice(0, n));
  };
  const outs = ip => { const [a, b = "0"] = String(ip).split("."); return +a * 3 + +b; };
  const hitSel = topPerTeam(H.filter(x => AB[x.teamId] && x.stat.plateAppearances >= 20), x => x.stat.plateAppearances, 14);
  const pitSel = topPerTeam(Pi.filter(x => AB[x.teamId] && outs(x.stat.inningsPitched) >= 30), x => outs(x.stat.inningsPitched), 11);
  const hitLines = hitSel.map(x => { const s = x.stat, sb = hSab[x.id] || {};
    return [x.name, AB[x.teamId], x.position?.abbreviation || "DH", age[x.id] ?? "", s.plateAppearances, s.avg, s.ops, s.homeRuns, s.rbi, s.stolenBases,
      Math.round(sb.wRcPlus ?? 100), (sb.war ?? 0).toFixed(1)].join("|"); });
  const pitLines = pitSel.map(x => { const s = x.stat, sb = pSab[x.id] || {};
    return [x.name, AB[x.teamId], age[x.id] ?? "", s.gamesPlayed, s.gamesStarted, s.inningsPitched, s.wins, s.losses, s.saves, s.holds,
      s.era, s.whip, s.strikeOuts, (sb.fip ?? 0).toFixed(2), (sb.war ?? 0).toFixed(1)].join("|"); });

  // 유사 선수 계산용 확장 기록(볼넷·삼진·장타·땅볼/뜬공·투타·체격)
  const ext = { h: {}, p: {} };
  for (const x of hitSel) { const s = x.stat;
    ext.h[x.name + "|" + AB[x.teamId]] = { ...bio[x.id], AB: s.atBats, H: s.hits, "2B": s.doubles, "3B": s.triples, BB: s.baseOnBalls, SO: s.strikeOuts, HBP: s.hitByPitch, SF: s.sacFlies, CS: s.caughtStealing, GO: s.groundOuts, AO: s.airOuts, OBP: +s.obp, SLG: +s.slg }; }
  for (const x of pitSel) { const s = x.stat;
    ext.p[x.name + "|" + AB[x.teamId]] = { ...bio[x.id], TBF: s.battersFaced, H: s.hits, HR: s.homeRuns, BB: s.baseOnBalls, HBP: s.hitByPitch, SO: s.strikeOuts, GO: s.groundOuts, AO: s.airOuts }; }

  // standings (regular season)
  const stj = await getJSON(`${SA}/standings?leagueId=103,104&season=${SEASON}`);
  const rec = {};
  for (const r of stj.records) for (const t of r.teamRecords) rec[AB[t.team.id]] = t;
  const mlbTeams = prevMeta.mlbTeams.map(t => rec[t.ab] ? { ...t, w: rec[t.ab].wins, l: rec[t.ab].losses, rd: rec[t.ab].runDifferential, divRank: +rec[t.ab].divisionRank || undefined } : t);

  // postseason
  const post = [];
  try {
    const sch = await getJSON(`${SA}/schedule?sportId=1&season=${SEASON}&gameType=F,D,L,W`);
    const series = new Map();
    for (const g of sch.dates.flatMap(d => d.games)) {
      if (g.status?.codedGameState !== "F") continue;
      const a = AB[g.teams.away.team.id], h = AB[g.teams.home.team.id];
      const key = g.gameType + "|" + [a, h].sort().join("-");
      const s = series.get(key) || { type: g.gameType, desc: g.seriesDescription, lg: g.gameType === "W" ? "" : LG[g.teams.home.team.id], wins: { [a]: 0, [h]: 0 }, n: 0 };
      if (g.teams.away.isWinner) s.wins[a]++; else if (g.teams.home.isWinner) s.wins[h]++;
      s.n++;
      series.set(key, s);
    }
    for (const s of [...series.values()].sort((x, y) => "FDLW".indexOf(x.type) - "FDLW".indexOf(y.type) || String(x.lg).localeCompare(String(y.lg)))) {
      const [a, b] = Object.keys(s.wins).sort((x, y) => s.wins[y] - s.wins[x]);
      post.push({ round: (s.lg ? s.lg + " " : "") + ROUND[s.type], a, aw: s.wins[a], b, bw: s.wins[b], games: s.n });
    }
  } catch (e) { log("mlb post", e.message); }

  // hot windows: last 7 / 30 days (clamped to regular season)
  const sea = (await getJSON(`${SA}/seasons/${SEASON}?sportId=1`)).seasons?.[0] || {};
  const end = sea.regularSeasonEndDate && TODAY > sea.regularSeasonEndDate ? sea.regularSeasonEndDate : TODAY;
  const minus = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const windows = {};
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
    windows[key] = hh.length + pp.length ? [...hh, ...pp] : prevMeta.windows?.[key];
    windows["label" + days] = `MLB ${end !== TODAY ? "정규시즌 마지막" : "최근"} ${days}일 (${md(start)}~${md(end)})`;
  }

  // careers (daily, or when the file is missing)
  let careerCount = 0;
  if (forceCareers || HH === 6) {
    const want = [...hitSel.map(x => [x, "hitting"]), ...pitSel.map(x => [x, "pitching"])];
    const idList = [...new Set(want.map(([x]) => x.id))];
    const people = {};
    for (let i = 0; i < idList.length; i += 40) {
      const r = await getJSON(`${SA}/people?personIds=${idList.slice(i, i + 40).join(",")}&hydrate=stats(group=[hitting,pitching],type=[yearByYear],sportId=1)`);
      for (const p of r.people) people[p.id] = p;
    }
    const teamAb = s => AB[s.team?.id] || (s.team?.name || "").split(" ").pop() || "-";
    for (const [x, group] of want) {
      const st = people[x.id]?.stats?.find(s => s.group?.displayName === group && s.type?.displayName === "yearByYear");
      if (!st) continue;
      // keep per-team rows; skip the combined row of a traded season
      const splits = st.splits.filter(s => s.sport?.id === 1 && (s.team || !st.splits.some(o => o.season === s.season && o.team)));
      if (!splits.length) continue;
      const rows = splits.map(s => {
        const t = s.stat;
        return group === "hitting"
          ? { year: s.season, team: teamAb(s), G: t.gamesPlayed, PA: t.plateAppearances, AB: t.atBats, H: t.hits, BB: t.baseOnBalls, HBP: t.hitByPitch,
              TB: t.totalBases, HR: t.homeRuns, RBI: t.rbi, SB: t.stolenBases, OBP: t.obp }
          : { year: s.season, team: teamAb(s), G: t.gamesPlayed, W: t.wins, L: t.losses, SV: t.saves, HLD: t.holds, IP: thirds(t.inningsPitched), ER: t.earnedRuns, SO: t.strikeOuts };
      });
      (careers[x.name] ||= {})[group === "hitting" ? "h" : "p"] = group === "hitting" ? careerHit(rows) : careerPit(rows);
      careerCount++;
    }
  }
  log("MLB careers", careerCount);
  return { hitLines, pitLines, ext, mlbTeams, windows, post, careersUpdated: careerCount > 0 };
}
