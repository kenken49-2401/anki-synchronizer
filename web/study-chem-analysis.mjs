// Private test-seminar comparison. No per-user records are bundled or persisted here.
const fmt = x => Number.isFinite(x) ? String(Math.round(x * 10) / 10) : '—';
const rate = (points, max) => Number.isFinite(points) && max > 0 ? 100 * points / max : null;
const pct = x => Number.isFinite(x) ? fmt(x) + '%' : '未確認';
const gap = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? (x > y ? '+' : '') + fmt(x-y) + 'pt' : '未比較';
const node = (tag, s) => {const e=document.createElement(tag); if(s!=null)e.textContent=s;return e;};
const exactStars = r => typeof r.difficultyStars==='string' && r.difficultyStars ? r.difficultyStars : null;
const starText = r => exactStars(r) ?? (r.difficultyNote ? '原解説に記載なし' : '未確認');
const option = (select, label, value) => {const v=node('option',label);v.value=value;select.append(v);};
function bar(label, value, details, kind){
  const root=node('div');root.className='chem-line chem-'+kind;
  const caption=node('div');caption.append(node('span',label),node('strong',details));root.append(caption);
  if(Number.isFinite(value)){const track=node('div'),fill=node('div');track.className='chem-track';track.setAttribute('aria-hidden','true');fill.style.width=Math.min(100,Math.max(0,value))+'%';track.append(fill);root.append(track);}
  return root;
}
function by(items,key){const m=new Map();for(const item of items){const k=key(item);if(!m.has(k))m.set(k,[]);m.get(k).push(item);}return m;}
function badge(a,b){
  const d=Number.isFinite(a)&&Number.isFinite(b)?Math.round((a-b)*10)/10:null;
  const result=node('span',d===null?'比較データなし':d===0?'平均と同じ':gap(a,b)+(d>0?' 平均より上':' 平均より下'));
  result.className='chem-badge '+(d>0?'chem-up':d<0?'chem-down':'');return result;
}
export function installChemAnalysis(host, load){
  if(!host)return ()=>{};
  const wrap=node('details');wrap.className='chem-comparison';
  const summary=node('summary','化学テストゼミ｜得点率・分野分析');
  const body=node('div'), status=node('p');status.setAttribute('role','status');status.className='chem-status';wrap.append(summary,status,body);host.after(wrap);
  const style=node('style',`
  #scores[data-exam-format=common] .chem-comparison{display:none}
  .chem-comparison{--cb:#d0d9e3;--ca:#f4f7fa;--cc:#fff;--cm:#45556a;--cs:#1959af;--cg:#863a12;--ct:#e4eaf0;--cup:#175d42;--cup-bg:#e4f5ec;--cdn:#862c19;--cdn-bg:#fcece4;margin:1rem 0;padding:clamp(.6rem,2vw,1.15rem);border:1px solid var(--cb);border-radius:1rem;background:var(--ca);min-width:0;overflow-wrap:anywhere}
  html[data-theme=dark] .chem-comparison{--cb:#3b495a;--ca:#151e28;--cc:#202c3a;--cm:#c1cfdf;--cs:#91bfff;--cg:#ffad7c;--ct:#374657;--cup:#acf3c9;--cup-bg:#243f37;--cdn:#ffbcaa;--cdn-bg:#542d27}
  .chem-comparison *, .chem-comparison *::before{box-sizing:border-box}
  .chem-comparison summary,.chem-comparison button{min-height:44px;cursor:pointer;text-align:start;max-width:100%;white-space:normal}
  .chem-comparison summary{padding:.62rem .15rem;font-weight:700;line-height:1.38}
  .chem-comparison>summary{font-size:clamp(1.05rem,2vw,1.25rem)}
  .chem-comparison .chem-status:empty{display:none}
  .chem-comparison p{line-height:1.48;margin:.4rem 0}.chem-comparison h3{margin:1.15rem 0 .45rem;line-height:1.25}.chem-comparison h4{margin:0;font-size:.97rem}
  .chem-comparison .chem-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:.6rem;list-style:none;padding:0;margin:.5rem 0}
  .chem-comparison .chem-card,.chem-comparison .chem-fold,.chem-comparison .chem-insight{min-width:0;padding:.7rem;background:var(--cc);border:1px solid var(--cb);border-radius:.75rem}
  #scores .chem-comparison .chem-card{display:block;padding:.75rem}.chem-comparison .chem-caption{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.35rem;margin-bottom:.4rem}
  .chem-comparison .chem-badge{display:inline-block;padding:.22rem .45rem;border-radius:.4rem;background:var(--ca);font-size:.75rem;font-weight:700;color:var(--cm)}
  .chem-comparison .chem-up{color:var(--cup);background:var(--cup-bg)}.chem-comparison .chem-down{color:var(--cdn);background:var(--cdn-bg)}
  .chem-comparison .chem-line{margin:.35rem 0;font-size:.85rem}.chem-line>div:first-child{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 .4rem}
  .chem-comparison .chem-self{color:var(--cs)}.chem-comparison .chem-class{color:var(--cg)}.chem-comparison .chem-line strong{font-variant-numeric:tabular-nums}
  .chem-comparison .chem-track{height:.38rem;margin:.2rem 0 .45rem;background:var(--ct);border-radius:1rem;overflow:hidden}
  .chem-comparison .chem-track div{height:100%;background:currentColor;border-radius:1rem}
  .chem-comparison .chem-note,.chem-comparison .chem-status,.chem-comparison small{font-size:.77rem;color:var(--cm)}
  .chem-comparison .chem-note{margin-top:.42rem}.chem-comparison .chem-meta summary{font-size:.78rem;color:var(--cm);font-weight:500}
  #scores .chem-comparison button.chem-jump{margin-top:.38rem;width:100%;background:var(--ca);color:inherit;border:1px solid var(--cb);border-radius:.55rem;padding:.45rem;font-size:.85rem}
  .chem-comparison .chem-insights{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:.55rem;margin:.4rem 0}
  .chem-comparison .chem-insight{border-inline-start:.24rem solid var(--cb)}.chem-comparison .chem-insight[data-t=review]{border-inline-start-color:var(--cdn)}.chem-comparison .chem-insight[data-t=strength]{border-inline-start-color:var(--cup)}
  .chem-comparison .chem-insight h4{margin-top:.4rem}.chem-comparison .chem-insight p{font-size:.86rem}
  .chem-comparison .chem-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:.5rem}
  .chem-comparison label{min-width:0;font-size:.81rem;color:var(--cm)}
  .chem-comparison select,.chem-comparison input{display:block;width:100%;min-width:0;max-width:100%;min-height:44px;font-size:16px;color:inherit;background:var(--cc);border:1px solid var(--cb);border-radius:.5rem;padding:.35rem}
  .chem-comparison .chem-fold{margin:.35rem 0;padding:.12rem .55rem;background:transparent}
  .chem-comparison .chem-fold>.chem-fold{margin-bottom:.5rem}.chem-comparison .chem-count{font-size:.8rem;color:var(--cm)}
  `);wrap.append(style);
  let generation=0,loaded=false;
  function reset(){generation++;loaded=false;wrap.open=false;body.replaceChildren();status.textContent='';}
  wrap.ontoggle=async()=>{
    if(!wrap.open||loaded)return;
    loaded=true;const serial=++generation;status.textContent='非公開の成績を読み込み中…';
    try{const data=await load();if(serial!==generation)return;
      if(data?.schemaVersion!==1||!Array.isArray(data.rounds)||!Array.isArray(data.items))throw Error('データの形式を確認できませんでした。');
      status.textContent='青：本人　橙：クラス平均。得点率は部分点込み。★・☆は解説資料の印刷どおり。得点率とは別です。';render(data);
    }catch(e){if(serial!==generation)return;loaded=false;status.textContent=e.message||'読み込みに失敗しました。';
      const retry=node('button','再読み込み');retry.type='button';retry.onclick=()=>{body.replaceChildren();wrap.ontoggle()};body.replaceChildren(retry);}
  };
  function render(data){
    body.replaceChildren();
    const nav=node('nav');nav.className='chem-filters';
    const toReview=node('button','得意・復習ポイントへ'),toItems=node('button','小問別の比較へ');
    function jump(from,to){from.className='chem-jump';from.type='button';from.onclick=()=>{to.tabIndex=-1;to.focus({preventScroll:true});to.scrollIntoView({block:'start'});};}
    if(data.insights?.items?.length)nav.append(toReview);nav.append(toItems);body.append(nav);
    const heading=node('h3','各回の成績'), cards=node('ol'), earlier=node('ol'), archive=node('details');
    cards.className=earlier.className='chem-grid';archive.className='chem-fold';
    body.append(heading,cards);
    if(data.rounds.length>3){archive.append(node('summary','以前の成績 '+(data.rounds.length-3)+'回'),earlier);body.append(archive);}
    const points=(earned,max,missing)=>Number.isFinite(earned)?earned+'/'+max+'点（'+pct(rate(earned,max))+'）':missing;
    function caption(target,title,earned,avg){const div=node('div');div.className='chem-caption';div.append(node('h4',title),badge(earned,avg));target.append(div);}
    function meta(target,lines){const d=node('details');d.className='chem-meta';d.append(node('summary','出典・集計内訳'));for(const ln of lines.filter(Boolean))d.append(node('p',ln));d.classList.add('chem-note');target.append(d);}
    for(const [index,r] of [...data.rounds].reverse().entries()){
      const card=node('li'),self=rate(r.earned,r.max),avg=rate(r.average,r.max);card.className='chem-card';
      caption(card,r.round,self,avg);
      card.append(bar('本人',self,points(r.earned,r.max,'未確認'),'self'),bar('クラス平均',avg,points(r.average,r.max,'資料なし'),'class'));
      if(r.n||r.submitted){const n=node('p','集計 '+(r.n??'不明')+'名 ／ 提出 '+(r.submitted??'不明')+'名');n.className='chem-note';card.append(n);}
      const go=node('button',r.round+'の小問を確認');go.className='chem-jump';go.type='button';
      go.onclick=()=>{round.value=r.round;subset.value='';stars.value='';keyword.value='';draw();round.focus({preventScroll:true});detailTitle.scrollIntoView({block:'start'});};
      card.append(go);meta(card,[r.source&&'出典：'+r.source]);(index<3?cards:earlier).append(card);
    }
    if(data.insights?.items?.length){
      const title=node('h3','得意・不得意と次に解き直す問題'),notes=node('div');notes.className='chem-insights';body.append(title,notes);jump(toReview,title);
      for(const term of ['review','strength']){
        const pool=data.insights.items.filter(i=>/強み/.test(i.type)===(term==='strength'));
        for(const item of pool){const a=node('article'),chip=node('span',item.type);chip.className='chem-badge '+(term==='strength'?'chem-up':'chem-down');a.className='chem-insight';a.dataset.t=term;
          a.append(chip,node('h4',item.title),node('p','次の演習：'+item.next));meta(a,[item.evidence,'出典：'+(item.sources??[]).map(s=>'IMG_'+s).join('・')]);notes.append(a);}
      }
      const limits=node('details');limits.className='chem-meta chem-note';limits.append(node('summary','集計の注意点'));for(const t of data.insights.caveats??[])limits.append(node('p',t));body.append(limits);
    }
    const controls=node('div'),detailTitle=node('h3','小問別の比較');controls.className='chem-filters';body.append(detailTitle,controls);jump(toItems,detailTitle);
    function field(label,e){e.setAttribute('aria-label',label);const l=node('label',label);l.append(e);controls.append(l);return e;}
    const round=field('回',node('select'));option(round,'すべての回','');for(const r of data.rounds)option(round,r.round,r.round);
    const subset=field('表示する項目',node('select'));for(const [label,key] of [['すべて',''],['本人・クラスの両方あり','both'],['クラス平均未満','below'],['未確認項目あり','missing']])option(subset,label,key);
    const stars=field('原資料の難易度',node('select'));option(stars,'すべて','');
    for(const mark of ['★','★☆','★★','★★☆','★★★'])option(stars,mark,mark);
    option(stars,'星の記載なし・未確認','none');
    const keyword=field('分野・設問で絞る',node('input'));keyword.type='search';keyword.placeholder='例：浸透圧';
    const count=node('p'),results=node('div');count.className='chem-count';count.setAttribute('aria-live','polite');body.append(count,results);
    function fold(name,list,open){const section=node('details');section.open=open;section.className='chem-fold';section.append(node('summary',name+' · '+list.length+'項目'));return section;}
    function draw(){
      results.replaceChildren();const query=keyword.value.trim().normalize('NFKC').toLowerCase(),items=data.items.filter(r=>{
        const self=rate(r.earned,r.max),both=Number.isFinite(self)&&Number.isFinite(r.pct);
        const marks=exactStars(r)?.match(/[★☆]+/g)??[];
        return (!stars.value||(stars.value==='none'?!marks.length:marks.includes(stars.value)))&&(!round.value||r.round===round.value)&&(!subset.value||(subset.value==='both'?both:subset.value==='below'?both&&self<r.pct:!both))
          && [r.primary,...(r.secondary??[]),r.name,r.item,`第${r.major}問 ${r.item}`].some(v=>String(v??'').normalize('NFKC').toLowerCase().includes(query));});
      count.textContent=items.length+'項目'+(items.length?'。回・大問を開いて確認できます。':'。条件に一致する項目はありません。');
      const byRound=by(items,r=>r.round);
      for(const [rname,rlist] of byRound){const parent=fold(rname,rlist,Boolean(round.value||query||subset.value||stars.value)),n=data.rounds.find(x=>x.round===rname)?.n;
        results.append(parent);
        for(const [major,list] of by(rlist,r=>r.major)){
          const group=fold('第'+major+'問',list,Boolean(query||subset.value||stars.value));parent.append(group);
          function cards(){if(group.childElementCount>1||!group.open||!group.isConnected)return;
            const host=node('ol');host.className='chem-grid';group.append(host);
            for(const r of list){const card=node('li'),self=rate(r.earned,r.max);card.className='chem-card';
              const src=[...new Set([r.selfSource,r.statSource].filter(Boolean))].join(' / ')||r.tagSource;
              caption(card,[r.part,r.item].filter(Boolean).join(' ')+'｜'+(r.name||r.primary),self,r.pct);
              const level=node('p',r.round+' テストゼミ ｜ 原資料の難易度：'+starText(r));level.className='chem-note';card.append(level);
              card.append(bar('本人',self,points(r.earned,r.max,'未確認'),'self'),bar('クラス得点率',r.pct,pct(r.pct),'class'));
              const nline=node('p','満点者 '+(Number.isFinite(r.full)&&n?r.full+'/'+n+'名（'+pct(rate(r.full,n))+'）':'未確認'));nline.className='chem-note';card.append(nline);
              meta(card,[r.difficultySource&&'難易度の出典：'+r.difficultySource,'分野：'+[r.primary,...(r.secondary??[])].join('・'),src&&'出典：'+src]);host.append(card);
            }
          }
          group.addEventListener('toggle',cards);cards();
        }
      }
    }
    round.onchange=subset.onchange=stars.onchange=keyword.oninput=draw;draw();
  }
  return reset;
}

