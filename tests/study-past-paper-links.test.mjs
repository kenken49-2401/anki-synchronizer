import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const page=readFileSync(new URL('../web/study-atlas.html',import.meta.url),'utf8');
const category=page.split('\n').find(line=>line.startsWith('function categoryFor('));
const source=page.slice(page.indexOf('const paperTodaiMathPdfPages'),page.indexOf('function paperProblemLink('));
const late=page.split('\n').find(line=>line.startsWith('function isTodaiLateMath('));
const link=Function(late+'\n'+category+'\n'+source+'\nreturn paperProblemSource')();
const math=(year,q)=>link({exam:'東京大学 前期',subject:'数学',year},String(q));
test('archived Todai math links target the correct question',()=>{
  for(const [year,q] of [[1981,1],[1987,3],[1994,2],[2014,6],[2015,3],[2016,6]]){
    assert.equal(math(year,q).url,`https://toamano.github.io/Univ_EntranceExam_Math_Collection/problems/utokyo/zenki/${year}/#q${q}`);
  }
});
test('existing PDF, newer papers, and other subjects are unchanged',()=>{
  assert.match(math(1976,1).url,/utokyo_s_1976_page\.pdf#page=2$/);
  assert.match(math(2017,1).url,/evolton\.jp\/problems\/tokyo\/2017\/science\/1\/$/);
  assert.match(math(2026,6).url,/evolton\.jp\/problems\/tokyo\/2026\/science\/6\/$/);
  assert.equal(math(2026,7),null);
  assert.equal(link({exam:'他大学',subject:'数学',year:2015},'3'),null);
  assert.match(link({exam:'東京大学 前期',subject:'理科',year:2020},'化学2').url,/chemistry\/2020\.html#q2$/);
});
