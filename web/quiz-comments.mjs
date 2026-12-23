// A separate local record per question avoids read/modify/write races between tabs.
// Empty text is a versioned deletion, not a missing entry.
const prefix = 'review-test-app:question-comment:v1:';
const eventName = 'quiz-question-comments-changed';
const valid = r => r && typeof r.text === 'string' && Number.isSafeInteger(r.at) &&
  r.at >= 0 && typeof r.revision === 'string';
export function newer(a, b) {
  if (!valid(a)) return valid(b) ? b : null;
  if (!valid(b)) return a;
  return a.at !== b.at ? (a.at > b.at ? a : b) : (a.revision >= b.revision ? a : b);
}
const key = id => prefix + encodeURIComponent(id);
function read(id) { const s = localStorage.getItem(key(id)); return s ? JSON.parse(s) : null; }
function write(id,r) { localStorage.setItem(key(id), JSON.stringify(r)); }
const observers = new WeakMap();
function notifyMounted(){
  for(const panel of document.querySelectorAll('.quiz-personal-comment')) observers.get(panel)?.();
}
if(typeof window!=='undefined' && typeof document!=='undefined'){
  window.addEventListener(eventName,notifyMounted);
  window.addEventListener('storage',e=>{if(e.key?.startsWith(prefix))notifyMounted();});
}
function changed() { window.dispatchEvent(new Event(eventName)); }
export function mergeSnapshot(snapshot) {
  // Mutate only this reserved field of the existing, authenticated snapshot.
  // Other clients retain unknown top-level fields when saving their own results.
  const stored = snapshot.questionComments || {};
  const out = Object.assign(Object.create(null), stored);
  let upload = false, refresh = false;
  const ids = new Set(Object.keys(stored));
  for (let i=0; i<localStorage.length; i++) {
    const k=localStorage.key(i); if(k?.startsWith(prefix)) ids.add(decodeURIComponent(k.slice(prefix.length)));
  }
  for (const id of ids) {
    const local=read(id), remote=Object.hasOwn(stored,id)?stored[id]:null;
    const winner=newer(local,remote);
    if (!winner) continue;
    if (!remote || winner.revision !== remote.revision || winner.at !== remote.at) {out[id]=winner;upload=true;}
    if (!local || local.revision !== winner.revision || local.at !== winner.at) {write(id,winner);refresh=true;}
  }
  if(upload) snapshot.questionComments=out;
  if(refresh) changed();
  return upload;
}
export function control(id, sync, label='コメント') {
  if (typeof label==='number') label='問題 '+label+'のコメント';
  const node = document.createElement('details');
  node.className='quiz-personal-comment';
  if (/^tw26-\d+-\d+[ab]-/.test(id)) node.dataset.testZemi='true';
  const toggle=document.createElement('summary'), field=document.createElement('textarea');
  const status=document.createElement('small'), save=document.createElement('button');
  status.setAttribute('role','status'); save.type='button'; save.className='secondary'; save.textContent='保存';
  field.setAttribute('aria-label',label); field.rows=2; field.placeholder='この問題で気づいたことをメモ…';
  const refresh=()=>{const value=read(id);toggle.textContent='✎ '+label+(value?.text?'あり':'');return value;};
  let initial;
  const resize=()=>{if(node.open){field.style.height='auto';field.style.height=field.scrollHeight+4+'px';}};
  node.append(toggle,field,save,status);
  try {initial=refresh();field.value=initial?.text||'';}
  catch {toggle.textContent=label; node.append('このブラウザでは保存できません。');field.disabled=save.disabled=true;}
  observers.set(node,()=>{
    try{
      const value=refresh();
      if(field.value===(initial?.text||'')){ initial=value;field.value=value?.text||'';resize(); }
    }catch{}
  });
  field.oninput=()=>{status.textContent='未保存';resize();};
  node.ontoggle=()=>{if(node.open){try{const value=refresh();if(field.value===(initial?.text||'')){initial=value;field.value=value?.text||'';}}catch{}resize();}};
  save.onclick=()=>{
    try {
      const prior=read(id);
      if((prior?.revision||'')!==(initial?.revision||'') && field.value!==(prior?.text||'')){
        initial=prior;status.textContent='別の画面で更新されました。今の入力で上書きするなら、もう一度保存してください。';return;
      }
      const text=field.value.trim(); const next={text,at:Math.max(Date.now(),(prior?.at||0)+1),revision:crypto.randomUUID()};
      write(id,next);initial=next;field.value=text;refresh();resize();
      status.textContent=text?'この端末に保存しました。':'コメントを削除しました。';
      void Promise.resolve(sync()).catch(()=>{});changed();
    } catch {status.textContent='保存できませんでした。入力は残っています。';}
  };
  return node;
}
