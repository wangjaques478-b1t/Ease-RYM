"""Read-only page-context request and legacy 403 cooldown transition; isolated fixtures only."""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
from print_fixture import print_html
sample=print_html()
with sync_playwright() as p:
 exe=Path(os.environ.get('LOCALAPPDATA',''))/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
 browser=p.chromium.launch(headless=True,executable_path=str(exe) if exe.exists() else None);page=browser.new_page();requests=[];mode='normal'
 def route(r):
  if '/collection_p/' in r.request.url:
   requests.append(r.request.url)
   r.fulfill(content_type='text/html',body=sample if mode=='normal' else '<title>Just a moment</title><form id="challenge-form"></form>')
  else:r.fulfill(content_type='text/html',body='<title>Normal RYM Page</title><h1>Rock</h1>')
 page.route('https://rateyourmusic.com/**',route)
 page.goto('https://rateyourmusic.com/genre/rock/',wait_until='networkidle')
 for name in ['collection-print.js','print-request.js','rating-sync.js','rating-library.js']:
  page.add_script_tag(path=str(root/'extension/lib'/name))
 result=page.evaluate("async()=>{const r=await NEPrintRequest.readInPage('https://rateyourmusic.com/collection_p/FixtureUser/r3.5');return {ok:r.ok,via:r.via,count:NECollectionPrint.parse(new DOMParser().parseFromString(r.html,'text/html'),r.url).entries.length};}")
 assert result=={'ok':True,'via':'rym-page','count':125}
 assert page.url=='https://rateyourmusic.com/genre/rock/' and len(requests)==1
 page.evaluate("document.title='Just a moment'")
 current=page.evaluate("()=>NEPrintRequest.readInPage('https://rateyourmusic.com/collection_p/FixtureUser/r3.5')")
 assert current['needsVerification'] and len(requests)==1
 page.evaluate("document.title='Normal RYM Page'");mode='challenge'
 response=page.evaluate("()=>NEPrintRequest.readInPage('https://rateyourmusic.com/collection_p/FixtureUser/r3.5')")
 assert response['status']==403 and response['needsVerification'] and len(requests)==2
 page.evaluate('window.sampleHTML='+json.dumps(sample))
 migration=page.evaluate('''async()=>{
 const source=NECollectionPrint.scope('https://rateyourmusic.com/collection_p/FixtureUser/r3.5');let count=0,availability=0;
 const key='ease_rym_print_v1:'+source.identity.id+':r3.5',data={[key]:{error:'RYM 后台读取失败（HTTP 403）。旧提示',nextAllowedAt:Date.now()+900000}};
 const storage={get:async k=>({[k]:data[k]}),set:async values=>Object.assign(data,values)};
 const lib=NERatingLibrary.create({printMode:true,sourceIdentity:()=>source.identity,storage,
  retryLegacy403:async()=>{availability++;return true;},fetchPage:async()=>{count++;return new DOMParser().parseFromString(sampleHTML,'text/html');}});
 await lib.selectPrint('r3.5');await lib.readPrint();
 const restored=(await lib.get()).snapshot.entries.length;
 data[key]={error:'RYM 普通页内读取失败（HTTP 429）',errorStatus:429,errorVia:'rym-page',nextAllowedAt:Date.now()+900000,snapshot:data[key].snapshot};
 let rejected=false;try{await lib.readPrint();}catch(e){rejected=true;}
 const preserved=(await lib.get()).snapshot.entries.length;
 lib.stop();return {count,availability,restored,rejected,preserved};
 }''')
 assert migration=={'count':1,'availability':1,'restored':125,'rejected':True,'preserved':125}
 print(json.dumps({'same_origin_request':result,'ordinary_page_unchanged':True,'new_tabs':0,'challenge_detected_without_solving':True,'legacy_403_transition':migration}))
 browser.close()
