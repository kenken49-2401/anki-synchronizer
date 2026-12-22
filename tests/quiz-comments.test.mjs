import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mergeSnapshot} from '../web/quiz-comments.mjs';
const key='review-test-app:question-comment:v1:';
function client(previous={}) { const m=new Map(Object.entries(previous)); globalThis.localStorage={get length(){return m.size}, key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};globalThis.window=new EventTarget(); return m; }
test('two devices merge disjoint edits, stable tie-break, deletion wins older edits, scores unchanged',()=>{
 const entry=(text,at,revision)=>({text,at,revision}); const a=entry('A',5,'aa'),b=entry('B',7,'bb');
 const snapshot={paper:{results:{}},devices:{x:{q:{attempts:4}}},questionComments:{q2:b}};
 const m=client({[key+'q1']:JSON.stringify(a)});assert.equal(mergeSnapshot(snapshot),true);
 assert.deepEqual(JSON.parse(m.get(key+'q2')),b);assert.equal(mergeSnapshot(snapshot),false);
 const del=entry('',9,'del');client({[key+'q1']:JSON.stringify(del)});assert.equal(mergeSnapshot(snapshot),true);
 const stale=client({[key+'q1']:JSON.stringify(a)});assert.equal(mergeSnapshot(snapshot),false);
 assert.equal(JSON.parse(stale.get(key+'q1')).text,'');assert.equal(snapshot.devices.x.q.attempts,4);
});
