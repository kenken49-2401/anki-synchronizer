import test from "node:test";
import assert from "node:assert/strict";
import {createSharedReviewReader, selectSharedReview} from "../web/shared-review-overlay.mjs";
import {fetchReviewFeed} from "../web/review-auto.mjs";
import {encryptData,importPassword} from "../web/vault.mjs";
import {REVIEW_TITLE,reviewRequest} from "../web/tag-queue.mjs";

const repo = "https://api.github.com/repos/kenken49-2401/anki-synchronizer/issues";
const v = "1".repeat(64), id = "38a5478c-0b1a-464c-95e0-1769231a85c9";
const p = {format:"anki-atlas-review",version:1,card_id:3,review_version:v,request_id:id,rating:"good"};
const owner = {login:"kenken49-2401",id:336999662};
const claim = "[Anki Atlas] Review processing - check Anki before retrying";
const success = "回答のAnkiWebへの反映を確認しました。Ankiで同期してください。";
const card = {id:3,review_version:v};
const local = {version:v,eventId:id,rating:"good",status:"pending"};

test("synthetic encrypted answers are read-only, account scoped and retired after receipt or rejection",async() => {
  const key = await importPassword("synthetic fixture, not a real password");
  const encrypted = await encryptData(p,key);
  const body = reviewRequest(JSON.stringify(encrypted)).body;
  let issue = {number:1,body,title:REVIEW_TITLE,user:owner,state:"open",created_at:new Date().toISOString()};
  let comments = [], offline = false, calls = 0;
  const reader = createSharedReviewReader({key,fetchImpl:async (url,opts) => {
    calls++; assert.equal(opts.method,"GET"); assert.ok(url.startsWith(repo));
    if (offline) throw Error("offline");
    const spoof = {...issue,number:8,user:{login:owner.login,id:7}};
    return Response.json(new URL(url).pathname.endsWith("/comments") ? comments : [issue,spoof,{...issue,number:2,pull_request:{url:"x"}}]);
  }});
  const [a,b] = await Promise.all([reader.refresh(),reader.refresh()]);
  assert.equal(calls,2); assert.deepEqual(a,b);
  assert.equal(a.length,1);assert.equal(a[0].status,"pending");
  assert.equal(selectSharedReview(card,a,local).issueNumber,1);
  issue = {...issue,title:claim};assert.equal((await reader.refresh())[0].status,"pending");
  issue = {...issue,state:"closed",state_reason:"completed"};
  const proof = {issue_url:repo+"/1",body:success,user:{login:"github-actions[bot]",id:41898282,type:"Bot"}};
  comments = [{...proof,user:{...proof.user,id:55}},{...proof,issue_url:repo+"/99"}];
  assert.equal(selectSharedReview(card,await reader.refresh(),local),null);
  comments = [proof]; const confirmed = await reader.refresh();
  assert.equal(confirmed[0].status,"confirmed"); assert.equal(selectSharedReview({...card,review_version:"9".repeat(64)},confirmed,local),null);
  offline=true;assert.deepEqual(await reader.refresh(),confirmed);
  offline=false;issue={...issue,title:"[Anki Atlas] Review needs attention",state:"open"};
  assert.equal(selectSharedReview(card,await reader.refresh(),local),null);
  reader.dispose();assert.deepEqual(await reader.refresh(),[]);
});

test("a conflicting submission has at most one projection; rejected events are scoped",()=>{
  const r = {...local,cardId:card.id,issueNumber:6};
  const other = {...r,issueNumber:7,eventId:"another",rating:"again"};
  assert.equal(selectSharedReview(card,[other,r],local).issueNumber,6);
  assert.equal(selectSharedReview(card,[{...other,status:"confirmed"},r],local).issueNumber,7);
  assert.equal(selectSharedReview(card,[{...other,status:"failed"}],local),local);
  assert.equal(selectSharedReview(card,[{...r,status:"failed"}],local),null);
  assert.equal(selectSharedReview(card,[],local),local);
});

test("rate limits stop further requests, disposing during fetch makes completion stale",async()=>{
  let n=0,t=100000,resolveNext;
  const reader=createSharedReviewReader({key:{},now:()=>t,fetchImpl:async()=>{
    n++; if(n===1) return new Response(null,{status:429,headers:{"retry-after":"90"}});
    return new Promise(resolve=>{resolveNext=resolve;});
  }});
  assert.deepEqual(await reader.refresh(),[]);await reader.refresh();assert.equal(n,1);
  t+=90001;const pending=reader.refresh();reader.dispose();resolveNext(Response.json([]));
  assert.deepEqual(await pending,[]);assert.equal(n,2);
});

test("credential adapter rejects non-allowlisted URLs/writes and strips injected bearer", async () => {
  const old = globalThis.fetch;
  try {
    let calls=0;
    globalThis.fetch = async (url,opts) => {calls++; assert.equal(opts.headers.get("Authorization"),null);
      assert.equal(opts.headers.get("If-None-Match"),"test");assert.equal(opts.credentials,"omit");assert.equal(opts.redirect,"error");return Response.json([]);};
    for (const input of [repo.replace("api.github.com","api.github.com.example"),repo+"/1",repo+"/../actions",repo+"#fragment"])
      await assert.rejects(fetchReviewFeed(null,input));
    await assert.rejects(fetchReviewFeed(null,repo,{method:"POST"}));
    await fetchReviewFeed(null,repo+"?state=open",{headers:{Authorization:"Bearer injected","If-None-Match":"test"}});
    assert.equal(calls,1);
  } finally {globalThis.fetch=old;}
});