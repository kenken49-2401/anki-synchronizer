// Opt-in import of confirmed paper-exam results. No keys/grades are shipped.
export const TYPE = 'english-testzemi-exam-correct-v1';
export const TYPE_V2 = 'english-testzemi-exam-correct-v2';
const PREFIX = 'review-test-app:personal-exam-correct:v1:';
const V2_KEY = 'review-test-app:personal-exam-correct:v2';
const FIELD = 'personalExamCorrectV1';
const V2_FIELD = 'personalExamCorrectV2';
const valid = id => typeof id === 'string' && /^tw26-\d{1,2}-\d[ab]-[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(id);
const conflict = () => Error('本番正解の訂正版（同じ版番号）の内容が一致しません。どちらも変更していません。');
const malformed = () => Error('教材・設問ID・版番号が一致する本番正解ファイルを選んでください。');
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
export function examCredits(bank, storage) {
  const allowed = new Set((bank?.sections ?? []).flatMap(s => s.questions.map(q => q.id)).filter(valid));
  let legacy, ids, canonical, broken;
  function normalize(record) {
    if(record?.revision!==2 || !Array.isArray(record.confirmedIds) || record.confirmedIds.length>5000 ||
       record.confirmedIds.some(id=>!allowed.has(id)) || !Array.isArray(record.withdrawnIds) ||
       record.withdrawnIds.length>5000 || record.withdrawnIds.some(id=>!allowed.has(id)||record.confirmedIds.includes(id))) throw malformed();
    return {revision:2,confirmedIds:[...new Set(record.confirmedIds)].sort(),withdrawnIds:[...new Set(record.withdrawnIds)].sort()};
  }
  function effective() {
    if(broken) return new Set();
    if(!canonical) return legacy;
    const withdrawn=new Set(canonical.withdrawnIds);
    return new Set([...legacy,...canonical.confirmedIds].filter(id=>!withdrawn.has(id)));
  }
  function refresh() {
    const next = new Set(); canonical=null; broken=false;
    try {
      for(let i=0; i<storage?.length; i++) {
        const k=storage.key(i);
        if(k?.startsWith(PREFIX) && storage.getItem(k)==='1' && allowed.has(k.slice(PREFIX.length))) next.add(k.slice(PREFIX.length));
      }
      const saved=storage?.getItem(V2_KEY);
      if(saved!=null) canonical=normalize(JSON.parse(saved));
    } catch { broken=true; }
    legacy=next;
    // A malformed or inaccessible canonical record must not resurrect v1.
    ids=effective();
  }
  function add(id) {
    if(legacy.has(id)) return 0;
    if(!storage) throw Error('保存先が利用できません。');
    storage.setItem(PREFIX+id,'1'); legacy.add(id); ids=effective();
    return 1;
  }
  function install(record) {
    if(!storage) throw Error('保存先が利用できません。');
    // Exactly one localStorage write for the authoritative correction.
    storage.setItem(V2_KEY, JSON.stringify(record));
    canonical=record; broken=false; ids=effective();
  }
  refresh();
  return {
    refresh,
    get size(){return ids.size},
    get revision(){return canonical?.revision??(broken?null:1)},
    importFile(data) {
      refresh();
      if(broken) throw Error('保存済みの本番正解訂正版を確認できません。記録は変更していません。');
      if(data?.type===TYPE_V2) {
        const record=normalize(data);
        if(canonical && !same(canonical,record)) throw conflict();
        if(canonical) return 0;
        const count=record.confirmedIds.filter(id=>!ids.has(id)).length;
        install(record);
        return count;
      }
      if(data?.type!==TYPE || !Array.isArray(data.confirmedIds) || !data.confirmedIds.length ||
         data.confirmedIds.length>5000 || data.confirmedIds.some(id=>!allowed.has(id))) throw malformed();
      const before=ids.size;
      [...new Set(data.confirmedIds)].forEach(add);
      // Keep independent v1 additions, never revive explicit withdrawals.
      return ids.size-before;
    },
    count(q,raw) {
      if(!ids.has(q.id)) return raw;
      // UI-only baseline: no lastAt, duration, daily log or synthetic quiz session.
      return {...raw,attempts:(raw.attempts??0)+1,correct:(raw.correct??0)+1,lastCorrect:raw.lastCorrect??true};
    },
    merge(snapshot) {
      // Called only inside the existing encrypted sync round trip (including conflict retries).
      refresh();
      if(broken) throw Error('保存済みの本番正解訂正版を確認できません。記録は変更していません。');
      let uploadV2=false;
      if(Object.hasOwn(snapshot,V2_FIELD)) {
        const record=normalize(snapshot[V2_FIELD]);
        if(canonical && !same(canonical,record)) throw conflict();
        if(!canonical) install(record);
      } else if(canonical) {
        uploadV2=true;
      }
      const remote=snapshot[FIELD]??[];
      if(!Array.isArray(remote) || remote.some(id=>!valid(id))) return false;
      const all=new Set(remote);
      for(const id of all) if(allowed.has(id)) add(id);
      const upload=[...legacy].some(id=>!all.has(id));
      if(upload) snapshot[FIELD]=[...new Set([...all,...legacy])].sort();
      if(uploadV2) snapshot[V2_FIELD]=canonical;
      return upload || uploadV2;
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
    status.setAttribute('role','status'); status.textContent=feedback || (credits.revision===2?'訂正版（第2版）登録済み：'+credits.size+'問。訂正された正解は復活しません。':credits.revision===null?'保存済み訂正版の状態を確認できません。':'登録済み：'+credits.size+'問。再取り込みしても重複しません。');
    file.onchange=async()=>{
      try {
        const f=file.files[0]; if(!f) return;
        if(f.size>256*1024) throw Error('ファイルが大きすぎます。');
        const data=JSON.parse(await f.text()), before=credits.size;
        const n=credits.importFile(data);
        feedback=credits.revision===2
          ? (data.type===TYPE_V2?'訂正版（第2版）を適用：'+credits.size+'問（新規 '+n+'問・除外 '+Math.max(0,before+n-credits.size)+'問）。':'旧版を取り込みました（訂正された正解は除外）。新規 '+n+'問、合計 '+credits.size+'問。')
          : '新規 '+n+'問、登録済み合計 '+credits.size+'問。';
        feedback+=' クイズの演習履歴・時間は変更していません。';
        status.textContent=feedback;
        // Re-render current stats, without leaving the page or making an external request.
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch(e){status.textContent='取り込めませんでした。'+(e.message||'');}
      finally {file.value='';}
    };
    details.append(title,label,status);details.open=!!feedback;root.append(details);
  };
  new MutationObserver(mount).observe(root,{childList:true,subtree:true});
  window.addEventListener('storage',e=>{if(!e.key||(e.key.startsWith(PREFIX)||e.key===V2_KEY)) credits.refresh();});
  mount();
}
