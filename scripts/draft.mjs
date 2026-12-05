// MLB draft results via the official Stats API. The draft does not change once it is over,
// so update.mjs runs this only when the file is missing or when ONLY includes "draft".
import { getJSON } from "./lib.mjs";

const SA = "https://statsapi.mlb.com/api/v1";
const ROUND_KO = { PPI: "PPI(유망주 장려 지명)", "CB-A": "경쟁균형 A라운드", "CB-B": "경쟁균형 B라운드" };

export async function updateMLBDraft(year) {
  const teams = await getJSON(`${SA}/teams?sportId=1&season=${year}`);
  const AB = {};
  for (const t of teams.teams) AB[t.id] = t.abbreviation;
  const res = await getJSON(`${SA}/draft/${year}`);
  const picks = [];
  for (const r of res.drafts?.rounds || []) {
    for (const p of r.picks || []) {
      if (!p.person?.fullName) continue;
      const school = p.school || {};
      picks.push({
        n: Number(p.pickNumber) || null,
        r: String(p.pickRound ?? r.round),
        rl: ROUND_KO[String(p.pickRound ?? r.round)] || null,
        rp: Number(p.roundPickNumber) || null,
        t: AB[p.team?.id] || p.team?.name || "",
        name: p.person.fullName,
        pos: p.person.primaryPosition?.abbreviation || "",
        bt: [p.person.batSide?.code, p.person.pitchHand?.code].filter(Boolean).join("/"),
        born: p.person.birthDate || null,
        school: school.name || "",
        cls: school.schoolClass || "",
        st: [school.state, school.country && school.country !== "USA" ? school.country : ""].filter(Boolean).join(", "),
        rank: Number(p.rank) || null,
        bonus: Number(p.signingBonus) || null,
        slot: Number(p.pickValue) || null,
        id: p.person.id
      });
    }
  }
  picks.sort((a, b) => (a.n ?? 9999) - (b.n ?? 9999));
  if (picks.length < 100) throw new Error(`MLB draft ${year}: only ${picks.length} picks`);
  return {
    year,
    source: `${SA}/draft/${year}`,
    sourceLabel: "MLB Stats API · Draft",
    rankLabel: "MLB Pipeline 드래프트 유망주 순위(지명 전)",
    picks
  };
}
