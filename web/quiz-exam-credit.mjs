// Opt-in import of confirmed paper-exam results. No keys/grades are shipped.
export const TYPE = 'english-testzemi-exam-correct-v1';
const PREFIX = 'review-test-app:personal-exam-correct:v1:';
const FIELD = 'personalExamCorrectV1';
const valid = id => typeof id === 'string' && /^tw26-\d{1,2}-\d[ab]-[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(id);
export function examCredits(bank, storage) {
  const allowed = new Set((bank?.sections ?? []).flatMap(s => s.questions.map(q => q.id)).filter(valid));
  let ids;
  function refresh() {
    const next = new Set();
    try {
      for(let i=0; i<storage?.length; i++) {
        const k=storage.key(i);
        if(k?.startsWith(PREFIX) && storage.getItem(k)==='1' && allowed.has(k.slice(PREFIX.length))) next.add(k.slice(PREFIX.length));
      }
    } catch { /* Ordinary practice must remain available without storage. */ }
    ids=next;
  }
  function add(id) {
    if(ids.has(id)) return 0;
    if(!storage) throw Error('保存先が利用できません。');
    storage.setItem(PREFIX+id,'1'); ids.add(id); return 1;
  }
  refresh();
  return {
    refresh,
    get size(){return ids.size},
    importFile(data) {
      if(data?.type!==TYPE || !Array.isArray(data.confirmedIds) || !data.confirmedIds.length ||
         data.confirmedIds.length>5000 || data.confirmedIds.some(id=>!allowed.has(id))) throw Error('教材・設問IDが一致する本番正解ファイルを選んでください。');
      return [...new Set(data.confirmedIds)].reduce((n,id)=>n+add(id),0);
    },
    count(q,raw) {
      if(!ids.has(q.id)) return raw;
      // UI-only baseline: no lastAt, duration, daily log or synthetic quiz session.
      return {...raw,attempts:(raw.attempts??0)+1,correct:(raw.correct??0)+1,lastCorrect:raw.lastCorrect??true};
    },
    merge(snapshot) {
      // Called only inside the existing encrypted sync round trip (including conflict retries).
      const remote=snapshot[FIELD]??[];
      if(!Array.isArray(remote) || remote.some(id=>!valid(id))) return false;
      refresh();
      const all=new Set(remote);
      for(const id of all) if(allowed.has(id)) add(id);
      const upload=[...ids].some(id=>!all.has(id));
      if(upload) snapshot[FIELD]=[...new Set([...all,...ids])].sort();
      return upload;
    },
  };
}
export function mountImport(credits,root) {
  let feedback='';
  const mount=()=>{
    if(location.hash!=='#stats'|| !root.querySelector('h1,h2') || root.querySelector('[data-exam-import]')) return;
    const details=document.createElement('details'); details.className='panel'; details.dataset.examImport='';
    const title=document.createElement('summary'); title.textContent='紙のテストゼミで正解した問題を取り込む';
    const label=document.createElement('label'),file=document.createElement('input'),status=document.createElement('p');
    file.type='file';file.accept='.json,application/json';label.textContent='本人用の正解記録（JSON）';label.append(file);
    status.setAttribute('role','status'); status.textContent=feedback || ('登録済み：'+credits.size+'問。再取り込みしても重複しません。');
    file.onchange=async()=>{
      try {
        const f=file.files[0]; if(!f) return;
        if(f.size>256*1024) throw Error('ファイルが大きすぎます。');
        const n=credits.importFile(JSON.parse(await f.text()));
        feedback='新規 '+n+'問、登録済み合計 '+credits.size+'問。クイズの演習履歴・時間は変更していません。';
        status.textContent=feedback;
        // Re-render current stats, without leaving the page or making an external request.
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch(e){status.textContent='取り込めませんでした。'+(e.message||'');}
      finally {file.value='';}
    };
    details.append(title,label,status);details.open=!!feedback;root.append(details);
  };
  new MutationObserver(mount).observe(root,{childList:true,subtree:true});
  window.addEventListener('storage',e=>{if(!e.key||e.key.startsWith(PREFIX)) credits.refresh();});
  mount();
}
