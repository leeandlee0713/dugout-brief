// MLB 선수 한국어 표기를 위키데이터 한국어 표제와 대조한다.
// - data/mlb_hit.txt·mlb_pit.txt의 영문 이름을 읽고
// - 위키데이터에서 MLB 선수 ID(P3541)가 있고 한국어 표제가 있는 항목을 받아 영문 표제로 맞춘다.
// - 같은 영문 이름이 여러 명이면(동명이인) 표제가 모두 같을 때만 쓴다.
// 결과: data/names_mlb.json 의 players[영문].wikidata (+ 새 선수는 항목 추가)
import fs from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const read = f => fs.readFile(new URL(f, root), 'utf8');
const norm = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const names = new Set();
for (const f of ['data/mlb_hit.txt', 'data/mlb_pit.txt']) {
  (await read(f)).trim().split(/\r?\n/).slice(1).forEach(l => { const n = l.split('|')[0]; if (n) names.add(n); });
}
const file = JSON.parse(await read('data/names_mlb.json'));
file.players ||= {};

const q = `SELECT ?en ?ko WHERE { ?item wdt:P3541 ?id . ?item rdfs:label ?ko . FILTER(LANG(?ko)="ko") ?item rdfs:label ?en . FILTER(LANG(?en)="en") }`;
const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), {
  headers: { 'user-agent': 'dugout-brief/1.0 (https://github.com/leeandlee0713/dugout-brief)', accept: 'application/sparql-results+json' },
  signal: AbortSignal.timeout(120000),
});
if (!r.ok) throw new Error('wikidata ' + r.status);
const rows = (await r.json()).results.bindings;
const byEn = new Map();
for (const b of rows) {
  const k = norm(b.en.value);
  if (!byEn.has(k)) byEn.set(k, new Set());
  byEn.get(k).add(b.ko.value.replace(/\s*\(.*?\)\s*$/, '').trim());
}
let hit = 0, ambiguous = 0, added = 0;
for (const n of names) {
  const e = file.players[n] ||= (added++, {});
  const s = byEn.get(norm(n));
  if (!s) { delete e.wikidata; continue; }
  if (s.size > 1) { ambiguous++; delete e.wikidata; continue; }
  e.wikidata = [...s][0];
  hit++;
}
file.checked = new Date().toISOString();
file.coverage = { players: names.size, wikidata: hit, ambiguous, manual: [...names].filter(n => file.players[n]?.ko).length, added };
await fs.writeFile(new URL('data/names_mlb.json', root), JSON.stringify(file, null, 0).replace(/,"(?=[A-Z])/g, ',\n"') + '\n');
console.log(JSON.stringify(file.coverage));
