// Editorial IDs only. The kept counterpart still teaches each diagram-reading skill.
const group = (stem, numbers) => [...numbers].map(i=>'s-center-seikei-'+stem+'-tf-'+i);
export const candidates = new Set([
 ...group('2020-main-q23','24'), // historical corporate funding shares; retain 1/3 for concepts
 ...group('2015-main-q29','3'), // one dated revenue-vs-GDP claim, not a property of multinationals
 ...group('2017-main-q24','234'), // multiple applications of the same opinion-poll graph; keep 1
 ...group('2015-follow-q23','23'), // retain direct/indirect finance contrast instead of dated level/rank
 ...group('2016-follow-q17','24'), // duplicate 1985/2010 tax-share readings; keep comparative item 1
 ...group('2017-main-q12','34'), // historical double ranks, redistribution relationship already covered
 ...group('2015-follow-q6','234'), // four numerical alternatives to the same dated Japan-share question
 ...group('2017-follow-q17','234'), // trade round dates crossed with dated self-sufficiency lines; keep 1
 ...group('2014-follow-q11','12'), // broad readings of same historical chart; keep slope/change comparison
]);
const subject='politics-economics', label='演習優先度を下げた問題（政経）', prefix='review-test-app:';
const obj=x=>!!x && typeof x==='object'&&!Array.isArray(x);
const valid=n=>Number.isSafeInteger(n)&&n>=0;
function keys(q){const out=new Set();function add(x){if(!x)return;for(const id of [x.id,x.splitParentId,x.choicePractice?.id,...x.historyAliases??[],...x.comboSourceIds??[]])if(id)out.add(id);for(const v of x.inheritedQuestions??[])add(v)}add(q);return out;}
export function blockedIds(snap,storage,roundIds=[]){
 if(snap?.version!==1||!obj(snap.paper?.results)||!obj(snap.devices))throw Error('unknown history');
 const blocked=new Set(roundIds);
 function watch(dict){if(!obj(dict))throw Error('unreadable history');for(const [id,e] of Object.entries(dict)){
  if(id.startsWith('__'))continue;
  if(!obj(e)||!valid(e.correct)||!valid(e.attempts)||e.attempts<e.correct||e.attempts>e.correct||e.lastCorrect===false||e.review?.marked||
     Object.values(e.days??{}).some(d=>!Array.isArray(d)||d[1]<d[0]))blocked.add(id);
 }}
 watch(snap.paper.results);for(const d of Object.values(snap.devices))watch(d);
 watch(JSON.parse(storage.getItem(prefix+'history:v1')??'{}'));
 for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(prefix+'recovered-answers:v1:'))watch(JSON.parse(storage.getItem(k)))}
 return blocked;
}
async function roundWrongs(){
 const db=await new Promise((ok,bad)=>{const r=indexedDB.open(prefix+'practice-results:v1',1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('index',{keyPath:'id'}).createIndex('date','endedAt');d.createObjectStore('details',{keyPath:'id'})};r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error)});
 try{return await new Promise((ok,bad)=>{const result=new Set(),tx=db.transaction('details'),r=tx.objectStore('details').openCursor();
 tx.onerror=tx.onabort=()=>bad(tx.error);r.onsuccess=()=>{const c=r.result;if(!c){ok(result);return}
 try{for(const item of c.value.items){if((item.outcome===false||item.review)&&item.question?.id)for(const id of keys(item.question))result.add(id)}c.continue()}catch(e){bad(e)}}})}finally{db.close()}
}
export function createPeArchive({storage,rounds=roundWrongs,online=()=>navigator.onLine}={}){
 let bound,gen=0,last='',latest=null,wrongs=null,observed=null;
 function refresh(){if(!bound)return;const {p,t,a,arch,onChanged,ps,ts,as}=bound;
 let hidden=new Set();try{if(latest&&wrongs&&online()){
  const blocked=blockedIds(latest,storage??globalThis.localStorage,wrongs);
  for(const s of ps)for(const q of s.questions)if(candidates.has(q.id)&&![...keys(q)].some(id=>blocked.has(id)))hidden.add(q.id);
 }}catch{hidden.clear()}
 const sig=[...hidden].sort().join('|');if(last===sig)return;
 for(const id of bound.hidden)if(!bound.originalIds.has(id))arch.delete(id);
 for(const id of hidden)arch.add(id);
 const filter=ss=>ss.map(s=>({...s,questions:s.questions.filter(q=>!hidden.has(q.id))})).filter(s=>s.questions.length);
 p.set(subject,filter(ps));if(ts)t.set(subject,filter(ts));
 const moved=ps.flatMap(s=>{const questions=s.questions.filter(q=>hidden.has(q.id));return questions.length?[{...s,id:s.id+'-pe-archive',collection:label,questions}]:[]});
 a.set(subject,[...as,...moved]);bound.hidden=hidden;last=sig;onChanged?.();
 }
 function bind(p,t,a,arch,onChanged){bound={p,t,a,arch,onChanged,ps:p.get(subject)??[],ts:t.get(subject),as:a.get(subject)??[],originalIds:new Set(arch),hidden:new Set()};last='';refresh()}
 async function sync(snapshot=observed){observed=null;const n=++gen;latest=null;wrongs=null;
 if(!snapshot){refresh();return}try{const ids=await rounds();if(n!==gen)return;latest=snapshot;wrongs=ids}catch{}refresh()}
 if(typeof window!=='undefined'){window.addEventListener('offline',()=>sync(null));document.addEventListener('practice-round-sync',e=>{if(latest&&e.detail?.listChanged)void sync(latest)});window.addEventListener('storage',e=>{if(!e.key||e.key.startsWith(prefix))sync(null)})}
 return {bind,sync,refresh,observe(snapshot){observed=snapshot}};
}
