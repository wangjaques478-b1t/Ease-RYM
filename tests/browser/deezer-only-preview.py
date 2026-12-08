"""Deezer-only backend -> review -> collapsed unmatched selector -> rating/list. Isolated; no real user writes."""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
with sync_playwright() as p:
 exe=Path(os.environ.get('LOCALAPPDATA',''))/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
 browser=p.chromium.launch(headless=True,executable_path=str(exe) if exe.exists() else None);page=browser.new_page(viewport={'width':390,'height':900});errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('https://rateyourmusic.com/**',lambda r:r.fulfill(content_type='text/html',body='<title>Fixture</title>'))
 page.goto('https://rateyourmusic.com/genre/rock/',wait_until='networkidle')
 for name in ['deezer.js','album-metadata.js','album-songs-jobs.js','album-songs-ui.js','rating-text.js','list-import.js','list-import-ui.js']:
  page.add_script_tag(path=str(root/'extension/lib'/name))
 page.evaluate('''async()=>{
 window.owner='me';window.data={legacy:{binding:'keep',cachedFirst:'Old first'}};window.requests=[];window.cacheWrites=0;window.opened=[];window.fakeTime=100000;
 window.open=(url)=>{opened.push(url);return null;};
 const storage={get:async k=>Object.fromEntries((Array.isArray(k)?k:[k]).map(x=>[x,data[x]])),set:async v=>{if(Object.keys(v).some(k=>k.startsWith('ne_deezer_representative_v1:')))cacheWrites++;Object.assign(data,structuredClone(v));}};
 window.service=NEAlbumMetadata.create({store:storage,now:()=>fakeTime,sleep:async ms=>{fakeTime+=ms;},request:async url=>{
  requests.push(url);const q=new URL(url).searchParams.get('q');
  return {ok:true,status:200,json:async()=>q.includes('Missing')?{data:[],total:0}:{data:[{id:1,title:'Wrong album hit',artist:{name:'A'},album:{id:5,title:'Other'}},{id:2,title:'Chosen representative',artist:{name:'A'},album:{id:9,title:'Album'}}],total:2}};
 }});
 const jobs=NEAlbumSongsJobs.create({service:()=>service});
 window.chrome={storage:{local:storage},runtime:{sendMessage:(msg,done)=>{jobs.handle(msg,'fixture').then(done,e=>done({ok:false,message:e.message}));}}};
 const entries=['Album','Missing one','Missing two','Album'].map((title,i)=>({title,artist:'A',score:4.5,position:i+1,url:'https://rateyourmusic.com/release/album/a/'+i+'/?private=strip'}));
 const library={get:async()=>({identity:{id:owner,username:owner,start:'https://rateyourmusic.com/collection/me/'},snapshot:{at:1,entries}}),subscribe:()=>()=>{}};
 window.view=NERatingText.createView({library,storage,back(){},active:()=>true,call:()=>{throw Error('No NetEase writes allowed');},cachedAlbums:async e=>NEAlbumSongsUI.cachedMany(storage,e)});
 document.body.append(view.element);await view.load();
 }''')
 assert page.get_by_role('combobox',name='专辑歌曲选择方式').count()==0
 assert page.get_by_role('button',name='用 iTunes 批量查代表曲').count()==0
 page.get_by_role('button',name='用 Deezer 查询代表曲',exact=True).click()
 expect(page.get_by_role('button',name='查看未匹配（2）',exact=True)).to_be_visible()
 assert page.locator('[aria-label="选择未匹配专辑"]').is_hidden()
 assert 'Missing one' not in page.locator('body').inner_text() and 'Missing two' not in page.locator('body').inner_text()
 assert page.evaluate('cacheWrites')==0 and page.evaluate('opened.length')==0
 page.get_by_role('button',name='查看未匹配（2）',exact=True).click()
 page.get_by_role('combobox',name='选择未匹配专辑').select_option('1')
 page.get_by_role('button',name='打开所选专辑',exact=True).click()
 assert page.evaluate('opened')==['https://rateyourmusic.com/release/album/a/2/']
 page.get_by_role('button',name='查看未匹配（2）',exact=True).click()
 assert page.locator('[aria-label="选择未匹配专辑"]').is_hidden()
 page.get_by_text('查看并核对匹配歌曲（2）',exact=True).click()
 page.get_by_role('checkbox').check();page.evaluate("owner='other'")
 page.get_by_role('button',name='保存已核对的 Deezer 歌曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('清单用户或评分范围已变化');assert page.evaluate('cacheWrites')==0
 page.evaluate("owner='me'")
 page.get_by_role('button',name='保存已核对的 Deezer 歌曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('已保存 1 张代表曲');assert page.evaluate('cacheWrites')==1
 assert page.get_by_role('button',name='查看未匹配（2）',exact=True).is_visible()
 page.get_by_role('button',name='用已核对代表曲生成星级文本',exact=True).click()
 expect(page.get_by_role('textbox',name='RYM · 4.5 星迁移文本')).to_have_value('Chosen representative - A\nChosen representative - A')
 assert page.evaluate('view.state.excluded.length')==2 and page.evaluate('view.state.failures.length')==0
 assert len(page.evaluate('requests'))==3
 assert page.evaluate('data.legacy')=={'binding':'keep','cachedFirst':'Old first'}
 page.evaluate('''()=>{
 view.dispose();view.element.remove();
 const source='https://rateyourmusic.com/list/user/test/',entries=[{type:'album',title:'Album',artist:'A',position:1,url:'https://rateyourmusic.com/release/album/a/album/'},{type:'album',title:'Missing one',artist:'A',position:2,url:'https://rateyourmusic.com/release/album/a/missing/'},{type:'song',title:'Single',artist:'A',position:3}];
 const el=(tag,props={},children=[])=>{const n=document.createElement(tag);for(const [k,v]of Object.entries(props)){if(k==='text')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else if(v!==undefined)n.setAttribute(k,v);}for(const c of Array.isArray(children)?children:[children])n.append(c);return n;};
 window.listBox=document.createElement('div');document.body.append(listBox);
 window.list=NEListImportUI.create({el,bridge:()=>{throw Error('No alternate source allowed');},render:()=>listBox.replaceChildren(list.render()),login:()=>({loggedIn:false}),storage:chrome.storage.local,scope:async()=>'pure',doc:document,url:source,
 model:{...NEListImport,canonical:()=>source,pageNumber:()=>1,parse:()=>({entries:entries.map(e=>({...e})),next:null})},active:()=>true,fetchPage:()=>{throw Error('No RYM album request');},lookupAlbum:()=>{throw Error('No fallback allowed');}});
 listBox.append(list.render());
 }''')
 page.get_by_role('button',name='用 Deezer 查询代表曲',exact=True).click()
 expect(page.get_by_role('button',name='查看未匹配（1）',exact=True)).to_be_visible()
 page.get_by_role('button',name='生成迁移文本',exact=True).click();page.wait_for_function('list.state.migration.ready')
 assert page.evaluate('list.state.migration.text')=='Chosen representative - A\nSingle - A'
 assert len(page.evaluate('requests'))==4
 assert all('api.deezer.com/search/track?' in u for u in page.evaluate('requests'))
 page.evaluate("()=>{chrome.runtime.sendMessage=(msg,done)=>done({ok:false,message:'未知消息类型'});}")
 page.get_by_role('button',name='用 Deezer 查询代表曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('扩展后台仍是旧版本，请重新加载原 Ease RYM')
 assert len(page.evaluate('requests'))==4
 assert page.locator('body').evaluate('(e)=>e.scrollWidth<=innerWidth')
 assert not errors,errors
 print(json.dumps({'fixture_only':True,'provider':'Deezer only','requests':4,'unmatched_collapsed':True,'select_and_open':True,'account_guard':True,'rating_order_and_scores':True,'list_cache_and_skip':True,'legacy_data_preserved':True,'errors':errors}))
 browser.close()
