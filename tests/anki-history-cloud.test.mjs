import test from 'node:test';
import assert from 'node:assert/strict';
import {encryptHistory, decryptHistory, syncAtlasHistory} from '../web/anki-history-cloud.mjs';

const settings = {token:'synthetic_example_token', recoveryKey:Buffer.alloc(32, 19).toString('base64url')};
const scope=JSON.stringify(['ankiweb','test']);
const desktop='0619deef-aa37-49d4-8aa3-3a1156c81ffd';
const mobile='5f3ea9ed-2da8-42fd-b590-49fb1d619e40';
const own='49fdbbf5-2da9-4684-acd0-6d661ded9700';
const peer='58f6c27b-97ba-44d6-86e5-99ea65be980a';
const grade={id:own,cardId:7,answeredAt:100,correct:true,elapsedMs:80,syncRequested:true,reviewVersion:'private-intent'};
const other={id:peer,cardId:7,answeredAt:90,correct:false,elapsedMs:50};
const ordinary={version:1,paper:{results:{}},devices:{quiz:{foo:1}}};
const cloud={format:'anki-atlas-history',version:1,scopes:{[scope]:{[mobile]:{[peer]:other}}}};
async function contents(snapshot) {
  const envelope=await encryptHistory(snapshot,settings.recoveryKey);
  return Response.json({sha:'a'.repeat(40),encoding:'base64',content:Buffer.from(JSON.stringify(envelope)).toString('base64')});
}

test('first-create validates ordinary history without writing it; conflict retries without losing peers or sending Anki intents', async () => {
  let writes=0, verified=0, uploaded;
  const fetcher=async (raw, opts) => {
    const url=new URL(raw);
    if (url.pathname.endsWith('/history.json')) {
      assert.equal(opts.method,undefined);
      verified++;
      return contents(ordinary);
    }
    assert.ok(url.pathname.endsWith('/anki-atlas-history.json'));
    if (!opts.method) return writes ? contents(cloud) : new Response(null,{status:404});
    assert.ok(!opts.body.includes(own));
    const body=JSON.parse(opts.body);
    uploaded=await decryptHistory(JSON.parse(Buffer.from(body.content,'base64')),settings.recoveryKey);
    if (++writes===1) {
      assert.ok(!Object.hasOwn(body,'sha'));
      return new Response(null,{status:422});
    }
    assert.equal(body.sha,'a'.repeat(40));
    return new Response('{}');
  };
  assert.deepEqual(await syncAtlasHistory(settings,scope,desktop,()=>({[own]:grade}),fetcher),{[peer]:other});
  assert.equal(writes,2);
  assert.equal(verified,1);
  assert.deepEqual(uploaded.scopes[scope][mobile],{[peer]:other});
  assert.deepEqual(uploaded.scopes[scope][desktop],{[own]:{id:own,cardId:7,answeredAt:100,correct:true,elapsedMs:80}});
  assert.ok(!Object.hasOwn(uploaded,'paper'));
});

test('missing file with no grades does not create it; denied ordinary read cannot create it', async () => {
  assert.deepEqual(await syncAtlasHistory(settings,scope,desktop,()=>({}),async (url, opts) => {
    assert.equal(opts.method,undefined);
    assert.ok(url.includes('anki-atlas-history.json'));
    return new Response(null,{status:404});
  }),{});
  await assert.rejects(syncAtlasHistory(settings,scope,desktop,()=>({[own]:grade}),async (url, opts) => {
    assert.equal(opts.method,undefined);
    return new Response(null,{status:url.includes('anki-atlas-history')?404:403});
  }),/403/);
});

test('invalid encrypted content and disabling before PUT do not write', async () => {
  const c=new AbortController();
  await assert.rejects(syncAtlasHistory(settings,scope,desktop,()=>({}),async(url,opts)=>{
    assert.equal(opts.method,undefined);
    return contents({...cloud,scopes:{[scope]:{[mobile]:{'__proto__':{},'not-uuid':other}}}});
  }),/形式/);
  await assert.rejects(syncAtlasHistory(settings,scope,desktop,()=>{
    c.abort();
    return {[own]:grade};
  },async(url,opts)=>{
    assert.equal(opts.method,undefined);
    return contents(cloud);
  },c.signal),/abort/i);
});

test('review flags sync separately and preserve peer marks, original grades and Anki intent boundaries', async () => {
  const prior = {...cloud, reviewMarks:{[scope]:{[mobile]:{7:{marked:true,updatedAt:90},8:{marked:true,updatedAt:89}}}}};
  let upload;
  const result = await syncAtlasHistory(settings,scope,desktop,()=>({[own]:grade}),async (url,opts)=>{
    if (!opts.method) return contents(prior);
    assert.equal(JSON.parse(opts.body).sha,'a'.repeat(40));
    upload = await decryptHistory(JSON.parse(Buffer.from(JSON.parse(opts.body).content,'base64')),settings.recoveryKey);
    return new Response('{}');
  },undefined,()=>({7:{marked:false,updatedAt:101}}));
  assert.equal(result.reviewMarks[7].marked,true);
  assert.deepEqual(upload.reviewMarks[scope][desktop],{7:{marked:false,updatedAt:101}});
  assert.deepEqual(upload.reviewMarks[scope][mobile],prior.reviewMarks[scope][mobile]);
  assert.equal(upload.scopes[scope][desktop][own].correct,true);
  assert.equal(upload.scopes[scope][desktop][own].syncRequested,undefined);
  assert.equal(result.events[peer].correct,false);
});

test('malformed synced review flags fail closed without a put', async () => {
  await assert.rejects(syncAtlasHistory(settings,scope,desktop,()=>({}),async(url,opts)=>{
    assert.equal(opts.method,undefined);
    return contents({...cloud,reviewMarks:{[scope]:{[mobile]:{7:{marked:'yes',updatedAt:90}}}}});
  },undefined,()=>({})),/形式/);
});
