import test from 'node:test';import assert from 'node:assert/strict';
import {TYPE,examCredits} from '../web/quiz-exam-credit.mjs';
const ids=['tw26-9-2b-demo-1','tw26-9-2b-demo-2'];
const bank={sections:[{questions:ids.map(id=>({id}))}]};
const storage=()=>{const m=new Map();return {key:i=>[...m.keys()][i],get length(){return m.size},getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)}};
test('only a deliberate valid file is imported; repeats do not add attempts or mutate raw history',()=>{
 const st=storage(),c=examCredits(bank,st),q={id:ids[0]},raw=Object.freeze({attempts:2,correct:1,lastCorrect:false,review:{marked:true},lastAt:10,days:{a:[2,1,20]}});
 assert.equal(c.count(q,raw),raw);
 assert.throws(()=>c.importFile({type:TYPE,confirmedIds:[ids[0],'unknown']}));
 assert.equal(c.size,0);
 assert.equal(c.importFile({type:TYPE,confirmedIds:[q.id,q.id]}),1);
 assert.equal(c.importFile({type:TYPE,confirmedIds:[q.id]}),0);
 assert.deepEqual(examCredits(bank,st).count(q,raw),{...raw,attempts:3,correct:2});
 assert.deepEqual(c.count(q,{attempts:0,correct:0,lastCorrect:null}),{attempts:1,correct:1,lastCorrect:true});
});
test('encrypted snapshot unions across devices without changing devices, paper, comments or other fields',()=>{
 const a=examCredits(bank,storage()),b=examCredits(bank,storage()),snap={devices:{},paper:{},questionComments:{z:7}};
 a.importFile({type:TYPE,confirmedIds:[ids[0]]});b.importFile({type:TYPE,confirmedIds:[ids[1]]});
 assert.equal(a.merge(snap),true);assert.equal(b.merge(snap),true);assert.equal(a.merge(snap),false);assert.equal(a.size,2);
 assert.equal(b.merge(snap),false);assert.deepEqual(snap,{devices:{},paper:{},questionComments:{z:7},personalExamCorrectV1:ids});
});

const V2='english-testzemi-exam-correct-v2';
const revision=(confirmedIds,withdrawnIds=ids.filter(id=>!confirmedIds.includes(id)))=>({type:V2,revision:2,confirmedIds,withdrawnIds});
test('second edition atomically supersedes stale v1 credits while retaining old local records and paper only',()=>{
 const st=storage(),c=examCredits(bank,st),raw=Object.freeze({attempts:7,correct:3,lastCorrect:false,days:{a:[7,3,70]}});
 c.importFile({type:TYPE,confirmedIds:ids});const oldKeys=Array.from({length:st.length},(_,i)=>st.key(i));
 assert.equal(c.importFile(revision([ids[1]])),0);assert.equal(c.revision,2);assert.equal(c.size,1);
 assert.equal(st.length,3);assert.ok(oldKeys.every(k=>st.getItem(k)==='1'));
 assert.equal(c.count({id:ids[0]},raw),raw);assert.deepEqual(c.count({id:ids[1]},raw),{...raw,attempts:8,correct:4});
 assert.equal(c.importFile({type:TYPE,confirmedIds:[ids[0]]}),0);assert.equal(c.size,1);
 const again=examCredits(bank,st);assert.equal(again.revision,2);assert.equal(again.size,1);
 assert.throws(()=>again.importFile(revision([ids[0]])),/一致しません/);assert.equal(again.size,1);
 assert.throws(()=>again.importFile(revision(['unknown'])));
});
test('canonical second edition synchronizes without changing independent snapshot data or resurrecting stale v1',()=>{
 const a=examCredits(bank,storage()),b=examCredits(bank,storage()),old=examCredits(bank,storage());
 const independent={devices:{other:{demo:{attempts:2,correct:1}}},paper:{id:'old'},questionComments:{z:7}};
 const snap=structuredClone(independent);
 a.importFile(revision([ids[1],ids[1]]));b.importFile({type:TYPE,confirmedIds:ids});
 assert.equal(a.merge(snap),true);assert.equal(b.merge(snap),true);assert.equal(b.size,1);
 old.importFile({type:TYPE,confirmedIds:[ids[0]]});assert.equal(old.merge(snap),false);assert.equal(old.revision,2);
 snap.personalExamCorrectV1=ids;assert.equal(a.merge(snap),false);assert.equal(b.merge(snap),false);assert.equal(b.size,1);
 assert.deepEqual(snap,{...independent,personalExamCorrectV2:{revision:2,confirmedIds:[ids[1]],withdrawnIds:[ids[0]]},personalExamCorrectV1:ids});
 const c=examCredits(bank,storage());c.importFile(revision([ids[0]]));const before=structuredClone(snap);
 assert.throws(()=>c.merge(snap),/一致しません/);assert.deepEqual(snap,before);assert.equal(c.size,1);
 const corrupt=structuredClone(snap);corrupt.personalExamCorrectV2.revision=3;
 assert.throws(()=>b.merge(corrupt));assert.equal(b.size,1);
});
test('failed authoritative write is atomic; existing paper credits stay unchanged',()=>{
 const st=storage(),c=examCredits(bank,st);c.importFile({type:TYPE,confirmedIds:ids});const old=st.setItem;
 st.setItem=(k,v)=>{if(k.endsWith(':v2'))throw Error('quota');return old(k,v)};
 assert.throws(()=>c.importFile(revision([ids[1]])),/quota/);assert.equal(c.revision,1);assert.equal(c.size,2);
});

test('unrelated v1 additions survive correction, including later additions and remote unions',()=>{
 const extra='tw26-9-2b-demo-3',larger={sections:[{questions:[...ids,extra].map(id=>({id}))}]};
 const a=examCredits(larger,storage()),b=examCredits(larger,storage());
 a.importFile({type:TYPE,confirmedIds:[ids[0],extra]});
 a.importFile(revision([ids[1]],[ids[0]]));assert.equal(a.size,2);
 const snapshot={};assert.equal(a.merge(snapshot),true);
 b.importFile({type:TYPE,confirmedIds:[ids[0],extra]});assert.equal(b.merge(snapshot),false);assert.equal(b.size,2);
 assert.equal(b.count({id:extra},{attempts:0,correct:0}).correct,1);
 assert.equal(b.count({id:ids[0]},{attempts:0,correct:0}).correct,0);
 assert.throws(()=>examCredits(larger,storage()).importFile(revision([ids[0]],[ids[0]])));
 const c=examCredits(larger,storage());c.importFile(revision([ids[1]],[ids[0]]));
 assert.equal(c.importFile({type:TYPE,confirmedIds:[extra,ids[0]]}),1);assert.equal(c.size,2);
});
