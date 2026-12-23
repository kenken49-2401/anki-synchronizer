import subprocess
import pytest
from quiz_exam_credit import patch_exam_credit
from quiz_english_history import patch_english_history

# Compact form follows the actual protected app's record, review, read, daily
# scope expression. Existing paper credits wrap the read only.
SRC = """
let h={old:{attempts:5,correct:4,days:{x:[5,4,500]}}},local=h,remote={},device='d';
function p(q,h){return h[q.id]}
function c(q){return p(q,h)??{attempts:0,correct:0,lastCorrect:null}}
globalThis.quizExamCredit={count(q,r){return q.id==='old'?{...r,attempts:r.attempts+1,correct:r.correct+1}:r}};
function baseline(local,remote,device,id){return local[id]}
function rec(q,correct,ms){
 const n=baseline(local,remote,device,q.id);
 const now=new Date();
 const days={...n?.days};
 days.y=[1,Number(correct),ms];
 local[q.id]={...n,days,attempts:(n?.attempts??0)+1,correct:(n?.correct??0)+Number(correct)};
}
function review(q){
 const i=local[q.id]?.attempts?q.id:(q.historyAliases??[]).find(a=>local[a]?.attempts)??q.id;
 local[i]={...local[i],review:{marked:true}};
}
let overrides={old:'older edited answer'};
function personalAnswer(q){return Object.hasOwn(overrides,q.id)?overrides[q.id]:null}
function edit(original,value){
 if(value)Object.defineProperty(overrides,original.id,{value,enumerable:true,configurable:true});
 else delete overrides[original.id];
}
function daily(qs){return [...new Set(qs.flatMap(q=>[q.id,...(q.historyAliases??[])]))]}
"""
COMPACT = SRC.replace("const now=new Date();\n const days={...n?.days};","let now=new Date,days={...n?.days};").replace("...n,days,attempts:", "...n,days:days,attempts:").replace("...(q.historyAliases??[])","...q.historyAliases??[]")
RUN = """
const q={id:'old',originalHistoryKey:'old:original-v1'};
const assert=(x)=>{if(!x)throw Error('assertion')};
assert(c(q).correct===1&&c(q).attempts===1); // solely the paper credit, no old quiz attempt
let old=JSON.stringify(local.old);
rec(q,false,12);assert(JSON.stringify(local.old)===old);
assert(c(q).attempts===2&&c(q).correct===1);
review(q);assert(local[q.originalHistoryKey].review.marked);
assert(JSON.stringify(local.old)===old);
assert(JSON.stringify(daily([q]))===JSON.stringify(['old','old:original-v1']));
assert(c({id:'old'}).attempts===6);
assert(personalAnswer(q)===null);assert(personalAnswer({id:'old'})==='older edited answer');
edit(q,'revised personal answer');assert(personalAnswer(q)==='revised personal answer');
edit(q,null);assert(personalAnswer(q)===null);assert(personalAnswer({id:'old'})==='older edited answer');
"""
@pytest.mark.parametrize('src',[SRC,COMPACT])
def test_isolated_ordinary_but_paper_stable(src):
    s=patch_english_history(patch_exam_credit(src))
    subprocess.run(['node','--input-type=module'],input=s+RUN,text=True,check=True)

def test_signature_mismatch_rejects_partial_rewrite():
    with pytest.raises(ValueError,match='daily scope'):
        patch_english_history(patch_exam_credit(SRC.replace('qs.flatMap','qs.map')))
