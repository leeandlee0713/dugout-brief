// Deterministic, auditable high-school ratings and competition splits.
import { thirds } from './lib.mjs';

export const isWeekend = name => /주말리그/.test(name || '') && !/왕중왕전/.test(name || '');
const normalize = s => String(s || '').replace(/\s+/g, '').trim();
const valid = g => g && g.a && g.b && normalize(g.a) !== normalize(g.b) && /^\d{4}\.\d{2}\.\d{2}$/.test(g.d) && Number.isInteger(g.as) && Number.isInteger(g.bs) && g.as >= 0 && g.bs >= 0;
export function rateGames(games, scope = 'all') {
  const ratings = new Map();
  const rows = Object.entries(games).filter(([,g]) => valid(g) && (scope === 'all' || isWeekend(g.t) === (scope === 'weekend')))
    .sort((a,b) => a[1].d.localeCompare(b[1].d) || Number(a[0]) - Number(b[0]));
  const team = name => {
    const key = normalize(name);
    if (!ratings.has(key)) ratings.set(key, {ko:name, rating:1500, g:0,w:0,l:0,d:0,rs:0,ra:0,last:''});
    return ratings.get(key);
  };
  for (const [,g] of rows) {
    const a=team(g.a), b=team(g.b), ra=a.rating, rb=b.rating;
    const expected=1/(1+10**((rb-ra)/400));
    const score=g.as>g.bs ? 1 : g.as<g.bs ? 0 : .5;
    const winnerDiff=score===1 ? ra-rb : rb-ra;
    const margin=Math.abs(g.as-g.bs);
    const factor=margin ? Math.max(.6,Math.log(margin+1)*2.2/Math.max(.5,2.2+.001*winnerDiff)) : .6;
    const stage=/^(?:결승|준결승|8강)/.test(g.r||'') ? 1.25 : 1;
    const delta=24*stage*factor*(score-expected);
    a.rating+=delta; b.rating-=delta;
    for (const [t,s,rs,against] of [[a,score,g.as,g.bs],[b,1-score,g.bs,g.as]]) {
      t.g++; t[s===1?'w':s===0?'l':'d']++; t.rs+=rs; t.ra+=against; t.last=g.d;
    }
  }
  return [...ratings.values()].sort((a,b)=>b.rating-a.rating||b.w-a.w||a.ko.localeCompare(b.ko,'ko'))
    .map((r,i)=>({...r,rank:i+1,elo:Math.round(r.rating),provisional:r.g<5}));
}

export function analyzeHS(cache, meta) {
  const games=cache.games||{}, byName=new Map((meta.hsTeams||[]).map(t=>[normalize(t.ko),{...t}]));
  const competitions=Object.entries(cache.t||{}).filter(([,t])=>t.season===meta.season);
  for (const [,t] of competitions) for (const row of t.team||[]) {
    const name=row.team.replace(/^\d+/, '').trim();
    if(row.club&&!byName.has(normalize(name))) byName.set(normalize(name),{ab:'H'+row.club,ko:name,color:'#315d47'});
  }
  const regions={};
  const weekend=competitions.filter(([,t])=>isWeekend(t.name)).map(([id,t])=>{
    const m=t.name.match(/주말리그\s*(전반기|후반기)\s*\(([^)]+)\)/);
    if(!m) return null;
    const rows=(t.team||[]).map((r,i)=>{
      const ko=r.team.replace(/^\d+/, '').trim(), ab=r.club?'H'+r.club:'';
      (regions[normalize(ko)] ||= new Set()).add(m[2]);
      return {rank:i+1,ko,ab,g:Number(r.rec['경기수'])||0,w:Number(r.rec['승'])||0,l:Number(r.rec['패'])||0,d:Number(r.rec['무'])||0};
    });
    return {id,name:t.name,half:m[1],region:m[2],rows,source:`https://www.korea-baseball.com/record/record/league_record?kind_cd=31&season=${meta.season}&lig_idx=${id}&record_type=1`};
  }).filter(Boolean);
  const scopes={};
  for(const scope of ['all','national','weekend']) scopes[scope]=rateGames(games,scope).map(r=>({...r,ab:byName.get(normalize(r.ko))?.ab||'',regions:[...(regions[normalize(r.ko)]||[])]}));
  for(const r of scopes.all) {
    const t=byName.get(normalize(r.ko));
    if(t) Object.assign(t,{elo:r.elo,g:r.g,w:r.w,l:r.l,d:r.d,rs:r.rs,ra:r.ra,regions:r.regions});
  }
  const groups={};
  for(const [id,g] of Object.entries(games)) if(valid(g)&&!isWeekend(g.t)) (groups[g.t]||=[]).push({...g,id});
  const national=Object.entries(groups).map(([name,gs])=>{
    const final=gs.find(g=>/^결승(?:전)?$/.test(g.r||'')&&g.as!==g.bs);
    const lose=g=>g.as>g.bs?g.b:g.a, win=g=>g.as>g.bs?g.a:g.b;
    const dates=gs.map(g=>g.d).sort();
    const ids=competitions.filter(([,t])=>t.name===name).sort((a,b)=>(b[1].team?.length||0)-(a[1].team?.length||0));
    return {name,id:ids[0]?.[0]||'',champ:final?win(final):'',runner:final?lose(final):'',semis:[...new Set(gs.filter(g=>/^준결승/.test(g.r)&&g.as!==g.bs).map(lose))],games:gs.length,from:dates[0],to:dates.at(-1),finalScore:final?`${Math.max(final.as,final.bs)}–${Math.min(final.as,final.bs)}`:'',finalId:final?.id||''};
  }).sort((a,b)=>b.to.localeCompare(a.to));
  const details={};
  const bucket=(id,club)=>details['hs-'+id]||=( {club:club?'H'+club:'',grade:cache.roster?.[club]?.players?.[id]?.grade||null,position:cache.roster?.[club]?.players?.[id]?.pos||'',splits:{}} );
  for(const [id,t] of competitions) {
    for(const [role,rows] of [['h',t.hit||[]],['p',t.pit||[]]]) for(const r of rows) {
      if(!r.person)continue;
      const d=bucket(r.person,r.club), kind=isWeekend(t.name)?'weekend':'national';
      const s=(d.splits[kind]||={h:{},p:{}})[role];
      for(const [key,val] of Object.entries(r.rec)) {
        if(key==='이닝') s.IP=(s.IP||0)+thirds(val);
        else s[key]=(s[key]||0)+(Number(String(val).replaceAll(',',''))||0);
      }
    }
  }
  const allGames=Object.entries(games).filter(([,g])=>valid(g)).map(([id,g])=>({id,...g,scope:isWeekend(g.t)?'weekend':'national'})).sort((a,b)=>a.d.localeCompare(b.d)||Number(a.id)-Number(b.id));
  return {teams:[...byName.values()],scopes,weekend,national,details,games:allGames,coverage:{season:meta.season,games:allGames.length,nationalGames:allGames.filter(g=>g.scope==='national').length,weekendGames:allGames.filter(g=>g.scope==='weekend').length,schools:scopes.all.length,from:allGames[0]?.d,to:allGames.at(-1)?.d,invalidGames:Object.values(games).filter(g=>!valid(g)).length,source:'https://www.korea-baseball.com/game/calendar',method:'Elo v1 · 시작 1500 · K=24 · 점수 차 로그 보정 · 8강 이상 1.25배 · 날짜/경기 ID 순'}};
}
