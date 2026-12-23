import test from 'node:test';
import assert from 'node:assert/strict';
import {candidates,blockedIds,createPeArchive} from '../web/quiz-pe-archive.mjs';
const [id,b,c,d,e,f]=candidates,sub='politics-economics',r=(n,k)=>({attempts:n,correct:k,lastCorrect:true}),store=(dict={})=>({get length(){return Object.keys(dict).length},key:i=>Object.keys(dict)[i],getItem:k=>dict[k]??null});
test('curated grouped projection retains remote, alias, recovered, round and parent misses; no destructive mutations',async()=>{
 const orig=[{id:'sec',questions:[{id},{id:b},{id:c,historyAliases:['old']},{id:d,splitParentId:'parent'},{id:e},{id:f},{id:'ordinary',importance:'C'}]}],p=new Map([[sub,orig]]),a=new Map(),t=new Map([[sub,orig]]),arch=new Set(['previous']);
 const storage=store({'review-test-app:recovered-answers:v1:device':JSON.stringify({parent:r(3,2)})});
 const snap={version:1,paper:{results:{old:r(1,0)}},devices:{phone:{[b]:r(12,11),[e]:{...r(3,3),review:{marked:true}}}}};
 const ctrl=createPeArchive({storage,rounds:async()=>new Set([f]),online:()=>true});ctrl.bind(p,t,a,arch,()=>{});
 assert.equal(p.get(sub)[0].questions.length,7);
 await ctrl.sync(snap);assert.deepEqual([...arch],['previous',id]);assert.deepEqual(a.get(sub)[0].questions.map(q=>q.id),[id]);assert.equal(t.get(sub)[0].questions.length,6);
 await ctrl.sync(null);assert.equal(p.get(sub)[0].questions.length,7);assert.deepEqual([...arch],['previous']);assert.equal(orig[0].questions.length,7);
});
test('invalid counters or malformed history never count as safely correct',()=>{assert.throws(()=>blockedIds({},store()));assert(blockedIds({version:1,paper:{results:{}},devices:{pc:{[id]:{attempts:3,correct:9}}}},store()).has(id))});
test('stale asynchronous snapshot cannot hide after disconnect',async()=>{let done;const ctrl=createPeArchive({storage:store(),rounds:()=>new Promise(r=>done=r),online:()=>true});const p=new Map([[sub,[{id:'s',questions:[{id}]}]]]);ctrl.bind(p,new Map(),new Map(),new Set(),()=>{});const waiting=ctrl.sync({version:1,paper:{results:{}},devices:{}});await ctrl.sync(null);done(new Set());await waiting;assert.equal(p.get(sub)[0].questions[0].id,id)});
