// Published KBO profile fields. Financial values are never inferred from a roster.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {D, getText, strip, TODAY, SEASON, sleep} from './lib.mjs';

const fields={Name:'name',Birthday:'생년월일',Position:'포지션',HeightWeight:'신장/체중',Career:'경력',Draft:'지명순위',JoinInfo:'입단',BackNo:'등번호',Salary:'salary'};
export function parseProfile(html, expectedName) {
 const out={};
 for(const [suffix,key] of Object.entries(fields)) {
  const m=html.match(new RegExp('<span[^>]+id="[^"]*playerProfile_lbl'+suffix+'"[^>]*>([\\s\\S]*?)<\\/span>','i'));
  if(m)out[key]=strip(m[1]);
 }
 if(!out.name || out.name!==expectedName)throw new Error('Profile identity mismatch: '+expectedName);
 return out;
}

export async function updateProfileMeta() {
 const file=D('profile_meta.json');
 const prev=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
 const players=new Map();
 for(const role of ['hit','pit'])for(const line of fs.readFileSync(D('kbo_'+role+'.txt'),'utf8').trim().split('\n')) {
  const [id,name]=line.split('|');if(/^\d+$/.test(id)&&!players.has(id))players.set(id,{id,name,role});
 }
 const queue=[...players.values()], entries={};let next=0, failures=0;
 await Promise.all(Array.from({length:4},async()=>{
  while(next<queue.length){
   const p=queue[next++],key='kbo-'+p.id;
   if(prev.season===SEASON&&prev.players?.[key]?.checked===TODAY){entries[key]=prev.players[key];continue;}
   const url='https://www.koreabaseball.com/Record/Player/'+(p.role==='hit'?'HitterDetail':'PitcherDetail')+'/Basic.aspx?playerId='+p.id;
   try {
    const {text}=await getText(url,{signal:AbortSignal.timeout(25000)},2);
    const data=parseProfile(text,p.name);
    const salary=/^[\d,]+(?:\.\d+)?\s*(만원|원|달러|엔)$/.test(data.salary||'')?data.salary:null;
    delete data.salary;
    entries[key]={bio:data,salary,source:url,checked:TODAY};
   } catch(e) {
    failures++; if(prev.season===SEASON&&prev.players?.[key])entries[key]=prev.players[key];
    console.error(key,e.message);
   }
   if(next%40===0)console.log('profiles',next+'/'+queue.length);
   await sleep(100);
  }
 }));
 if(Object.keys(entries).length<queue.length*.8)throw new Error('Too few verified KBO profiles');
 const result={season:SEASON,checked:TODAY,players:Object.fromEntries(Object.entries(entries).sort(([a],[b])=>a.localeCompare(b)))};
 console.log(JSON.stringify({profiles:Object.keys(entries).length,salaries:Object.values(entries).filter(x=>x.salary).length,failures}));
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)fs.writeFileSync(D('profile_meta.json'),JSON.stringify(await updateProfileMeta()));
