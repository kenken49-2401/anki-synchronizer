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
