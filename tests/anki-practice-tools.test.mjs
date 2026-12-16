import assert from 'node:assert/strict';
import test from 'node:test';
import {combineReviewMarks, needsPracticeReview, makePracticeClock, aggregatePracticeDays} from '../web/anki-practice-tools.mjs';

test('review flags toggle after a correct answer without changing historical results', () => {
  const events = [{correct:true, answeredAt:90}];
  const remote = {7:{marked:true, updatedAt:100}};
  assert.equal(needsPracticeReview(7,combineReviewMarks(remote),events),true);
  const cleared = combineReviewMarks(remote,{7:{marked:false, updatedAt:120}});
  assert.equal(needsPracticeReview(7,cleared,events),false);
  assert.equal(events[0].correct,true);
  assert.equal(needsPracticeReview(8,cleared,[{needsReview:true}]),true);
  assert.equal(needsPracticeReview(7,cleared,[{needsReview:true}]),false);
});

test('active clock pauses on blur or reveal and resumes without counting the gap', () => {
  let now = 0;
  const clock = makePracticeClock(() => now);
  clock.running(true);
  now = 500;
  clock.running(false);
  now = 1100;
  assert.equal(clock.value(),500);
  clock.running(true);
  now = 1700;
  assert.equal(clock.value(),1100);
  clock.reset(300);
  now = 3000;
  assert.equal(clock.value(),300);
});

test('day totals count repeated grades once for unique cards, not ungraded flags', () => {
  const events = [
    {cardId:7,correct:true,answeredAt:1,elapsedMs:600},
    {cardId:7,correct:false,answeredAt:1,elapsedMs:400},
    {cardId:8,needsReview:true,answeredAt:1,elapsedMs:800},
    {cardId:9,correct:true,answeredAt:1,elapsedMs:800},
  ];
  const days = aggregatePracticeDays(events, () => 'today', id => id !== 9);
  assert.deepEqual(days.get('today'),{cards:new Set([7]),attempts:2,correct:1,ms:1000});
});
