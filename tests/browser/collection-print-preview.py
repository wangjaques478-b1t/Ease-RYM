"""Historical model UI regression script; current fixture is synthetic."""
from pathlib import Path
import os,json,base64
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
from print_fixture import print_html
sample=print_html()
with sync_playwright() as p:
 exe=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
 browser=p.chromium.launch(headless=True,executable_path=str(exe));page=browser.new_page(viewport={'width':440,'height':1000});errors=[];requests=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 header='<div class="header_profile_logged_in"><a class="header_profile_main" href="/~FixtureUser">Me</a></div>'
 def route(r):
  if '/collection_p/' in r.request.url:
   requests.append(r.request.url);r.fulfill(content_type='text/html',body=sample.replace('/r3.5,ss.','/r0.5-5.0,ss.') if r.request.url.endswith('/r0.5-5.0') else sample)
  else:r.fulfill(content_type='text/html',body=header)
 page.route('https://rateyourmusic.com/**',route)
 for n in ['rating-sync.js','collection-print.js','rating-library.js','manual-first-track.js','rating-text.js']:
  page.add_init_script((root/'extension/lib'/n).read_text(encoding='utf-8'))
 page.add_init_script('''(() => {window.addEventListener('DOMContentLoaded',async()=>{
 window.data={};window.calls=0;window.lookups=0;window.copied='';
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>copied=t}});
 const listeners=[];window.chrome={storage:{onChanged:{addListener:f=>listeners.push(f),removeListener(){}},local:{get:async k=>Object.fromEntries((Array.isArray(k)?k:[k]).map(x=>[x,data[x]])),set:async v=>{Object.assign(data,v);for(const f of listeners)f(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,{newValue:x}])),'local');}}}};
 window.lib=NERatingLibrary.create({printMode:true,fetchPage:async u=>new DOMParser().parseFromString(await(await fetch(u)).text(),'text/html')});lib.start();
 window.view=NERatingText.createView({library:lib,lookupAlbum:async()=>{lookups++;throw Error('No per-album query allowed');},
 cachedAlbums:async entries=>entries.map(e=>{const k='ne_album_metadata_v1:'+JSON.stringify([e.title.toLowerCase(),e.artist.toLowerCase()]);return data[k]?{ok:true,found:true,...data[k].result}:null;}),
 call:async()=>{calls++;throw Error('No music requests allowed');},active:()=>true,back(){}});document.body.append(view.element);await view.load();
 });})();''')
 page.goto('https://rateyourmusic.com/genre/rock/',wait_until='networkidle');assert len(requests)==0
 page.get_by_role('combobox',name='打印清单评分范围').select_option('r3.5')
 page.get_by_role('button',name='读取所选打印清单',exact=True).click()
 expect(page.locator('body')).to_contain_text('125 张已评分专辑')
 actual=page.evaluate('view.state.cache.snapshot.entries')
 assert len(actual)==125 and all(x['score']==3.5 for x in actual)
 assert actual[0]['title']=='Fixture Album 0'
 assert any(x['artist']=='Fixture Artist A & Fixture Artist B' for x in actual)
 assert len(requests)==1 and requests[0].endswith('/r3.5')
 page.get_by_role('button',name='复制整份打印清单与提示词',exact=True).click()
 page.wait_for_function("copied.includes('Fixture Album 0')")
 assert page.evaluate('copied.split("\\n").length')==127
 # Import all 125 model answers in reverse order: original list order and scores must survive.
 answer='艺人\t专辑\t第一首歌\n'+'\n'.join(x['artist']+'\t'+x['title']+'\tTest Intro '+str(i) for i,x in reversed(list(enumerate(actual))))
 page.get_by_role('textbox',name='模型首曲回答',exact=True).fill(answer)
 page.get_by_role('button',name='解析并预览模型回答',exact=True).click()
 expect(page.locator('body')).to_contain_text('解析 125 行；匹配 125 行')
 page.get_by_role('checkbox',name='我已核对首曲，将这些匹配结果保存到本机缓存（不会提交歌单）').check()
 page.get_by_role('button',name='确认保存已核对的首曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('已保存 125 张首曲')
 page.get_by_role('button',name='用已核对首曲生成星级文本',exact=True).click()
 expect(page.get_by_role('textbox',name='RYM · 3.5 星迁移文本')).to_have_value('\n'.join('Test Intro '+str(i)+' - '+x['artist'] for i,x in enumerate(actual)))
 assert page.evaluate('calls')==0 and page.evaluate('lookups')==0
 page.get_by_role('combobox',name='打印清单评分范围').select_option('r0.5-5.0')
 expect(page.locator('body')).not_to_contain_text('125 张已评分专辑')
 assert page.evaluate('view.state.groups.length')==0
 page.get_by_role('button',name='读取所选打印清单',exact=True).click()
 expect(page.locator('body')).to_contain_text('125 张已评分专辑')
 assert len(requests)==2
 page.get_by_role('combobox',name='打印清单评分范围').select_option('r3.5')
 expect(page.locator('body')).to_contain_text('125 张已评分专辑');assert len(requests)==2
 # The synthetic saved HTML is parsed inertly, with its original source filter.
 page.get_by_role('button',name='读取所选打印清单',exact=True).click()
 expect(page.locator('body')).to_contain_text('冷却中')
 page.get_by_label('导入已保存的 RYM 打印页 HTML').set_input_files(str(Path(os.environ.get('RYM_PRINT_SAMPLE',{'name':'fixture.html','mimeType':'text/html','buffer':sample.encode()}))))
 expect(page.locator('body')).to_contain_text('125 张已评分专辑')
 # Invalid numeric rating or foreign account is not accepted as an incomplete cache.
 page.evaluate('window.sampleHTML='+json.dumps(sample))
 result=page.evaluate('''() => {
 const p=new DOMParser();let caught=0;
 const bad=p.parseFromString(sampleHTML,'text/html');bad.querySelector('td.or_q_rating').textContent='';
 try{NECollectionPrint.parse(bad,'https://rateyourmusic.com/collection_p/FixtureUser/r3.5');}catch(e){caught++;}
 try{NECollectionPrint.parse(p.parseFromString(sampleHTML,'text/html'),'https://rateyourmusic.com/collection_p/Other/r3.5');}catch(e){caught++;}
 const mixed=p.parseFromString(sampleHTML.replaceAll('/r3.5,ss.','/r0.5-5.0,ss.'),'text/html');mixed.querySelector('td.or_q_rating').textContent='4.5';
 const all=NECollectionPrint.parse(mixed,'https://rateyourmusic.com/collection_p/FixtureUser/r0.5-5.0');
 return {caught,count:all.entries.length,first:all.entries[0].score,second:all.entries[1].score};
 }''')
 assert result=={'caught':2,'count':125,'first':4.5,'second':3.5}
 assert not errors,errors
 print(json.dumps({'fixture_rows':125,'real_filter':3.5,'joint_artists':'preserved','page_requests':len(requests),'original_order':True,'per_album_queries':0,'music_requests':0,'scope_isolation':True,'inert_html_import':True,'mixed_score_fixture':result,'errors':errors}))
 # Exercise the actual manifest scripts on the header-free print page too.
 prod=browser.new_page(viewport={'width':1000,'height':950});prod_errors=[]
 prod.on('pageerror',lambda e:prod_errors.append(str(e)))
 prod.route('https://rateyourmusic.com/**',lambda r:r.fulfill(content_type='text/html',body=sample))
 icon='data:image/png;base64,'+base64.b64encode((root/'extension/icons/icon32.png').read_bytes()).decode()
 stub='''(() => {window.prodCalls=[];const data={};window.chrome={storage:{local:{get:async k=>Object.fromEntries((Array.isArray(k)?k:[k]).map(x=>[x,data[x]])),set:async v=>Object.assign(data,v)},onChanged:{addListener(){},removeListener(){}}},runtime:{getURL:()=>ICON,sendMessage:(msg,cb)=>{if(!cb)return;if(msg.type==='getSettings'){cb({mode:'pure',musicProvider:'qq',playMode:'web'});return;}prodCalls.push(msg);cb({ok:true,loggedIn:false});}}};})();'''.replace('ICON',json.dumps(icon))
 manifest=json.loads((root/'extension/manifest.json').read_text(encoding='utf-8'))
 prod.add_init_script(stub+'\n'+'\n'.join((root/'extension'/name).read_text(encoding='utf-8') for name in manifest['content_scripts'][0]['js']))
 prod.goto('https://rateyourmusic.com/collection_p/FixtureUser/r3.5',wait_until='networkidle')
 prod.get_by_role('button',name='整批处理评分清单',exact=True).click()
 expect(prod.get_by_role('region',name='同步我的评分')).to_contain_text('125 张已评分专辑')
 assert not any('/search/' in x.get('path','') or x.get('type')=='qqApi' for x in prod.evaluate('prodCalls'))
 assert not prod_errors,prod_errors
 print('PASS: actual manifest print-page entry, no header required, no album or QQ search')
 browser.close()
