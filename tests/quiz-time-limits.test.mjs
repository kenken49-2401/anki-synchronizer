import test from 'node:test';
import assert from 'node:assert/strict';
import { limitSeconds, countdown, tickLimit } from '../web/quiz-time-limits.mjs';
test('recall, reading, reconstruction, figures, algebra and booklets receive distinct finite budgets',()=>{
  const word={id:'vocab-1',kind:'translation',prompt:'subsequent'};
  const short=limitSeconds(word);
  assert.ok(short>=8 && short<=12);
  const qs=[{}, {choices:['1','2','3','4']},{chunks:['a','b','c','d']},{booklet:{id:'math-2020'},answerFields:[{},{}]}, {structure:{}}, {integral:[[200,'image']]}, {diagram:'map'}, {figure:true}, {matching:true,answerFields:[{},{}]}, {prompt:'この値を求めよ'}, {instruction:'条件英作文'}, {kind:'boolean'}, {front:'word'}, {prompt:'word',difficulty:'D'}];
  assert.ok(qs.every(q=>Number.isFinite(limitSeconds(q)) && limitSeconds(q)>=8));
  assert.ok(limitSeconds(qs[3])>60 && limitSeconds(qs[2])>short && limitSeconds(qs[5])>90);
  assert.ok(limitSeconds({kind:'boolean',prompt:'資料を踏まえて判断する。'.repeat(25)})>limitSeconds({kind:'boolean',prompt:'短文'}));
});
test('countdown formatting and elapsed time; revisits use per-position solved time; diagram shares a budget',()=>{
  const el={classList:{toggle(){}},hidden:true}, s={questions:[{kind:'translation',prompt:'car'}, {kind:'translation',prompt:'dog'}, {diagram:'D'},{diagram:'D'}],position:0,solveTime:new Map([[0,15000]])};
  globalThis.location={hash:'#quiz'};globalThis.document={getElementById:()=>el};const times=[...s.solveTime];
  tickLimit(s);assert.match(el.textContent,/時間超過/);s.position=1;tickLimit(s);assert.match(el.textContent,/残り/);
  s.position=0;tickLimit(s);assert.match(el.textContent,/時間超過/);assert.deepEqual([...s.solveTime],times);
  s.position=2;tickLimit(s);assert.match(el.textContent,/図のセット：残り 24秒/);globalThis.location.hash='#stats';tickLimit(s);assert.ok(el.hidden);
  assert.match(countdown(90,89999),/残り 1秒/);assert.match(countdown(90,90000),/時間超過/);
});

test('consecutive diagram questions share elapsed time across navigation and restored sessions', () => {
  const el = {classList: {toggle() {}}};
  globalThis.document = {getElementById: () => el};
  globalThis.location = {hash: '#quiz'};
  const questions = [{diagram:'D'}, {diagram:'D'}, {}, {diagram:'D'}];
  const solveTime = new Map([[0,9000], [3,12000]]);
  const session = {questions, position:1, solveTime};
  tickLimit(session);
  assert.equal(el.textContent, '図のセット：残り 15秒 / 24秒');
  solveTime.set(1,4000);
  session.position = 0;
  tickLimit(session);
  assert.equal(el.textContent, '図のセット：残り 11秒 / 24秒');
  tickLimit({...session, questions:structuredClone(questions), position:1, solveTime:new Map(solveTime)});
  assert.equal(el.textContent, '図のセット：残り 11秒 / 24秒');
});

test('expiry respects a manual answer, skip, reveal and focus; a restored expired group submits once', async () => {
  const output = {classList:{toggle(){}}};
  const fields = [{value:'0'}, {value:''}];
  let clicks = 0, submits = 0;
  const s = {questions:[{diagram:'A'},{diagram:'A'},{}], position:1, solveTime:new Map([[0,24000],[2,400000]]),
    answers:new Map(), revealed:new Set(), solving:{index:1}};
  globalThis.location = {hash:'#quiz'};
  const card = {querySelectorAll:()=>fields, querySelector:()=>({click(){clicks++;s.answers.set(s.position,-1);}})};
  globalThis.document = {getElementById:()=>output,querySelector:()=>card,hasFocus:()=>true,hidden:false};
  fields[0].form = {requestSubmit(){submits++;s.answers.set(0,0);s.answers.set(1,-1);}};
  tickLimit(s);tickLimit(s);await Promise.resolve();
  assert.equal(submits,1);assert.deepEqual(fields.map(f=>f.value),['0','-1']);
  s.position=2;s.solving={index:2};
  tickLimit(s);s.position=0;await Promise.resolve();
  s.position=2;tickLimit(s);s.answers.set(2,true);await Promise.resolve();
  s.answers.delete(2);s.revealed.add(2);tickLimit(s);await Promise.resolve();
  s.revealed.clear();document.hidden=true;tickLimit(s);await Promise.resolve();
  assert.equal(clicks,0);document.hidden=false;tickLimit(s);tickLimit(s);await Promise.resolve();
  assert.equal(clicks,1);
});
