import test from 'node:test';
import assert from 'node:assert/strict';
import {importPassword,encryptData,decryptData} from '../web/vault.mjs';
import {makeBackup,receiveBackup,mergeRecovered} from '../web/quiz-sync-help.mjs';
class Store {
  map=new Map();get length(){return this.map.size;}key(i){return [...this.map.keys()][i];}
  getItem(k){return this.map.get(k)??null;}setItem(k,v){this.map.set(k,String(v));}
}
const src='d183448c-7ba9-42b3-96fa-085e767da9ce',dst='6040313e-9ffa-41a5-99e7-3453015d1749',d='review-test-app:device:v1',h='review-test-app:history:v1',c='review-test-app:remote-history:v1';
const e=(attempts,correct,at=123)=>({attempts,correct,lastCorrect:correct>0,lastAt:at});
test('transfers only source device records, conservatively holds ambiguous paper baselines, reconciles by source not sum',async()=>{
 globalThis.localStorage=new Store();
 const key=await importPassword('synthetic-test-password-only'),wrong=await importPassword('other-synthetic-test-pass');
 localStorage.setItem(d,src);
 localStorage.setItem(h,JSON.stringify({__paperImports:['p'],q:{...e(3,2),review:{marked:true,at:18},days:{'2026-12-10':[2,1,100]}},__note:'not exported'}));
 localStorage.setItem('review-test-app:github-session:v1','NEVER_INCLUDE_SESSION');localStorage.setItem('other','NEVER_INCLUDE');
 const pkg=await makeBackup(key),plain=await decryptData(pkg,key);
 assert.deepEqual(Object.keys(plain).sort(),['source','records','format'].sort());assert(!JSON.stringify(plain).includes('NEVER_INCLUDE'));assert(!JSON.stringify(plain).includes('__note'));
 localStorage=new Store();localStorage.setItem(d,dst);localStorage.setItem(h,JSON.stringify({mine:e(1,1)}));
 await assert.rejects(receiveBackup(pkg,wrong));assert.equal(localStorage.length,2);
 assert.deepEqual(await receiveBackup(pkg,key),{shown:false});assert.equal(localStorage.getItem(c),null);
 const hist={version:1,paper:{id:'p',results:{q:e(1,1)}},devices:{[src]:{q:e(1,1,99)},[dst]:{mine:e(1,1)}}};
 assert(mergeRecovered(hist));assert.equal(hist.devices[src].q.attempts,2);assert.equal(hist.devices[src].q.correct,1);assert.equal(hist.devices[src].q.review.at,18);assert.deepEqual({...hist.devices[src].q.days},{'2026-12-10':[2,1,100]});
 assert(!mergeRecovered(hist));assert.equal(hist.devices[dst].mine.attempts,1);
 hist.devices[src].q={...hist.devices[src].q,...e(4,2,155)};assert(!mergeRecovered(hist));assert.equal(hist.devices[src].q.attempts,4);
 const malformed=await encryptData({...plain,records:{q:e(1,2)}},key);await assert.rejects(receiveBackup(malformed,key));
 const incompatible=await encryptData({...plain,records:{q:e(3,2)}},key);await assert.rejects(receiveBackup(incompatible,key));
 assert.deepEqual(JSON.parse(localStorage.getItem(h)),{mine:e(1,1)});assert.equal(localStorage.getItem(d),dst);
});

