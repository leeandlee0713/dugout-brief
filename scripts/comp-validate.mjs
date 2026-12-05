// 유사 선수(Dugout Comp) 검증: node scripts/comp-validate.mjs
// 1) 툴 등급 분포 2) 유형(archetype) 일치율 vs 무작위 3) 상호성 4) 대표 선수 점검
import fs from 'node:fs';import vm from 'node:vm';
const root=new URL('../',import.meta.url);const read=f=>fs.readFileSync(new URL(f,root),'utf8');
let script=read('index.html').split('<script>')[1].split('</script>')[0];
script=script.slice(0,script.lastIndexOf('boot();'))+'globalThis.app={db,build,FILES,similarPlayers,compTools,compArchetype,compPool,isStarter};\n}';
const ctx=vm.createContext({console,URL,Intl,setTimeout,clearTimeout,document:{addEventListener(){},querySelector(){return {addEventListener(){}}}},window:{addEventListener(){}},localStorage:{getItem(){return null}},location:{hash:''}});
vm.runInContext(script,ctx);const a=ctx.app,data={};
for(const f of a.FILES){try{data[f]=f.endsWith('.json')?JSON.parse(read('data/'+f)):read('data/'+f);}catch{}}
a.build(data);const P=a.db.players;
const out={};
// 1) 분포
for(const l of ['kbo','npb','mlb','hs'])for(const role of ['h','p']){
 const pool=role==='h'?a.compPool(l,'h',null):[...a.compPool(l,'p',true),...a.compPool(l,'p',false)];
 const keys=role==='h'?['hit','pow','eye','con','spd']:['stuff','cmd','prev'];
 out['dist_'+l+role]=Object.fromEntries(keys.map(k=>{const v=pool.map(p=>a.compTools(p,role)?.[k]).filter(Number.isFinite);const m=v.reduce((s,x)=>s+x,0)/v.length;return [k,Math.round(m)];}));
}
// 2) 유형 일치율 + 3) 상호성
let agree=0,total=0,rand=0,recip=0,recN=0;
const rng=(s=>()=>((s=s*16807%2147483647)/2147483647))(42);
for(const l of ['kbo','npb','mlb'])for(const role of ['h','p'])for(const sp of role==='h'?[null]:[true,false]){
 const pool=a.compPool(l,role,sp);
 for(const p of pool){
  const arch=a.compArchetype(a.compTools(p,role),role);if(/평균형/.test(arch))continue;
  const top=a.similarPlayers(p,role)[l];
  for(const c of top){total++;if(c.arch===arch)agree++;const r=pool[Math.floor(rng()*pool.length)];if(r.id!==p.id&&a.compArchetype(a.compTools(r,role),role)===arch)rand++;}
  const best=top[0]?.x;if(best){recN++;const back=a.similarPlayers(best,role)[l];if(back.some(z=>z.x.id===p.id))recip++;}
 }
}
out.archetypeAgreement=+(agree/total).toFixed(3);out.randomBaseline=+(rand/total).toFixed(3);out.reciprocityTop3=+(recip/recN).toFixed(3);
// 4) 대표 선수
const show=(en,role)=>{const p=P.find(x=>x.en===en||x.name===en);if(!p)return;const r=a.similarPlayers(p,role);const t=a.compTools(p,role);
 console.log(`\n${p.name} [${a.compArchetype(t,role)}] ${JSON.stringify(t)}`);for(const [l,v] of Object.entries(r))console.log('  '+l+': '+v.map(z=>`${z.x.name}(${z.score},${z.arch})`).join(', '));};
for(const n of ['Luis Arraez','Steven Kwan','Kyle Schwarber','Juan Soto','Chandler Simpson','Shohei Ohtani','김도영','레이예스','박해민'])show(n,'h');
for(const n of ['Tarik Skubal','Paul Skenes','Logan Webb','Mason Miller','곽빈','고영표'])show(n,'p');
console.log('\n'+JSON.stringify(out,null,1));
