// Offline regression checks for ratings, published data, and actual app render functions.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {analyzeHS,rateGames} from './hs-analysis.mjs';
import {parseProfile} from './profile-meta.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=f=>fs.readFileSync(root+f,'utf8');
const json=f=>JSON.parse(read(f));
const html=read('index.html');
let script=html.split('<script>')[1].split('</script>')[0];
script=script.slice(0,script.lastIndexOf('boot();'))+'globalThis.app={db,state,build,FILES,renderHome,renderCompare,similarPlayers,renderLeague,renderTeam,renderPlayer,renderGlossary,allStarTeams,oneLine,writtenIntro,hsStandings,seasonCards,topText,cellValue,cellHTML,profileData,moneyText,entryText,introTitle};\n}';
const context=vm.createContext({console,URL,Intl,setTimeout,clearTimeout,document:{addEventListener(){},querySelector(){return {addEventListener(){}}}},window:{addEventListener(){}},localStorage:{getItem(){return null}},location:{hash:''}});
vm.runInContext(script,context);
const a=context.app,data={};
for(const f of a.FILES){if(fs.existsSync(root+'data/'+f))data[f]=f.endsWith('.json')?json('data/'+f):read('data/'+f);}
a.build(data);assert.equal(a.db.issues.length,0,JSON.stringify(a.db.issues));
for(const l of ['kbo','mlb','npb'])a.db.careers[l]=json('data/careers_'+l+'.json');
const cache=json('scripts/hs_cache.json'),meta=data['meta.json'],analysis=analyzeHS(cache,meta);
assert.deepEqual(analysis.coverage,meta.hsCoverage);
assert.deepEqual(analysis.games,data['hs_games.json']);
assert.deepEqual(analysis.details,data['hs_details.json']);
assert.deepEqual(analysis.scopes,meta.hsEloScopes);
assert.equal(analysis.coverage.invalidGames,0);
assert.equal(analysis.coverage.games,analysis.coverage.nationalGames+analysis.coverage.weekendGames);
assert.equal(analysis.coverage.schools,a.db.teams.hs.length);
for(const [scope,rows] of Object.entries(analysis.scopes)){
 assert.ok(Math.abs(rows.reduce((s,t)=>s+t.rating,0)-1500*rows.length)<1e-7,'zero sum '+scope);
 assert.ok(rows.every(r=>Number.isFinite(r.rating)&&r.g===r.w+r.l+r.d&&r.ab));
 assert.equal(rows.reduce((s,r)=>s+r.rs,0),rows.reduce((s,r)=>s+r.ra,0));
 assert.deepEqual(rateGames(Object.fromEntries(Object.entries(cache.games).reverse()),scope),rateGames(cache.games,scope),'stable order');
}
const base={a:'A',b:'B',as:3,bs:1,d:'2026.01.01',t:'전국대회',r:'1회전'};
const win=rateGames({1:base});assert.equal(win[0].ko,'A');assert.ok(win[0].rating>1500);
assert.equal(rateGames({1:{...base,as:1,bs:1}}).find(t=>t.ko==='A').rating,1500);
assert.equal(rateGames({1:{...base,as:-1}}).length,0);
assert.equal(rateGames({1:{...base,t:'고교야구 주말리그'}},'national').length,0);
const mismatch=[];
for(const p of a.db.players.filter(p=>p.league==='hs')){
 const d=a.db.hsDetails[p.id];assert.ok(d,'missing HS split '+p.id);
 const sum=(role,key)=>Object.values(d.splits).reduce((s,v)=>s+(v[role]?.[key]||0),0);
 for(const [key,raw] of [['PA','타석'],['H','총안타'],['HR','홈런'],['RBI','타점']])if(p.h&&p.h[key]!==sum('h',raw))mismatch.push([p.id,key,p.h[key],sum('h',raw)]);
 for(const [key,raw] of [['G','경기수'],['SO','탈삼진'],['W','승'],['L','패']])if(p.p&&p.p[key]!==sum('p',raw))mismatch.push([p.id,key,p.p[key],sum('p',raw)]);
 if(p.p)assert.equal(p.p.outs,Math.round(sum('p','IP')*3));
 for(const key of ['GS','SV','HLD'])assert.equal(a.cellValue(p,key),null,'unavailable HS stat '+key);
 assert.ok(a.cellHTML(p,'age').includes('학년') || a.cellHTML(p,'age').includes('미상'));
}
assert.equal(mismatch.length,0,JSON.stringify(mismatch.slice(0,8)));
let routes=0;
const check=(html,label)=>{assert.ok(html.length>10,label);assert.ok(!/\b(?:undefined|NaN|Infinity)\b/.test(html),label+' invalid value');routes++;};
for(const l of ['kbo','hs','mlb','npb']){a.state.homeLeague=l;const h=a.renderHome();check(h,'home '+l);assert.ok(h.includes('class="kpis"'),'kpi '+l);}a.state.homeLeague='kbo';
{const P=a.db.players,hit=l=>P.filter(p=>p.league===l&&p.h&&!p.p),pit=l=>P.filter(p=>p.league===l&&p.p&&!p.h);
 const pairs=[[hit('kbo')[0],hit('kbo')[1]],[pit('kbo')[0],pit('mlb')[0]],[hit('hs')[0],hit('npb')[0]],[hit('kbo')[0],pit('kbo')[0]],...P.filter(p=>p.h&&p.p).slice(0,2).map(x=>[x,hit('mlb')[0]])];
 check(a.renderCompare(''),'compare empty');check(a.renderCompare(pairs[0][0].id),'compare one');check(a.renderCompare('-vs-'+pairs[0][1].id),'compare b only');
 for(const [x,y] of pairs){const h=a.renderCompare(x.id+'-vs-'+y.id);check(h,'compare '+x.id+' '+y.id);}
 assert.ok(a.renderCompare(pairs[0][0].id+'-vs-'+pairs[0][1].id).includes('cmp-table'),'compare table');}
check(a.renderGlossary(),'glossary');
for(const l of ['kbo','hs','mlb','npb']){
 check(a.renderLeague(l),l);
 for(const mode of ['all','u24']){const squad=a.allStarTeams(l,mode).flatMap(x=>Object.values(x));assert.equal(new Set(squad.map(x=>x.id)).size,squad.length,'duplicate all star');if(mode==='u24')assert.ok(squad.every(x=>x.age<=24));}
 for(const t of a.db.teams[l])check(a.renderTeam(l,t.ab),l+t.ab);
}
for(const p of a.db.players){check(a.renderPlayer(p.id),p.id);assert.ok(a.oneLine(p,p.h?'h':'p').length>12,'empty intro '+p.id);if(p.league==='hs'&&p.p)assert.ok(!/세이브|홀드|>선발</.test(a.seasonCards(p,'p')),'invented HS pitching fields');}
for(const scope of ['all','national','weekend'])for(const region of ['all',...new Set(meta.hsWeekend.map(x=>x.region))]){a.state.hsScope=scope;a.state.hsRegion=region;check(a.hsStandings(a.db.teams.hs),scope+region);}
assert.ok(!/u21|21세 이하|80백분위/i.test(html));
assert.equal(a.topText(96),'96점 (상위 4%)');
assert.equal(a.topText(0),'0점 (상위 100%)');
assert.equal(a.topText(99.9),'100점 (상위 1%)');
assert.equal(a.moneyText('25000만원'),'2억 5천만원');
assert.equal(a.moneyText('1300000달러'),'130만 달러');
assert.equal(a.moneyText('5500만원'),'5,500만원');
assert.equal(a.moneyText('미공개'),'N/A');
assert.equal(a.entryText('22KIA'),'2022년 KIA 타이거즈');
assert.equal(a.entryText('09히어로즈'),'2009년 히어로즈');
assert.equal(a.entryText('05SK'),'2005년 SK 와이번스');
assert.equal(a.entryText('2022KIA'),'2022년 KIA 타이거즈');
for(const p of a.db.players){
 const rendered=a.renderPlayer(p.id),profile=a.profileData(p);
 assert.ok(a.introTitle(p).length>5,'missing title '+p.id);
 assert.ok(!/Gemini|자동 생성|아는 척하기 한 줄|\{[A-Za-z]+\}/i.test(rendered),'editorial residue '+p.id);
 assert.equal(profile.intro,'');
 if(profile.bio['연봉']!=='N/A')assert.ok(a.db.profileMeta.players?.[p.id]?.source||a.db.contracts.players?.['mlb:'+(p.en||p.name)]?.salary?.source);
 assert.ok(profile.bio['연봉']);assert.ok(profile.bio['계약기간']);
}
const kim=a.db.players.find(p=>p.id==='kbo-52605');
assert.equal(a.profileData(kim).bio['연봉'],'2억 5천만원');
assert.equal(a.profileData(kim).bio['계약기간'],'N/A');
const verified=a.db.profileMeta.players[kim.id];delete a.db.profileMeta.players[kim.id];
assert.equal(a.profileData(kim).bio['연봉'],'N/A','old unverified salary must not leak');
a.db.profileMeta.players[kim.id]=verified;
assert.throws(()=>parseProfile('<span id="playerProfile_lblName">다른선수</span>','김도영'),/identity mismatch/);
assert.equal(Object.keys(a.db.profileMeta.players).length,a.db.players.filter(p=>p.league==='kbo').length);
const curated=a.db.players.filter(p=>a.writtenIntro(p));assert.equal(curated.length,Object.keys(a.db.editorial.players).length,'stale editorial');
const first=curated[0],old=first.team;first.team='CHANGED';assert.equal(a.writtenIntro(first),null,'stale intro must fall back');first.team=old;
{const oh=a.db.players.find(p=>p.en==='Shohei Ohtani');assert.ok(oh&&oh.name==='오타니 쇼헤이','MLB korean name');assert.ok(a.renderPlayer(oh.id).includes('영문 이름'),'english name in bio');
 assert.ok(a.db.players.filter(p=>p.league==='mlb').every(p=>p.en&&/[가-힣]/.test(p.name)),'all mlb korean');
 let sims=0;for(const p of a.db.players.filter((_,i)=>i%7===0)){for(const role of ['h','p']){if(!p[role])continue;const r=a.similarPlayers(p,role);const ls=Object.keys(r);
  assert.deepEqual(ls,(p.league==='hs'?['hs']:[]).concat(['kbo','npb','mlb']),'sim leagues '+p.id);
  for(const l of ls){assert.ok(r[l].length<=3);for(const {x} of r[l]){assert.ok(x.id!==p.id&&x.league===l&&x[role],'sim pick '+p.id);if(p.league!=='hs')assert.ok(x.league!=='hs');sims++;}}}}
 assert.ok(sims>1000,'too few similar picks '+sims);}
for(const tm of a.db.teams.kbo.filter(x=>x.hasMeta)){const h=a.renderTeam('kbo',tm.ab);assert.ok(h.includes('시즌 총평'),'team review '+tm.ab);assert.ok(h.indexOf('프런트·코칭 수뇌부')>0&&h.indexOf('프런트·코칭 수뇌부')<h.indexOf('선발 로테이션'),'front office before rotation '+tm.ab);}
assert.ok(!a.renderTeam('mlb',a.db.teams.mlb[0].ab).includes('시즌 총평'));
{const any=a.db.players.find(p=>p.league==='kbo'&&p.h&&p.h.PA>400);const h=a.renderPlayer(any.id);assert.ok(!/>\.\d{3}</.test(h),'KBO rate format');assert.ok(!/[⅓⅔]/.test(h),'KBO innings format');}
console.log(JSON.stringify({ok:true,players:a.db.players.length,curated:curated.length,routesChecked:routes,coverage:analysis.coverage},null,2));
