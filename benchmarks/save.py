"""Run from repo root with Python Playwright and CHROMIUM pointing to Chromium. No network."""
from playwright.sync_api import sync_playwright
import os,subprocess,json,mimetypes,sys
from pathlib import Path
from urllib.parse import urlsplit
atlas=Path('web/study-atlas.html').exists()
base='65cabc9a5b45caae93eef78001e810cbcae74190' if atlas else 'dbc2175e8eb9fb70c3ccd45506f11cb0e121546b'
def serve(route,old):
    u=urlsplit(route.request.url)
    if u.hostname!='localhost' or '..' in u.path:return route.abort()
    path=('web/' if atlas else '')+u.path[1:]
    if not Path(path).is_file():return route.fulfill(status=404)
    body=subprocess.check_output(['git','show',base+':'+path]) if old else Path(path).read_bytes()
    route.fulfill(body=body,content_type=mimetypes.guess_type(path)[0] or 'text/plain')
mock="""
let real=window.fetch;
window.db={schema_version:1,studies:[],tasks:[],scores:[],padding:'x'.repeat(65536)};
window.sha='a'.repeat(40);
window.calls=[];
window.fetch=async(url,opt={})=>{
 if(!String(url).startsWith('https://api.github.com/'))return real(url,opt);
 calls.push(opt.method||'GET');
 await new Promise(r=>setTimeout(r,50));
 let reply=(v,status=200)=>new Response(JSON.stringify(v),{status});
 if(opt.method==='PUT'){
   let p=JSON.parse(opt.body);
   if(p.sha!==sha)return reply({},409);
   window.db=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p.content),c=>c.charCodeAt(0))));
   window.sha='b'.repeat(40);
   let response=reply({content:{sha}});
   window.put=performance.now()-start;
   return response;
 }
 if(url.includes('study.enc'))return reply({sha:'9c540539d6206131178fbff1d08ed36369c6da38'});
 if(url.includes('/contents/'))return reply({type:'file',encoding:'base64',sha,content:btoa(JSON.stringify(db))});
 return reply({private:true,full_name:'kenken49-2401/study-atlas-data'});
};
"""
def run(old):
    p=b.new_page()
    p.set_default_timeout(3500)
    p.route('**/*',lambda r:serve(r,old))
    p.add_init_script(mock)
    p.goto('http://localhost/'+('study-atlas.html#data' if atlas else 'index.html'))
    if atlas:
        p.fill('#cloudToken','fixture')
        p.uncheck('#rememberConnection')
        p.click('#cloudConnect')
        p.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('接続しました')")
        assert p.evaluate("studyBridge.replace({...studyBridge.get(),padding:'y'.repeat(65536)})")
    else:
        p.wait_for_selector('#submit-save:enabled')
        p.click('#token-summary')
        p.fill('[name=token]','fixture')
        p.uncheck('[name=rememberToken]')
        p.check('[name=confirmZero]')
    p.evaluate("""a=>{
      calls.length=0;
      let status=document.querySelector(a?'#cloudStatus':'#save-status');
      new MutationObserver(()=>{if(status.textContent.includes(a?'同期済み':'保存しました'))window.ui=performance.now()-start}).observe(status,{childList:true});
      document.querySelector(a?'#cloudSave':'#submit-save').addEventListener('click',()=>window.start=performance.now(),true)
    }""",atlas)
    p.click('#cloudSave' if atlas else '#submit-save')
    try:p.wait_for_function('window.ui && window.put')
    except Exception:
        print(p.evaluate("[calls,document.querySelector('#cloudStatus,#save-status').textContent]"),file=sys.stderr)
        raise
    result=p.evaluate("({put,ui,calls,bytes:new TextEncoder().encode(JSON.stringify(db)).length})")
    p.close()
    return result
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'))
    for i in range(int(sys.argv[1]) if len(sys.argv)>1 else 20):
        for old in ([True,False] if i%2==0 else [False,True]):
            print(json.dumps(dict(pair=i,old=old,browser=b.version,**run(old))),flush=True)
    b.close()
