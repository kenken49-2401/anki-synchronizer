// Use the quiz's own submit handler so timeouts, correct/wrong results,
// review marks, sync and saved rounds continue through one code path.
export function installAutoWordOrder(root = document) {
  root.addEventListener('click', event => {
    const chip = event.target?.closest?.('.order-line:not(.order-selected) button');
    if (!chip || chip.disabled) return;
    const form = chip.closest('form');
    if (!form?.querySelector('.order-selected')) return;
    setTimeout(() => {
      // Clicking a chip repaints the pool synchronously. When no unused
      // tokens remain, the built-in reorder form enables its submit button.
      if (!form.isConnected || form.querySelector('fieldset')?.disabled) return;
      const check = form.querySelector('button[type="submit"]');
      if (!check || check.disabled || form.querySelector('.order-line:not(.order-selected) button')) return;
      form.requestSubmit(check);
    }, 0);
  }, true);
}

// Complex variants use the unchanged printed pool. A missing word is authored
// by the learner; inflections can be edited before a chip is placed; an unused
// word remains visible. The native submit callback still owns grading and sync.
export function constrainedOrderForm(q, pos, submit, drafts) {
  const {mode,size}=q.orderRules;
  const form=document.createElement('form');
  form.className='constrained-order';
  const fieldset=document.createElement('fieldset');
  fieldset.className='exam-fields';
  const mk=(tag,txt,klass='')=>{const e=document.createElement(tag);e.textContent=txt;if(klass)e.className=klass;return e};
  const sel=mk('div','','order-line order-selected'), pool=mk('div','','order-line order-pool');
  sel.setAttribute('aria-label','選択した語句');pool.setAttribute('aria-label','語群');
  const controls=mk('div','','order-edit-controls');
  const editor=mk('div','','order-edit-controls');
  const help=mk('span','','muted');help.setAttribute('role','status');
  const old=drafts.get(pos);
  const picked=Array.isArray(old)?old.filter(x=>x && typeof x==='object' && typeof x.v==='string' && Number.isInteger(x.i)).map(x=>({...x})):[];
  const order=q.chunks.map((_,i)=>i);
  for(let i=order.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]]}
  let editing=false,editingId=null,locked=false;
  const save=()=>{drafts.set(pos,picked.map(x=>({...x})))};
  const btn=(txt,fn,klass='secondary')=>{const b=mk('button',txt,klass);b.type='button';b.addEventListener('click',fn);return b};
  function add(i,value){
    if(locked||fieldset.disabled||picked.some(x=>x.i===i))return;
    picked.push({i,v:value});save();editingId=null;editing=false;paint();
    if(picked.length===size){locked=true;submit([picked.map(x=>x.v).join(' '),picked.map(x=>x.i===-1?'□':q.chunks[x.i]).join(' ')]);}
    else (pool.querySelector('button')??controls.querySelector('button'))?.focus({preventScroll:true});
  }
  function paint(){
    editor.replaceChildren();sel.replaceChildren();pool.replaceChildren();controls.replaceChildren();help.textContent='';
    if(!picked.length)sel.append(mk('span','ここに英文が入ります','muted'));
    for(const [j,x] of picked.entries()){
      sel.append(btn(x.v,()=>{if(locked)return;picked.splice(j,1);editingId=null;save();paint()},'primary'));
    }
    if(mode==='edit'){
      const toggle=btn(editing?'語形変更をやめる':'語形を変えて追加',()=>{editing=!editing;editingId=null;paint()});
      toggle.setAttribute('aria-pressed',String(editing));controls.append(toggle);
      if(editing)help.textContent='語形を変える語句を選んでください。';
    }
    for(const i of order.filter(i=>!picked.some(x=>x.i===i))){
      pool.append(btn(q.chunks[i],()=>{if(editing && mode==='edit'){editingId=i;paint()}else add(i,q.chunks[i])}));
    }
    if(mode==='add'&&!picked.some(x=>x.i===-1)){
      pool.append(btn('＋ 補う1語',()=>{editingId=-1;paint()}));
    }
    if(editingId!==null){
      const i=editingId;
      const label=mk('label',i<0?'補う1語':'変更後の語形（'+q.chunks[i]+'）');
      const input=document.createElement('input');input.type='text';input.lang='en';
      input.autocomplete='off';input.setAttribute('autocapitalize','none');input.spellcheck=false;
      input.value=i<0?'':q.chunks[i];label.append(input);
      const accept=()=>{let t=input.value.normalize('NFKC').trim().replace(/[’‘]/g,"'").replace(/\s+/g,' ');
        if(!/^[A-Za-z]+(?:['-][A-Za-z]+)*(?: [A-Za-z]+(?:['-][A-Za-z]+)*)*$/.test(t) || (i<0 && t.includes(' '))){
          help.textContent=i<0?'英単語を1語入力してください。':'変更後の英語を入力してください。';input.focus();return;
        }add(i,t);
      };
      input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();accept()}});
      editor.append(label,btn('この語で追加',accept,'primary'),btn('キャンセル',()=>{editingId=null;editing=false;paint()}));
      input.focus({preventScroll:true});input.select();
    }
  }
  form.addEventListener('submit',e=>e.preventDefault());
  fieldset.append(mk('legend','英文'),sel,controls,pool,editor,help);form.append(fieldset);paint();
  return {form,fieldset};
}
