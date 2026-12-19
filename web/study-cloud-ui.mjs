// Merge only changes with a common ancestor; unresolved same-field edits are explicit.
const missing=Symbol('missing');
const equal=(a,b)=>a===missing||b===missing?a===b:JSON.stringify(a)===JSON.stringify(b);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&x!==missing;
function keyField(arrays,path){for(const key of ['id',...(path.endsWith('.questions')?['name']:[])]){if(arrays.every(a=>a.every(x=>object(x)&&typeof x[key]==='string'&&x[key]))&&arrays.every(a=>new Set(a.map(x=>x[key])).size===a.length))return key}return null}
function mergeSum(values){const parsed=values.map(v=>{let [coefficient,exponent='0']=String(v).toLowerCase().split('e');const negative=coefficient.startsWith('-');if(negative)coefficient=coefficient.slice(1);const [whole,fraction='']=coefficient.split('.');return {integer:BigInt((negative?'-':'')+(whole+fraction)),scale:fraction.length-Number(exponent)}});const scale=Math.max(0,...parsed.map(v=>v.scale));const total=parsed.reduce((n,v)=>n+v.integer*10n**BigInt(scale-v.scale),0n),negative=total<0n,digits=(negative?-total:total).toString().padStart(scale+1,'0'),text=scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits;return Number((negative?'-':'')+text)}
function derivedQuestionField(record,field){const q=record.questions;if(!Array.isArray(q)||!q.length||!q.every(x=>object(x)&&typeof x.name==='string'))return missing;if(field==='parts')return q.map(x=>x.score??null);if(field==='scoreComplete')return q.every(x=>typeof x.score==='number'&&Number.isFinite(x.score));if(field==='score')return q.every(x=>typeof x.score==='number'&&Number.isFinite(x.score))?mergeSum(q.map(x=>x.score)):0;if(field==='average'&&record.averageSource==='reported')return missing;if(!['max','average','selfscore','feeling'].includes(field))return missing;return q.every(x=>typeof x[field]==='number'&&Number.isFinite(x[field]))?mergeSum(q.map(x=>x[field])):null}
function mergeStudyData(base,local,remote,choices={}){
 let conflicts=[];
 function merge(b,l,r,path){
  if(equal(l,r))return l;if(equal(l,b))return r;if(equal(r,b))return l;
  if((object(b)||b===missing)&&object(l)&&object(r)){if(b===missing)b={};const out={};for(const k of new Set([...Object.keys(b),...Object.keys(l),...Object.keys(r)])){const v=merge(Object.hasOwn(b,k)?b[k]:missing,Object.hasOwn(l,k)?l[k]:missing,Object.hasOwn(r,k)?r[k]:missing,path?path+'.'+k:k);if(v!==missing)out[k]=v}
   if(/^scores\[[^\]]+\]$/.test(path)&&Array.isArray(out.questions)){for(const field of ['parts','scoreComplete','score','max','average','selfscore','feeling']){const versions=[b,l,r];if(!versions.every(v=>Object.hasOwn(v,field)&&derivedQuestionField(v,field)!==missing&&equal(v[field],derivedQuestionField(v,field))))continue;const value=derivedQuestionField(out,field);if(value===missing)continue;out[field]=value;conflicts=conflicts.filter(c=>c.path!==path+'.'+field)}}return out}
  if((Array.isArray(b)||b===missing)&&Array.isArray(l)&&Array.isArray(r)){if(b===missing)b=[];if([...b,...l,...r].every(v=>typeof v==='string')){const out=[];for(const v of new Set([...r,...l,...b])){const included=merge(b.includes(v),l.includes(v),r.includes(v),path);if(included)out.push(v)}return out}const key=keyField([b,l,r],path);if(key){const bm=new Map(b.map(x=>[x[key],x])),lm=new Map(l.map(x=>[x[key],x])),rm=new Map(r.map(x=>[x[key],x])),out=[];for(const k of new Set([...rm.keys(),...lm.keys(),...bm.keys()])){const v=merge(bm.has(k)?bm.get(k):missing,lm.has(k)?lm.get(k):missing,rm.has(k)?rm.get(k):missing,path+'['+k+']');if(v!==missing)out.push(v)}return out}}
  if(choices[path]==='local')return l;if(choices[path]==='remote')return r;conflicts.push({path,local:l,remote:r});return l;
 }
 return {data:merge(base,local,remote,''),conflicts};
}

function conflictLabel(path,local,remote){const labels={scores:'模試・過去問',studies:'勉強時間',tasks:'タスク',nearGoals:'目先の目標',pastPapers:'過去問埋め',scoreGoals:'目標点',questions:'大問',reviewNotes:'振り返りメモ',commentsByQuestion:'大問コメント',score:'得点',max:'配点',average:'平均点',selfscore:'自己採点',feeling:'感触',parts:'大問別得点',minutes:'時間',date:'日付',name:'名前',subject:'教科',title:'内容',done:'完了',tags:'タグ',floor:'死守',target:'目標',ideal:'理想',quantity:'数量目標',entries:'実績'};return path.replace(/([\w]+)\[([^\]]+)\]/g,(_,field,id)=>{const records=[...(local[field]||[]),...(remote[field]||[])],record=records.find(x=>x&&x.id===id);if(field==='questions')return '大問 '+id;return (labels[field]||field)+(record?'「'+(record.title||[record.name,record.subject,record.date].filter(Boolean).join(' '))+ '」':'['+id+']')}).split('.').map(part=>{if(part.startsWith('subject:'))return part.slice(8)+'全体';if(part.startsWith('question:')){const [,subject,...name]=part.split(':');return subject+' '+name.join(':')}return labels[part]||part}).join(' / ')}
function conflictValue(value){if(value===missing)return '（削除）';if(value===null)return '（未入力）';if(typeof value==='string')return value||'（空欄）';return JSON.stringify(value,null,2)}
function askMergeChoices(conflicts,local,remote){return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='merge-dialog';dialog.setAttribute('aria-labelledby','mergeDialogTitle');const title=document.createElement('h3');title.id='mergeDialogTitle';title.textContent='同じ項目の変更を確認';const note=document.createElement('p');note.textContent='同じ項目に異なる変更があります。項目ごとに残す内容を選んでください。別々の項目の変更は自動で統合します。';const form=document.createElement('form');const controls=[];conflicts.forEach((conflict,i)=>{const group=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent=conflictLabel(conflict.path,local,remote);group.append(legend);for(const [side,labelText,value] of [['local','この端末',conflict.local],['remote','GitHub',conflict.remote]]){const label=document.createElement('label');label.className='merge-option';const radio=document.createElement('input');radio.type='radio';radio.name='conflict-'+i;radio.value=side;radio.required=true;const body=document.createElement('span'),heading=document.createElement('strong'),pre=document.createElement('pre');heading.textContent=labelText;pre.textContent=conflictValue(value);body.append(heading,pre);label.append(radio,body);group.append(label)}controls.push({path:conflict.path,name:'conflict-'+i});form.append(group)});const buttons=document.createElement('div');buttons.className='merge-dialog-actions';const submit=document.createElement('button');submit.type='submit';submit.textContent='選択して統合する';const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='キャンセル';buttons.append(submit,cancel);form.append(buttons);dialog.append(title,note,form);document.body.append(dialog);let done=false;const finish=answer=>{if(done)return;done=true;dialog.close();dialog.remove();resolve(answer)};form.onsubmit=e=>{e.preventDefault();const values=new FormData(form),selected={};for(const c of controls){const v=values.get(c.name);if(v!=='local'&&v!=='remote')return;selected[c.path]=v}finish(selected)};cancel.onclick=()=>finish(null);dialog.oncancel=e=>{e.preventDefault();finish(null)};try{dialog.showModal()}catch{dialog.remove();resolve(null)}})}


import {importPassword} from "./vault.mjs";
import {readStudyBlob as readLegacyBlob} from "./study-github-storage.mjs";
import {readPrivateStudy, readPrivateStudyBlob, writePrivateStudy} from "./study-github-storage.mjs";
// One in-memory base per connection. Never trust it for an unchanged save:
// that path has no conditional PUT to detect an external update.
let snapshot;
function rememberBase(result, epoch) {
  if (epoch === generation) snapshot = {epoch, at: Date.now(), sha: result.sha,
    json: JSON.stringify({...result.data, schema_version:1})};
  return result;
}
async function readStudyData(_config, credential) {
  const epoch = generation;
  return rememberBase(await readPrivateStudy(credential), epoch);
}
async function readForSave(local) {
  const base = snapshot;
  snapshot = undefined;
  const age = base && Date.now() - base.at;
  if (!legacySession && base?.epoch === generation && base.sha === sha &&
      age >= 0 && age < 300000 && JSON.stringify({...local,schema_version:1}) !== base.json) {
    return {found:true, sha, data:JSON.parse(base.json)};
  }
  return readStudyData(config,token);
}
function writeStudyData(_config,credential,_key,data,baseSha) {
  const epoch = generation;
  return writePrivateStudy(credential,data,baseSha,fetch,
    () => ready && generation === epoch && token === credential);
}
const config={owner:"kenken49-2401",repo:"anki-synchronizer",branch:"prototype/study-data",path:"study-data/study.enc.json"};
let receipt = '';
const q=s=>document.querySelector(s), status=t=>{
  if (t==='非公開リポジトリに同期済み') receipt='';
  if (receipt && hasPending()) t=receipt+' '+t;
const cloud=q("#cloudStatus"),global=q("#syncState");if(cloud)cloud.textContent=t;if(global)global.textContent=t};
let key=null,token=null,sha=null,ready=false,remembered=false,generation=0,legacySession=false;

// The browser keeps a non-extractable device key and an encrypted GitHub token.
// Anyone who can use this browser profile may use the saved credentials.
function sessionDb(){return new Promise((resolve,reject)=>{if(!window.isSecureContext||!window.indexedDB)return reject(Error('端末の記憶を利用できません。'));const request=indexedDB.open('study-atlas-connection:v1:'+location.pathname,1);request.onupgradeneeded=()=>request.result.createObjectStore('session');request.onerror=()=>reject(Error('端末の記憶を開けません。'));request.onblocked=()=>reject(Error('端末の記憶がブロックされました。'));request.onsuccess=()=>resolve(request.result)})}
async function sessionOp(mode,action){const db=await sessionDb();try{return await new Promise((resolve,reject)=>{let result,settled=false;const timer=setTimeout(()=>{if(!settled){settled=true;try{tx.abort()}catch{}reject(Error('端末の記憶への操作がタイムアウトしました。'))}},5000);let tx;try{tx=db.transaction('session',mode);const request=action(tx.objectStore('session'));request.onsuccess=()=>{result=request.result};tx.oncomplete=()=>{if(!settled){settled=true;clearTimeout(timer);resolve(result)}};tx.onabort=tx.onerror=()=>{if(!settled){settled=true;clearTimeout(timer);reject(Error('端末の記憶を保存できません。'))}}}catch(e){clearTimeout(timer);reject(Error('端末の記憶を操作できません。'))}})}finally{db.close()}}
async function rememberConnection(){const wrap=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},wrap,new TextEncoder().encode(token));await sessionOp('readwrite',s=>s.put({version:1,key,wrap,iv,cipher,sha,repository:legacySession?'anki-synchronizer':'study-atlas-data'},'connection'));remembered=true}
async function restoreConnection(){const record=await sessionOp('readonly',s=>s.get('connection'));if(!record)return null;if(record.version!==1||!record.wrap)throw Error('端末の記憶が読み込めません。');const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv},record.wrap,record.cipher);try{return {key:record.key,token:new TextDecoder().decode(clear),sha:record.sha,repository:record.repository}}finally{new Uint8Array(clear).fill(0)}}
async function forgetConnection(){await sessionOp('readwrite',s=>s.delete('connection'));remembered=false}
async function storeIfRequested(){if(q('#rememberConnection').checked){await rememberConnection()}else{await forgetConnection()}}
function hasLocalWork(data){return ['studies','scores','tasks','pastPapers','nearGoals'].some(k=>Array.isArray(data[k])&&data[k].length)||Object.keys(data.scoreGoals||{}).length||Object.keys(data.mathReference||{}).length||Object.keys(data.scienceReference||{}).length||Object.values(data.tagCatalog||{}).some(x=>Array.isArray(x)&&x.length)||Object.values(data.hiddenTags||{}).some(x=>Array.isArray(x)&&x.length)}
async function connect(entered,newKey){const epoch=generation,owner=await binding(entered);checkOwner(owner);const result=await readStudyData(config,entered,newKey);if(epoch!==generation)return false;const local=window.studyBridge.get();if(!window.studyBridge.valid(local)||result.found&&!window.studyBridge.valid(result.data))throw Error("保存データの形式が正しくありません。");const hasLocal=hasLocalWork(local),dirty=hasPending(),different=result.found&&JSON.stringify({...local,schema_version:1})!==JSON.stringify({...result.data,schema_version:1}),preserve=different&&(dirty||hasLocal);let previous=sha;if(preserve&&!previous){try{const old=await restoreConnection();previous=old?.sha||null;legacySession=!!old&&old.repository!=='study-atlas-data';if(old?.key)key=old.key}catch{}}if(result.found&&!preserve&&!window.studyBridge.replace(result.data))throw Error("端末内に保存できませんでした。");activeBinding=owner;token=entered;key=key||newKey;sha=preserve?previous:result.sha;ready=true;q("#cloudToken").value="";q("#cloudPassword").value="";if(preserve&&!hasPending())markPending();try{await storeIfRequested()}catch{status("接続しましたが、端末の記憶には保存できませんでした。");if(hasPending())queueDataSync();return true}status(preserve?'端末とGitHubの記録を保持し、変更を統合します。':result.found?'GitHubに接続しました。変更は自動で同期します。':'GitHubに接続しました。変更を自動で同期します。');if(hasPending())queueDataSync();return true}
q("#cloudConnect").onclick=async()=>{++generation;snapshot=undefined;receipt='';ready=false;key=null;token=null;try{const entered=q("#cloudToken").value.trim(),newKey=key;status("GitHub のデータを確認しています…");await connect(entered,newKey)}catch(e){const message=e.message||"接続できませんでした。";status(message.includes("復号できません")?"GitHub のデータを復号できません。以前のパスワードを確認してください。忘れた場合は、端末のバックアップ後、「暗号化パスワードを忘れた場合」から再設定できます。":message)}};
const taskDirtyKey='study-atlas-task-sync-pending-v1',dataDirtyKey='study-atlas-data-sync-pending-v1';
const hasPending=()=>!!(localStorage.getItem(dataDirtyKey)||localStorage.getItem(taskDirtyKey));
let activeBinding = '';
const ownerKey = 'study-atlas-dirty-owner-v1';
async function binding(credential) {
  const bytes = new TextEncoder().encode('study-atlas-data/main/study-data/study.json:'+credential);
  const hash = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash)).join('.');
}
function checkOwner(owner) {
  const value = localStorage.getItem(dataDirtyKey) || '';
  const savedOwner = localStorage.getItem(ownerKey);
  if ((value && savedOwner && savedOwner !== owner) || (value.includes('|') && value.split('|')[0] !== owner)) throw Error('未送信分があります。保存時と同じトークンで接続してください。');
}
function checkpoint() {
  receipt='';
  try {
    const payload = JSON.stringify(window.studyBridge.get());
    if (!q('#saveError').hidden || localStorage.getItem('study-atlas-prototype-v1') !== payload)
      throw Error('端末の保存状態を確認できません。閉じずに変更を確認してください。');
    if (ready) {checkOwner(activeBinding);localStorage.setItem(ownerKey,activeBinding);}
    const id = (ready ? activeBinding+'|' : '')+crypto.randomUUID();
    localStorage.setItem(dataDirtyKey,id);
    if (localStorage.getItem(dataDirtyKey)!==id || localStorage.getItem('study-atlas-prototype-v1')!==payload)
      throw Error('別のタブの変更を確認してください。');
    receipt='この端末に保存済み。タブを閉じても大丈夫です。'+
      (ready && remembered ? '未同期分は次回起動時に再送します。' : '未同期分は次回、同じ接続で再送してください。');
    status(ready?'GitHub 同期中…':'GitHub 未同期。');
    return true;
  } catch (e) {
    status('端末への保存を確認できません。閉じずに確認してください。'+e.message);
    return false;
  }
}
function markPending(){localStorage.setItem(dataDirtyKey,String(Date.now())+'-'+Math.random().toString(36).slice(2))}
let taskSyncTimer=null,activeSave=null,saveAgain=false,blockedForUser=false;
function queueDataSync(){if(!ready||blockedForUser)return;clearTimeout(taskSyncTimer);taskSyncTimer=setTimeout(()=>{requestCloudSave()},250)}
function requestCloudSave(){if(activeSave){saveAgain=true;return activeSave}activeSave=(async()=>{do{saveAgain=false;await saveCloud()}while(saveAgain&&ready&&!blockedForUser)})().finally(()=>{activeSave=null});return activeSave}
window.addEventListener('study-data-changed',()=>{blockedForUser=false;if(checkpoint()&&ready)queueDataSync()});
window.addEventListener('online',()=>{if(hasPending())queueDataSync()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&hasPending())queueDataSync()});
setInterval(()=>{if(hasPending()&&ready&&!activeSave&&navigator.onLine!==false&&!blockedForUser)queueDataSync()},30000);
async function saveCloud(retry=true){if(!ready){status("先に GitHub に接続してください。端末の変更を残すため、読み込み前にバックアップしてください。");return}const saveGeneration=generation;try{checkOwner(activeBinding);status("GitHub の更新を確認しています…");const pendingVersion=localStorage.getItem(dataDirtyKey),local=window.studyBridge.get(),remote=await readForSave(local);if(generation!==saveGeneration||!ready)return;if(!window.studyBridge.valid(local)||remote.found&&!window.studyBridge.valid(remote.data))throw Error('保存データの形式を確認できません。');let updated=local;if(remote.sha!==sha){if(!remote.found)throw Error('GitHubの保存データが見つからないため、上書きしていません。端末のバックアップを保存してください。');status(sha?'端末と GitHub の変更を比較しています…':'共通の同期履歴がないため、記録を保護しながら統合します。削除は自動反映されません。');const baseSha=sha,base=sha?(legacySession?await readLegacyBlob(config,token,key,baseSha):await readPrivateStudyBlob(token,baseSha)):{};let merged=mergeStudyData(base,local,remote.data);if(merged.conflicts.length){const selected=await askMergeChoices(merged.conflicts,local,remote.data);if(!selected){blockedForUser=true;status('統合をキャンセルしました。GitHub未同期です。「GitHubに保存」で再確認できます。');return}if(!ready||sha!==baseSha||JSON.stringify(window.studyBridge.get())!==JSON.stringify(local))throw Error('確認中に端末の記録または接続が変わりました。もう一度保存してください。');merged=mergeStudyData(base,local,remote.data,selected);if(merged.conflicts.length)throw Error('競合を解決できませんでした。端末とGitHubの記録はそのままです。')}if(!window.studyBridge.valid(merged.data))throw Error('統合したデータを確認できません。端末の記録はそのままです。');updated=merged.data}if(generation!==saveGeneration||!ready)throw Error('接続が変更されたため、同期を中止しました。');if(JSON.stringify(window.studyBridge.get())!==JSON.stringify(local))throw Error('保存前に端末の記録が変わりました。もう一度保存してください。');status('非公開リポジトリに保存しています…');const newSha=remote.found&&JSON.stringify({...updated,schema_version:1})===JSON.stringify({...remote.data,schema_version:1})?remote.sha:await writeStudyData(config,token,key,{...updated,schema_version:1},remote.sha);if(generation!==saveGeneration||!ready)throw Error('同期中に接続が変更されました。再接続後に状態を確認してください。');if(JSON.stringify(window.studyBridge.get())!==JSON.stringify(local)){saveAgain=true;status('保存中の追加変更を引き続き同期します…');return}if(!window.studyBridge.replace(updated)){status('GitHub に保存しましたが端末への反映に失敗しました。バックアップ後に読み込んでください。');return}sha=newSha;rememberBase({sha,data:updated},saveGeneration);legacySession=false;try{if(remembered)await rememberConnection()}catch{status('GitHub に保存しましたが、端末の接続情報を更新できませんでした。');return}legacySession=false;if(JSON.stringify(window.studyBridge.get())===JSON.stringify(updated)&&localStorage.getItem(dataDirtyKey)===pendingVersion){localStorage.removeItem(dataDirtyKey);localStorage.removeItem(taskDirtyKey);localStorage.removeItem(ownerKey)}status(hasPending()?'追加変更を同期しています…':'非公開リポジトリに同期済み')}catch(e){snapshot=undefined;if(retry&&e.status===409&&ready&&generation===saveGeneration)return saveCloud(false);status('GitHub未同期：'+(e.message||'保存できませんでした。端末の記録はそのままです。'))}};
q('#cloudSave').onclick=()=>{clearTimeout(taskSyncTimer);blockedForUser=false;if(checkpoint()&&ready)return requestCloudSave()};
q('#cloudUpdateToken').onclick=()=>q('#cloudConnect').click();
q("#cloudDisconnect").onclick=async()=>{++generation;snapshot=undefined;try{await forgetConnection();token=null;key=null;sha=null;ready=false;q("#rememberConnection").checked=false;q("#cloudToken").value="";q("#cloudPassword").value="";status("接続を解除し、この端末の接続情報を削除しました。")}catch(e){status("端末の接続情報を削除できませんでした。ブラウザーのサイトデータを確認してください。")}};

q("#cloudReload").onclick=async()=>{if(!token){status("記憶した接続がありません。トークンを入力して接続してください。");return}++generation;snapshot=undefined;ready=false;try{await connect(token,key)}catch(e){status(e.message||"読み込めませんでした。")}};
async function resumeConnection(){const started=generation;try{const record=await restoreConnection();if(!record||generation!==started){if(generation===started)status(hasPending()?'端末に未同期の変更があります。設定からGitHubに接続してください。':'GitHub未接続です。設定から接続すると自動同期できます。');return}const owner=await binding(record.token);checkOwner(owner);remembered=true;legacySession=record.repository!=='study-atlas-data';const remote=await readStudyData(config,record.token,record.key);if(generation!==started)return;activeBinding=owner;token=record.token;key=record.key;sha=record.sha;q('#rememberConnection').checked=true;const local=window.studyBridge.get();if(remote.found&&!hasPending()&&!hasLocalWork(local)){if(!window.studyBridge.replace(remote.data))throw Error('GitHubの記録を端末に保存できません。');sha=remote.sha;legacySession=false;ready=true;await rememberConnection();status('GitHubの記録を読み込み、接続を復元しました。');return}if(remote.found&&!hasPending()&&JSON.stringify({...local,schema_version:1})!==JSON.stringify({...remote.data,schema_version:1}))markPending();if(remote.sha!==record.sha){ready=true;status('GitHub に新しい変更があります。「GitHubに保存」を押すと端末の変更との統合を試みます。');if(hasPending())queueDataSync();return}ready=true;q('#rememberConnection').checked=true;status("この端末の接続を復元しました。変更は自動で同期します。");if(hasPending())queueDataSync()}catch{if(generation===started)status("記憶した接続を復元できません。study-atlas-data に読み書き可能なトークンで接続してください。")}}
resumeConnection();
window.addEventListener('online',()=>{if(!ready && hasPending())resumeConnection()});

import {readPrivateChemAnalysis} from './study-github-storage.mjs';
// Interactive chemistry comparison is mounted from the public UI module; results still load privately.
import {installChemAnalysis} from './study-chem-analysis.mjs?v=1';
const clearChemAnalysis=installChemAnalysis(q('#classViewLabel'),async()=>{
  if(!ready||!token||legacySession)throw Error('「設定」からいつものGitHubアカウントに接続して、もう一度開いてください。');
  const epoch=generation,credentials=token,analysis=await readPrivateChemAnalysis(credentials);
  if(!ready||generation!==epoch||token!==credentials)throw Error('接続が切り替わりました。もう一度開いてください。');
  return analysis;
});
for(const id of ['#cloudDisconnect','#cloudConnect'])q(id)?.addEventListener('click',clearChemAnalysis,true);
