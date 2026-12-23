import { encryptData, decryptData } from './vault.mjs';
import {rememberSyncConnection, syncEpoch} from './quiz-sync-device.mjs';
const PREFIX='review-test-app:', historyKey=PREFIX+'history:v1', deviceKey=PREFIX+'device:v1', cacheKey=PREFIX+'remote-history:v1', tabKey=PREFIX+'github-session:v1';
const recoveryKey=PREFIX+'recovered-answers:v1:', readyKey=PREFIX+'sync-saved-notice:v1';
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const dict=()=>Object.create(null);
function localRecord(key,fallback){const value=localStorage.getItem(key);return value===null?fallback:JSON.parse(value);}
function validId(k){return k&&k.length<=600&&!k.startsWith('__')&&!['toString','constructor','prototype','__proto__'].includes(k);}
function cleanRecord(v){
 if(!obj(v)||!integer(v.attempts)||!integer(v.correct)||v.correct>v.attempts)throw Error('正答数を確認できない記録があります。');
 const o={attempts:v.attempts,correct:v.correct};
 if(typeof v.lastCorrect==='boolean')o.lastCorrect=v.lastCorrect;
 if(integer(v.lastAt))o.lastAt=v.lastAt;
 if(obj(v.review)&&typeof v.review.marked==='boolean'&&integer(v.review.at))o.review={marked:v.review.marked,at:v.review.at};
 if(obj(v.days)){const d=dict();for(const [k,row] of Object.entries(v.days)){
 if(!/^\d{4}-\d\d-\d\d$/.test(k)||!Array.isArray(row)||row.length!==3||!row.every(integer)||row[1]>row[0])throw Error('日別記録の形式が違います。');d[k]=row;}o.days=d;}return o;
}
function cleanLocal(records){
 if(!obj(records)||Object.keys(records).length>100000)throw Error('記録の形式を確認できません。');
 const out=dict();for(const [k,v] of Object.entries(records)){if(k.startsWith('__'))continue;if(!validId(k))throw Error('問題IDの形式が違います。');out[k]=cleanRecord(v);}
 if(records.__paperImports!==undefined){if(!Array.isArray(records.__paperImports)||!records.__paperImports.every(v=>typeof v==='string'&&v.length<=300))throw Error('紙答案の識別子が不明です。');out.__paperImports=records.__paperImports;}
 return out;
}
function nonMeta(records){return Object.entries(records||{}).filter(([k])=>validId(k));}
function mergeRecords(a,b){
 const out=Object.assign(dict(),a);for(const [id,e] of nonMeta(b)){
 const old=out[id];const winner=!old||e.attempts>old.attempts||(e.attempts===old.attempts&&(e.lastAt??0)>(old.lastAt??0))?e:old;
 const review=(e.review?.at??-1)>(old?.review?.at??-1)?e.review:old?.review;
 out[id]={...winner,...(review&&{review})};}
 return out;
}
function contribution(raw,paper){
 const remove=Array.isArray(raw.__paperImports)&&raw.__paperImports.includes(paper.id),out=dict();
 for(const [id,e] of nonMeta(raw)){const p=remove&&Object.hasOwn(paper.results,id)?paper.results[id]:null;
 const tries=e.attempts-(p?1:0),right=e.correct-(p?p.correct:0);
 if(tries<0||right<0||right>tries)throw Error('紙答案との照合に失敗しました。');
 if(tries>0)out[id]={...e,attempts:tries,correct:right};else if(e.review)out[id]={attempts:0,correct:0,lastAt:0,review:e.review};}
 return out;
}
function staged(){
 const entries=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k?.startsWith(recoveryKey)){const src=k.slice(recoveryKey.length);if(uuid(src))entries.push([src,cleanLocal(localRecord(k,{}))]);}}return entries;
}
export function mergeRecovered(snapshot){
 const me=localStorage.getItem(deviceKey);if(!obj(snapshot?.paper?.results)||!obj(snapshot.devices))return false;
 let changed=false;for(const [src,raw] of staged()){
 if(src===me)continue;const prior=snapshot.devices[src]??{},next=mergeRecords(prior,contribution(raw,snapshot.paper));
 if(JSON.stringify(next)!==JSON.stringify(prior)){snapshot.devices[src]=next;changed=true;}}
 return changed;
}
function readBackup(){
 const device=localStorage.getItem(deviceKey);if(!uuid(device))throw Error('端末IDが未設定です。');
 const records=cleanLocal(localRecord(historyKey,{}));if(!nonMeta(records).length)throw Error('この端末には書き出せる解答がありません。解いた端末で開いてください。');
 return {format:'quiz-device-answers-v1',source:device,records};
}
export async function makeBackup(masterKey){return encryptData(readBackup(),masterKey);}
export async function receiveBackup(envelope,masterKey){
 const blob=await decryptData(envelope,masterKey);if(blob?.format!=='quiz-device-answers-v1'||!uuid(blob.source))throw Error('このクイズの解答バックアップではありません。');
 if(blob.source===localStorage.getItem(deviceKey))throw Error('同じ端末の記録です。再取込は不要です。');
 const r=cleanLocal(blob.records),rows=nonMeta(r);if(!rows.length)throw Error('空の記録です。');
 const k=recoveryKey+blob.source,old=cleanLocal(localRecord(k,{})),out=mergeRecords(old,r);
 if(nonMeta(old).length&&JSON.stringify(old.__paperImports??[])!==JSON.stringify(r.__paperImports??[]))throw Error('紙答案の取込状態が異なります。元端末を同期してください。');
 if(old.__paperImports||r.__paperImports)out.__paperImports=r.__paperImports||old.__paperImports;
 const saved=JSON.stringify(out);localStorage.setItem(k,saved);
 const existing=localRecord(cacheKey,null);
 // Without the canonical paper, keep imported paper answers staged rather than guessing which are duplicates.
 const missingPaper=!existing&&staged().some(([,v])=>v.__paperImports?.length);
 if(missingPaper)return {shown:false};
 const snapshot=existing??{version:1,paper:{id:'temporary-offline-preview',results:{}},devices:{}};
 if(mergeRecovered(snapshot))localStorage.setItem(cacheKey,JSON.stringify(snapshot));
 return {shown:true};
}
export function installSyncHelp(root,masterKey){
 const original=globalThis.quizQuestionComments;
 if(original?.mergeSnapshot)globalThis.quizQuestionComments={...original,mergeSnapshot(snapshot){
   const changed=original.mergeSnapshot(snapshot);return mergeRecovered(snapshot)||changed;
 }};
 const node=(tag,value)=>{const n=document.createElement(tag);if(value)n.textContent=value;return n;};
 function mount(){
  if(location.hash!=='#stats')return;
  const sync=root.querySelector('details.score-sync');if(!sync||sync.querySelector('[data-sync-recovery]'))return;
  const connected=!!sync.querySelector('form')?.hidden;
  const aside=node('div');aside.dataset.syncRecovery='';aside.className='panel stack';
  const local=(()=>{try{return cleanLocal(localRecord(historyKey,{}));}catch{return null;}})();
  const count=local&&nonMeta(local).reduce((s,[,v])=>s+v.attempts,0);
  const label=node('p',connected?'この端末の解答をGitHubと同期しています。':'この端末は成績同期に未接続です。ここに表示される0件は、他の端末でも0件という意味ではありません。');
  if(!connected)label.setAttribute('role','status');
  label.style.fontWeight='600';
  const info=node('p','この端末に保存されている延べ解答数：'+(count??'不明')+'。閲覧パスワードでのログインと、成績の同期設定は別です。');
  const status=node('p');status.setAttribute('role','status');
  const last=node('small');last.dataset.syncLiveStatus='';
  aside.append(label,info,last);
  try {
    const snapshot=localRecord(cacheKey,null),me=localStorage.getItem(deviceKey);
    if(local&&obj(snapshot?.paper?.results)&&obj(snapshot?.devices)&&snapshot.paper.id!=='temporary-offline-preview'){
      const mine=contribution(local,snapshot.paper),received=snapshot.devices[me]||{};
      const pending=nonMeta(mine).reduce((n,[k,v])=>n+Math.max(0,v.attempts-(received[k]?.attempts||0)),0);
      aside.append(node('small','前回取得したGitHubの記録との差：この端末の解答 '+pending+'回分（他端末の未送信分は確認できません）。'));
    }else if(count>0)aside.append(node('small','この端末の解答がGitHubに届いたかは未確認です。'));
  }catch{}
  const guide=node('p','まず解いた端末で「接続して同期」（すでに接続中なら「今すぐ同期」）を実行し、成功表示を確認してください。次にこちらも同じ成績の復号キーで接続します。接続に失敗しても元端末の記録は消さないでください。');
  if(!connected){aside.append(guide);const open=node('button','この端末を同期に接続');open.type='button';open.onclick=()=>{sync.open=true;sync.querySelector('input[type=password]')?.focus();};aside.append(open);}
  let activeTab=false;try{activeTab=connected&&sessionStorage.getItem(tabKey)!==null;}catch{}
  if(activeTab){
   const save=node('button','自分専用の端末に今の接続を保存');save.type='button';
   save.title='共用の端末では保存しないでください';save.onclick=async()=>{
    save.disabled=true;
    try{const session=JSON.parse(sessionStorage.getItem(tabKey)),ep=syncEpoch();if(!session?.token||!session?.recoveryKey||(session.epoch??'')!==ep)throw Error();await rememberSyncConnection(session,ep);
     if(ep!==syncEpoch())throw Error();localStorage.setItem(readyKey,crypto.randomUUID());status.textContent='このブラウザーに接続を保存しました。次回から再入力は不要です。';}
    catch{status.textContent='端末に保存できませんでした。現在のタブの記録は変更していません。';save.disabled=false;}
   };aside.append(save,node('small','共用端末では保存しないでください。'));
  }
  const tools=node('details'),title=node('summary','端末の解答を安全に引き継ぐ');
  tools.append(title,node('p','GitHubに接続できないときは、解いた端末から暗号化ファイルを保存し、もう一方で取り込めます。解答数・正答数・解答日・要復習が対象です。パスワードやトークン、答案本文は含みません。再取込で件数は増えません。'));
  const save=node('button','この端末の解答を暗号化して保存');save.type='button';
  save.onclick=async()=>{save.disabled=true;try{const pkg=await makeBackup(masterKey),url=URL.createObjectURL(new Blob([JSON.stringify(pkg)],{type:'application/json'}));
   const a=node('a');a.href=url;a.download='一問一答_端末の解答_'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent='暗号化したファイルを保存しました。解答記録はそのままです。';}
   catch(e){status.textContent='保存できません：'+e.message;}finally{save.disabled=false;}};
  const input=node('input'),fl=node('label','他端末の暗号化済み解答を読み込む');input.type='file';input.accept='.json,application/json';fl.append(input);
  input.onchange=async()=>{try{const f=input.files[0];if(!f)return;if(f.size>45*1024*1024)throw Error('ファイルが大きすぎます。');const r=await receiveBackup(JSON.parse(await f.text()),masterKey);
    if(r.shown){status.textContent='元端末の記録として保存しました。再読み込みすると成績に反映します。';const b=node('button','成績を再読み込み');b.type='button';b.onclick=()=>location.reload();status.append(b);}
    else status.textContent='記録を保管しました。紙答案と重複計上しないよう、接続して同期した後に反映します。';}
   catch(e){status.textContent='取り込めません：'+e.message;}finally{input.value='';}};
  tools.append(save,fl);aside.append(tools,status);sync.before(aside);aside.dataset.syncFor='current';
  sync.dataset.syncHelp='installed';
 }
 let announce=false, previousMessage='';
 root.addEventListener('submit',e=>{if(e.target.closest('details.score-sync')&&e.target.querySelector('input[type=checkbox]')?.checked)announce=true;},true);
 const run=()=>{
   const sync=root.querySelector('details.score-sync');if(!sync)return;
   if(sync.dataset.syncHelp!=='installed')mount();
   const message=sync.querySelector('#sync-status')?.textContent||'';
   const badge=root.querySelector('[data-sync-live-status]');
   if(message==='GitHubに同期しました。'&&previousMessage!==message){
     try{localStorage.setItem(PREFIX+'last-verified-sync:v1',new Date().toISOString());}catch{}
   }
   if(announce&&sync.querySelector('form')?.hidden&&message==='GitHubに同期しました。'){
     announce=false;try{localStorage.setItem(readyKey,crypto.randomUUID());}catch{}
   }
   if(announce&&message.includes('できません'))announce=false;
   previousMessage=message;
   if(badge){
     let last;try{last=localStorage.getItem(PREFIX+'last-verified-sync:v1');}catch{}
     const when=last&&Number.isFinite(Date.parse(last))?new Date(last).toLocaleString('ja-JP'):'未確認';
     const str='このブラウザーで確認できた最終同期：'+when+'。'+(message?(' '+message):'');
     if(badge.textContent!==str)badge.textContent=str;
   }
 };
 new MutationObserver(run).observe(root,{childList:true,subtree:true});run();
 // Explicitly saved connections can be resumed by adjacent tabs; never copy session credentials across tabs.
 window.addEventListener('storage',e=>{if(e.key===readyKey&&location.hash==='#stats'&&root.querySelector('details.score-sync form:not([hidden])')&&!root.querySelector('input:focus'))location.reload();});
}

