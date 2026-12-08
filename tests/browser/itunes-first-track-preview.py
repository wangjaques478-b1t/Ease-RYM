"""Isolated iTunes engine -> job -> review UI -> existing rating cache/text flow. No real music writes."""
from pathlib import Path
import json,os
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
with sync_playwright() as p:
 exe=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
 browser=p.chromium.launch(headless=True,executable_path=str(exe));page=browser.new_page(viewport={'width':390,'height':900});errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('https://rateyourmusic.com/**',lambda route:route.fulfill(content_type='text/html',body='<title>Fixture</title>'))
 page.goto('https://rateyourmusic.com/genre/rock/',wait_until='networkidle')
 for name in ['itunes-catalog.js','album-metadata.js','itunes-jobs.js','manual-first-track.js','itunes-first-track-ui.js','rating-text.js','list-import.js','list-import-ui.js']:
  page.add_script_tag(path=str(root/'extension/lib'/name))
 page.evaluate('''async()=>{
 window.data={};window.writes=0;window.requests=[];window.owner='me';window.fakeTime=100000;
 const storage={get:async k=>Object.fromEntries((Array.isArray(k)?k:[k]).map(x=>[x,data[x]])),set:async v=>{if(Object.keys(v).some(k=>k.startsWith('ne_album_metadata_v1:')))writes++;Object.assign(data,structuredClone(v));}};
 const album=(id,title)=>({wrapperType:'collection',collectionId:id,collectionName:title,artistName:'A',artistId:7,releaseDate:'2000-01-01',trackCount:2});
 const service=NEAlbumMetadata.create({store:storage,now:()=>fakeTime,sleep:async ms=>{fakeTime+=ms;},request:async url=>{
  const u=new URL(url);requests.push(url);let results;
  if(u.pathname==='/search'&&u.searchParams.get('entity')==='song')results=[
   {wrapperType:'track',kind:'song',collectionId:99,collectionName:'Elsewhere',artistName:'A',trackName:'Wrong album hit',discNumber:1,trackNumber:1},
   {wrapperType:'track',kind:'song',collectionId:11,collectionName:'Album',artistName:'A',trackName:'Ranked song',discNumber:1,trackNumber:5}];
  else if(u.searchParams.get('entity')==='musicArtist')results=[{artistId:7,artistName:'A'}];
  else if(u.searchParams.get('entity')==='album')results=[album(11,'Album'),album(12,'0'),album(13,'0'),album(14,'Later')];
  else results=[{wrapperType:'track',kind:'song',collectionId:11,discNumber:1,trackNumber:1,trackName:'Intro',artistName:'A'},
   {wrapperType:'track',kind:'song',collectionId:12,discNumber:1,trackNumber:1,trackName:'Live first',artistName:'A'},
   {wrapperType:'track',kind:'song',collectionId:13,discNumber:1,trackNumber:1,trackName:'Studio first',artistName:'A'},
   {wrapperType:'track',kind:'song',collectionId:14,discNumber:1,trackNumber:2,trackName:'Wrong later song',artistName:'A'}];
  return {ok:true,status:200,json:async()=>({results})};}});
 const jobs=NEItunesJobs.create({service:()=>service});
 window.chrome={runtime:{sendMessage:(msg,done)=>{if(msg.type==='api')throw Error('No music mutation permitted');jobs.handle(msg,'fixture').then(done,e=>done({ok:false,message:e.message}));}},storage:{local:storage}};
 const entries=['Album','0','Missing','Later'].map((title,i)=>({title,artist:'A',score:4.5,url:'https://rateyourmusic.com/release/album/a/'+i+'/'}));
 const library={get:async()=>({printMode:true,filter:'r4.5',identity:{id:owner,username:owner,start:'https://rateyourmusic.com/collection_p/me/r4.5'},snapshot:{at:1,entries}}),subscribe:()=>()=>{}};
 window.view=NERatingText.createView({library,storage,back(){},active:()=>true,call:()=>{throw Error('No NetEase access');},cachedAlbums:async values=>values.map(e=>{const hit=data['ne_album_metadata_v1:'+JSON.stringify([e.title.toLowerCase(),e.artist.toLowerCase()])];return hit?{ok:true,found:true,...hit.result}:null;})});
 document.body.append(view.element);await view.load();
 }''')
 page.get_by_role('combobox',name='专辑歌曲选择方式').select_option('first')
 page.get_by_role('button',name='用 iTunes 批量查询首曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('已跳过：A / Missing')
 expect(page.locator('body')).to_contain_text('已跳过：A / Later')
 assert page.evaluate('writes')==0
 panel=page.locator('details').filter(has=page.get_by_role('button',name='用 iTunes 批量查询首曲',exact=True)).first
 panel.get_by_role('checkbox').check();panel.get_by_role('button',name='保存已核对的 iTunes 歌曲',exact=True).click()
 expect(panel).to_contain_text('请填写单一、已确认的首曲歌名');assert page.evaluate('writes')==0
 page.get_by_role('combobox',name='0发行版本').select_option('1')
 panel.get_by_role('button',name='保存已核对的 iTunes 歌曲',exact=True).click()
 expect(panel).to_contain_text('已保存 2 张首曲');assert page.evaluate('writes')==1
 page.get_by_role('button',name='用已核对首曲生成星级文本',exact=True).click()
 expect(page.get_by_role('textbox',name='RYM · 4.5 星迁移文本')).to_have_value('Intro - A\nStudio first - A')
 assert page.evaluate('view.state.excluded.length')==2
 assert page.evaluate('view.state.failures.length')==0
 assert page.evaluate("Object.values(data).filter(x=>x.result?.provider==='iTunes').length")==4
 assert len(page.evaluate('requests'))==3
 # The list entry uses the same panel and cache, skips only confirmed missing albums and preserves songs.
 page.evaluate('''()=>{
 view.dispose();view.element.remove();
 const entries=[{type:'album',artist:'A',title:'Album',position:1},{type:'album',artist:'A',title:'Missing',position:2},{type:'song',artist:'A',title:'Single',position:3}];
 const source='https://rateyourmusic.com/list/user/fixture/';
 const el=(tag,props={},children=[])=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(props)){if(k==='text')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else if(v!==undefined)n.setAttribute(k,v);}for(const c of Array.isArray(children)?children:[children])n.append(c);return n;};
 window.listBox=document.createElement('div');document.body.append(listBox);
 window.listView=NEListImportUI.create({el,bridge:()=>{throw Error('No music API allowed');},render:()=>{listBox.replaceChildren(listView.render());},login:()=>({loggedIn:false}),storage:chrome.storage.local,scope:async()=>'pure',doc:document,url:source,
  model:{...NEListImport,canonical:()=>source,pageNumber:()=>1,parse:()=>({entries:entries.map(e=>({...e})),next:null})},active:()=>true,fetchPage:()=>{throw Error('No RYM network allowed');},
  lookupAlbum:async e=>{const hit=data['ne_album_metadata_v1:'+JSON.stringify([e.title.toLowerCase(),e.artist.toLowerCase()])];if(!hit)throw Error('Unmatched should have been skipped');return {ok:true,found:true,...hit.result};}});
 listBox.append(listView.render());
 }''')
 page.get_by_role('combobox',name='专辑歌曲选择方式').select_option('first')
 page.get_by_role('button',name='用 iTunes 批量查询首曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('已跳过：A / Missing')
 page.get_by_role('button',name='生成迁移文本',exact=True).click()
 page.wait_for_function('listView.state.migration.ready')
 assert page.evaluate('listView.state.migration.text')=='Intro - A\nSingle - A'
 assert len(page.evaluate('listView.state.migration.excluded'))==1
 assert len(page.evaluate('requests'))==3
 # Representative mode searches songs first, saves into its own cache and leaves the prior first track intact.
 page.get_by_role('combobox',name='专辑歌曲选择方式').select_option('representative')
 page.get_by_role('button',name='用 iTunes 批量查代表曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('按搜索顺序选择，不代表播放热度排名')
 rep=page.locator('details').filter(has=page.get_by_role('button',name='用 iTunes 批量查代表曲',exact=True)).first
 rep.get_by_role('checkbox').check();rep.get_by_role('button',name='保存已核对的 iTunes 歌曲',exact=True).click()
 expect(rep).to_contain_text('已保存 1 张代表曲')
 page.get_by_role('button',name='生成迁移文本',exact=True).click()
 page.wait_for_function('listView.state.migration.ready')
 assert page.evaluate('listView.state.migration.text')=='Ranked song - A\nSingle - A'
 assert page.evaluate('data[\'ne_album_metadata_v1:["album","a"]\'].result.title')=='Intro'
 assert page.evaluate('data[\'ne_album_representative_v1:["album","a"]\'].result.title')=='Ranked song'
 assert len(page.evaluate('requests'))==5
 # Rating generation must prefer the representative cache even when a first-track cache callback exists.
 page.evaluate('''async()=>{
 listView.destroy();listBox.remove();
 const entries=[{title:'Album',artist:'A',score:4.5},{title:'Missing',artist:'A',score:4.5}];
 const library={get:async()=>({printMode:true,filter:'r4.5',identity:{id:'me',username:'me',start:'https://rateyourmusic.com/collection_p/me/r4.5'},snapshot:{at:1,entries}}),subscribe:()=>()=>{}};
 window.repRating=NERatingText.createView({library,storage:chrome.storage.local,active:()=>true,back(){},call:()=>{throw Error('No playlist writes');},cachedAlbums:async()=>[{ok:true,found:true,title:'Original first cache',artist:'A'},null]});
 document.body.append(repRating.element);await repRating.load();
 }''')
 page.get_by_role('button',name='用 iTunes 批量查代表曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('复用缓存：A / Album → Ranked song')
 page.get_by_role('button',name='用已核对代表曲生成星级文本',exact=True).click()
 expect(page.get_by_role('textbox',name='RYM · 4.5 星迁移文本')).to_have_value('Ranked song - A')
 assert page.evaluate('repRating.state.excluded.length')==1
 assert len(page.evaluate('requests'))==6
 # A newly opened page talking to an old worker must require reload instead of saving into the wrong cache.
 page.evaluate("()=>{window.oldMessages=[];chrome.runtime.sendMessage=(msg,done)=>{oldMessages.push(msg.type);done({ok:true,id:msg.id});};}")
 page.get_by_role('button',name='用 iTunes 批量查代表曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('扩展后台版本不匹配')
 assert page.evaluate("oldMessages.includes('itunesStop')")
 assert not page.evaluate("oldMessages.includes('itunesStatus')")
 assert not errors,errors
 print(json.dumps({'fixture_only':True,'network_requests':6,'review_before_cache':True,'version_selected':True,'unmatched_skipped':2,'rating_text_order_preserved':True,'list_cache_and_skip':True,'representative_cache_isolation':True,'rating_representative_cache':True,'old_worker_guard':True,'errors':errors}))
 browser.close()
