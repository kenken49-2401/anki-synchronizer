const fs=require('fs'),vm=require('vm'),assert=require('assert');const ctx=vm.createContext({console});vm.runInContext(fs.readFileSync(require('path').join(__dirname,'../web/study-cloud-ui.mjs'),'utf8').split('function conflictLabel(')[0],ctx);const merge=(b,l,r,c)=>JSON.parse(JSON.stringify(ctx.mergeStudyData(b,l,r,c)));let x=merge({tasks:[{id:'x',title:'A',date:'2026-01-01'}]},{tasks:[{id:'x',title:'B',date:'2026-01-01'}]},{tasks:[{id:'x',title:'A',date:'2026-02-01'}]});assert.equal(x.conflicts.length,0);assert.equal(x.data.tasks[0].title,'B');assert.equal(x.data.tasks[0].date,'2026-02-01');x=merge({tasks:[{id:'x',title:'A'}]},{tasks:[{id:'x',title:'B'}]},{tasks:[{id:'x',title:'C'}]});assert.equal(x.conflicts[0].path,'tasks[x].title');assert.equal(merge({tasks:[{id:'x',title:'A'}]},{tasks:[{id:'x',title:'B'}]},{tasks:[{id:'x',title:'C'}]},{'tasks[x].title':'remote'}).data.tasks[0].title,'C');
const rec=qs=>({id:'test',questions:qs.map((score,i)=>({name:String(i+1),score,max:20,average:null,selfscore:null,feeling:null})),score:qs.reduce((a,b)=>a+b,0),scoreComplete:true,max:40,parts:qs,average:null,averageSource:'calculated',selfscore:null,feeling:null});const b={scores:[rec([4,6])]},l={scores:[rec([5,6])]},r={scores:[rec([4,8])]};x=merge(b,l,r);assert.deepEqual(x.conflicts,[]);assert.equal(x.data.scores[0].score,13);assert.deepEqual(x.data.scores[0].parts,[5,8]);const same={scores:[rec([7,8])]};x=merge(b,l,same);assert.deepEqual(x.conflicts.map(c=>c.path),['scores[test].questions[1].score']);x=merge(b,l,same,{'scores[test].questions[1].score':'remote'});assert.equal(x.data.scores[0].score,15);assert.deepEqual(x.data.scores[0].parts,[7,8]);x=merge({tasks:[{id:'x',title:'A'}]},{tasks:[]},{tasks:[{id:'x',title:'B'}]});assert.equal(x.conflicts.length,1);x=merge({tasks:[{id:'x',title:'A'}]},{tasks:[]},{tasks:[{id:'x',title:'B'}]},{'tasks[x]':'remote'});assert.equal(x.data.tasks[0].title,'B');console.log('independent merge, derived totals, same-field choices and delete/edit conflicts OK');
const mathNotes=(reviewNotes, scores=[4,6])=>({scores:[{...rec(scores),...(reviewNotes===undefined?{}:{reviewNotes})}]});
const mathSubject='subject:数学', mathQuestion='question:数学:2';
x=merge(mathNotes(undefined),mathNotes({[mathSubject]:'見直す'}),mathNotes({[mathQuestion]:'条件を読む'},[4,8]));
assert.deepEqual(x.conflicts,[]);
assert.deepEqual(x.data.scores[0].reviewNotes,{[mathSubject]:'見直す',[mathQuestion]:'条件を読む'});
assert.equal(x.data.scores[0].score,12);
x=merge(mathNotes({[mathSubject]:'元のメモ'}),mathNotes({}),mathNotes({[mathSubject]:'元のメモ',[mathQuestion]:'別のメモ'}));
assert.deepEqual(x.conflicts,[]);
assert.deepEqual(x.data.scores[0].reviewNotes,{[mathQuestion]:'別のメモ'});
x=merge(mathNotes({[mathSubject]:'元のメモ'}),mathNotes({}),mathNotes({[mathSubject]:'書き直し'}));
assert.equal(x.conflicts[0].path,'scores[test].reviewNotes.'+mathSubject);

const paperComments=commentsByQuestion=>({pastPapers:[{id:'paper',...(commentsByQuestion?{commentsByQuestion}:{})}]});
x=merge(paperComments(),paperComments({1:'A'}),paperComments({2:'B'}));
assert.deepEqual(x.conflicts,[]);
assert.deepEqual(x.data.pastPapers[0].commentsByQuestion,{1:'A',2:'B'});
x=merge(paperComments({1:'A'}),paperComments({}),paperComments({1:'A',2:'B'}));
assert.deepEqual(x.conflicts,[]);
assert.deepEqual(x.data.pastPapers[0].commentsByQuestion,{2:'B'});
for(const local of [{},{1:'B'}]){
  const args=[paperComments({1:'A'}),paperComments(local),paperComments({1:'C'})];
  const path='pastPapers[paper].commentsByQuestion.1';
  assert.deepEqual(merge(...args).conflicts.map(c=>c.path),[path]);
  assert.deepEqual(merge(...args,{[path]:'remote'}).data.pastPapers[0].commentsByQuestion,{1:'C'});
}
