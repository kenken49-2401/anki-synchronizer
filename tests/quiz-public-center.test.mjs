import test from "node:test";
import assert from "node:assert/strict";
import {organizePublicCenter as organize,centerCollection,assignments} from "../web/quiz-public-center.mjs";
const year = "s-center-public-2020-main";
const qs = [{id:year+"-q26",label:"情報社会",answer:7}, {id:year+"-q1",label:"国際環境協力",answer:2}];
test("only authenticated annual questions are indexed, and source IDs and content are not rewritten",()=>{
  const other = {id:"self-comte-q1",answer:1};
  const bank={sections:[{id:year,questions:qs},{id:"unrelated",questions:[other]}],
    themeSections:[{id:"prior-navigation",questionIds:[other.id]}]};
  const frozen=JSON.stringify(bank);
  const next=organize(bank);
  assert.equal(JSON.stringify(bank),frozen);
  assert.equal(next.sections,bank.sections);
  assert.equal(next.sections[0].questions[0],qs[0]);
  assert.deepEqual(next.themeSections.filter(x=>x.collection===centerCollection).map(t=>t.questionIds),[[qs[0].id],[qs[1].id]]);
  assert.deepEqual(organize(next),next);
  assert.equal(organize({sections:[]}).themeSections,undefined);
});
test("new uncategorized items remain visible and repeated IDs do not duplicate counts",()=>{
  const q={id:year+"-q999",label:"テスト"};const result=organize({sections:[{questions:[q,q]}]});
  assert.deepEqual(result.themeSections.map(t=>[t.title,t.questionIds]),[["その他（分類待ち）",[q.id]]]);
  assert.equal(new Set(Object.values(assignments).flat()).size,Object.values(assignments).flat().length);
});

test("new option cards replace the annual practice view without changing original history IDs", () => {
  const original={id:"s-center-public-2019-main",collection:"旧",questions:[{id:"s-center-public-2019-main-q1",answer:0}]};
  const split={id:"s-public-split-1",title:"第1節",chapter:"公共",collection:"センター試験 現代社会（集中講義・分野別）",questions:[{id:"s-public-choice-2019-1-A"}]};
  const output=organize({sections:[original,split]});
  assert.equal(output.sections[0].collection,"センター現代社会（年度別・保管）");
  assert.deepEqual(output.sections[0].questions,original.questions);
  assert.equal(original.collection,"旧");
  assert.equal(output.sections[1],split);
  assert.deepEqual(output.themeSections[0].questionIds,[split.questions[0].id]);
});
