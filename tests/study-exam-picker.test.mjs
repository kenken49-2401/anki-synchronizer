import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const source=readFileSync(new URL('../web/study-atlas.html',import.meta.url),'utf8');
const script=source.slice(source.indexOf('function examResultPickerSections('),source.indexOf('function renderScores('));
assert.ok(script.startsWith('function examResultPickerSections('));
const group=(key,name,date,score,kind='授業内演習')=>({key,date,items:[{name,kind,subject:'化学',examFormat:'secondary',score,max:60}]});
const older=group('old','演習A','2026-11-19',29);
const recent=group('recent','化学の授業内演習','2026-11-26',38);
const mock=group('mock','模試A','2026-12-01',35,'模試');
const runtime=new Function('select','quick','calls',`
const data={scores:[]},$=s=>s==='#examSelect'?select:quick,document={createElement:tag=>({tag,children:[],append(x){this.children.push(x)}})};
const el=(tag,text)=>({tag,text}),complete=x=>x.scoreComplete!==false;
let exams=[];
const examResultsForView=()=>exams,isSecondaryChemistryExercise=r=>r.kind==='授業内演習'&&r.subject==='化学'&&r.examFormat==='secondary';
const renderExamResults=x=>calls.push(x);
${script}
return {populate(next){exams=next;renderExamPicker(false)},examResultPickerLabel};`);

test('chemistry has a labeled group, latest shortcut and an independent selection',()=>{
 const select={value:'mock',children:[],replaceChildren(){this.children=[];this.value=''},append(v){this.children.push(v)}};
 select.value='mock';
 const quick={setAttribute(k,v){this[k]=v}}, calls=[];
 const ui=runtime(select,quick,calls);
 ui.populate([mock,recent,older]);
 assert.equal(select.value,'mock');
 assert.deepEqual(select.children.map(g=>g.label),['化学の授業内演習','そのほかの試験・演習']);
 assert.deepEqual(select.children[0].children.map(o=>o.value),['recent','old']);
 assert.match(quick.textContent,/最新の化学演習を表示：2026-11-26 38\/60点/);
 assert.equal(quick['aria-pressed'],'false');
 quick.onclick();
 assert.equal(select.value,'recent');
 assert.equal(quick['aria-pressed'],'true');
 assert.deepEqual(calls.at(-1),recent.items);
 select.value='old';select.onchange();
 assert.deepEqual(calls.at(-1),older.items);
 ui.populate([mock]);
 assert.equal(quick.hidden,true);
 assert.equal(quick.onclick,null);
 assert.equal(select.value,'mock');
 assert.deepEqual(calls.at(-1),mock.items);
});
