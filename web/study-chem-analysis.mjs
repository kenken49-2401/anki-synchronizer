// Private test-seminar comparison. No per-user records are bundled or persisted here.
const fmt = x => Number.isFinite(x) ? String(Math.round(x * 10) / 10) : '—';
const rate = (points, max) => Number.isFinite(points) && max > 0 ? 100 * points / max : null;
const pct = x => Number.isFinite(x) ? fmt(x) + '%' : '未確認';
const gap = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? (x > y ? '+' : '') + fmt(x-y) + 'pt' : '未比較';
const node = (tag, s) => {const e=document.createElement(tag); if(s!=null)e.textContent=s;return e;};
const option = (select, label, value) => {const v=node('option',label);v.value=value;select.append(v);};
function row(host, title, parts, source) {
  const li=node('li'), heading=node('strong',title), list=node('dl'); li.append(heading);
  for(const [term,value] of parts){const group=node('div');group.append(node('dt',term),node('dd',value));list.append(group);}
  li.append(list);if(source)li.append(node('small','出典：'+source));host.append(li);
}
export function installChemAnalysis(host, load){
  if(!host)return ()=>{};
  const wrap=node('details');wrap.className='chem-comparison';
  const summary=node('summary','化学テストゼミ｜得点率・分野分析');
  const body=node('div'), status=node('p');status.setAttribute('role','status');wrap.append(summary,status,body);host.after(wrap);
  const style=node('style',`
  #scores[data-exam-format=common] .chem-comparison{display:none}
  .chem-comparison{margin:1rem 0;padding:.8rem;border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:.8rem}
  .chem-comparison summary{cursor:pointer;font-weight:700}.chem-comparison ol{list-style:none;padding:0}
  .chem-comparison li,.chem-comparison article{border-block-start:1px solid color-mix(in srgb,currentColor 20%,transparent);padding:.7rem 0;overflow-wrap:anywhere}
  .chem-comparison dl{display:flex;gap:.45rem 1.2rem;flex-wrap:wrap;margin:.25rem 0}
  .chem-comparison dt,.chem-comparison small{font-size:.8rem;opacity:.85}.chem-comparison dd{margin:0;font-variant-numeric:tabular-nums}
  .chem-comparison .chem-filters{display:flex;align-items:end;gap:.55rem;flex-wrap:wrap}.chem-comparison label{max-width:100%}
  .chem-comparison select,.chem-comparison input{max-width:100%;font-size:16px}.chem-comparison h4{margin:.4rem 0}
  `);wrap.append(style);
  let generation=0,loaded=false;
  function reset(){generation++;loaded=false;wrap.open=false;body.replaceChildren();status.textContent='';}
  wrap.ontoggle=async()=>{
    if(!wrap.open||loaded)return;
    loaded=true;const serial=++generation;status.textContent='非公開の成績を読み込み中…';
    try{const data=await load();if(serial!==generation)return;
      if(data?.schemaVersion!==1||!Array.isArray(data.rounds)||!Array.isArray(data.items))throw Error('データの形式を確認できませんでした。');
      status.textContent='得点率は部分点込み。満点率は満点人数÷集計人数。未確認の値は0に含めません。';render(data);
    }catch(e){if(serial!==generation)return;loaded=false;status.textContent=e.message||'読み込みに失敗しました。';
      const retry=node('button','再読み込み');retry.type='button';retry.onclick=()=>{body.replaceChildren();wrap.ontoggle()};body.replaceChildren(retry);}
  };
  function render(data){
    body.replaceChildren();const heading=node('h3','各回の成績'), rounds=node('ol');body.append(heading,rounds);
    for(const r of data.rounds)row(rounds,r.round,[['本人',Number.isFinite(r.earned)?r.earned+'/'+r.max+'点（'+pct(rate(r.earned,r.max))+'）':'未確認'],['クラス平均',Number.isFinite(r.average)?r.average+'/'+r.max+'点（'+pct(rate(r.average,r.max))+'）':'資料なし'],['得点率差',gap(rate(r.earned,r.max),rate(r.average,r.max))],['集計／提出',(r.n??'不明')+'／'+(r.submitted??'不明')+'名']],r.source);
    if(data.insights?.items?.length){
      const panel=node('details');panel.append(node('summary','得意・不得意と次に解き直す問題'));
      for(const item of data.insights.items){const a=node('article');a.append(node('h4',item.type+'｜'+item.title),node('p',item.evidence),node('p','次の演習：'+item.next),node('small','出典：'+item.sources.map(s=>'IMG_'+s).join('・')));panel.append(a);}
      for(const t of data.insights.caveats??[])panel.append(node('p',t));body.append(panel);
    }
    const controls=node('div');controls.className='chem-filters';body.append(node('h3','小問別の比較'),controls);
    function field(label,e){e.setAttribute('aria-label',label);const l=node('label',label);l.append(e);controls.append(l);return e;}
    const round=field('回',node('select'));option(round,'すべて','');for(const r of data.rounds)option(round,r.round,r.round);
    const subset=field('表示する項目',node('select'));for(const [label,key] of [['すべて',''],['本人・クラスの両方あり','both'],['クラス平均未満','below'],['未確認項目あり','missing']])option(subset,label,key);
    const keyword=field('分野・設問で絞る',node('input'));keyword.type='search';keyword.placeholder='例：浸透圧';
    const count=node('p'), results=node('ol');count.setAttribute('aria-live','polite');body.append(count,results);
    function draw(){
      results.replaceChildren();const items=data.items.filter(r=>{
        const self=rate(r.earned,r.max),both=Number.isFinite(self)&&Number.isFinite(r.pct);
        return (!round.value||r.round===round.value)&&(!subset.value||(subset.value==='both'?both:subset.value==='below'?both&&self<r.pct:!both))
          && [r.primary,...(r.secondary??[]),r.name,r.item].some(v=>String(v??'').includes(keyword.value.trim()));});
      count.textContent=items.length+'項目'+(items.length?'':'。条件に一致する項目はありません。');
      for(const r of items){const n=data.rounds.find(x=>x.round===r.round)?.n,self=rate(r.earned,r.max);
        const src=[...new Set([r.selfSource,r.statSource].filter(Boolean))].join(' / ')||r.tagSource;
        row(results,r.round+' 第'+r.major+'問 '+r.item+'｜'+(r.name||r.primary),[['分野',[r.primary,...(r.secondary??[])].join('・')],['本人',Number.isFinite(self)?r.earned+'/'+r.max+'点（'+pct(self)+'）':'未確認'],['クラス得点率',pct(r.pct)],['差',gap(self,r.pct)],['満点人数／集計人数',Number.isFinite(r.full)&&n?r.full+'/'+n+'名（'+pct(rate(r.full,n))+'）':'未確認']],src);}
    }
    round.onchange=subset.onchange=keyword.oninput=draw;draw();
  }
  return reset;
}
