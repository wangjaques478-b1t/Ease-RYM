"""Real DOM/Web Locks lifecycle test, using intercepted fixtures only."""
from pathlib import Path
import os, time
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
sources = '\n'.join((root/'extension/lib'/name).read_text(encoding='utf-8') for name in ['rating-playlists.js','rating-sync.js','rating-library.js'])
header = '<div class="header_profile_logged_in"><a class="header_profile_main" href="/~me">me</a></div>'
def row(title, slug, score):
    return f'<tr><td class="or_q_album"><a href="/artist/artist/">Artist</a><a href="/release/album/artist/{slug}">{title}</a></td><td class="or_q_rating"><img alt="{score:.2f} stars"></td><td class="or_q_review_td"><div class="or_q_review"><a href="/release/album/artist/reviewed">Review backlink</a><span class="rating_50"></span></div></td></tr>'
first = header+'<table><tr><td class="or_q_header">My collection</td></tr>'+row('Example','example',4.5)+'</table><span class="navspan"><a class="navlinknext" href="/collection/me/r0.5-5.0,ss.rd/2"></a></span>'
second = header+'<table><tr><td class="or_q_header">My collection</td></tr>'+row('Another','another',3)+'</table>'
other = header+'<a href="/~reviewer">Reviewer</a><a href="/collection/other/r0.5-5.0">Other ratings</a><h1>Browsing RYM</h1>'
setup = r'''(() => {
 const listeners=[];
 window.writes=[];window.user='7';window.syncActive=true;window.holdDetail=false;
 window.chrome={storage:{local:{
  get:async k=>({[k]:JSON.parse(localStorage.getItem(k)||'null')}),
  set:async obj=>{const changes={};for(const [k,v]of Object.entries(obj)){localStorage.setItem(k,JSON.stringify(v));changes[k]={newValue:v};}for(const fn of listeners)fn(changes,'local');}
 },onChanged:{addListener:f=>listeners.push(f),removeListener:f=>{const i=listeners.indexOf(f);if(i>=0)listeners.splice(i,1);}}}};
 window.addEventListener('storage',e=>{if(e.key)for(const fn of listeners)fn({[e.key]:{newValue:JSON.parse(e.newValue)}},'local');});
 window.addEventListener('DOMContentLoaded',()=>{
  window.lib=NERatingLibrary.create({fetchPage:async(url,{signal})=>new DOMParser().parseFromString(await (await fetch(url,{signal,credentials:'include'})).text(),'text/html')});lib.subscribe(v=>window.cacheView=v);lib.start();
 });
 window.addEventListener('pagehide',()=>lib.stop());
 window.music=async(path,options={})=>{
  const u=new URL(path,location.origin),body=options.body;
  if(u.pathname==='/playlists')return {ok:true,userId:user,playlists:[{id:'301',name:'我的高分'},{id:'302',name:'我的三星'}],more:false};
  if(u.pathname==='/search/album')return {ok:true,albums:[{id:u.searchParams.get('q').startsWith('Example')?1:2,name:u.searchParams.get('q').startsWith('Example')?'Example':'Another',artist:'Artist'}]};
  if(u.pathname==='/album/detail'){
   if(holdDetail)await new Promise(r=>window.releaseDetail=r);
   return {ok:true,album:{songs:[{id:101,name:'Intro'},{id:102,name:'Second'}]}};
  }
  if(u.pathname==='/playlist/add'){writes.push({path,body});return window.rejectWrite?{ok:false,uncertain:true,message:'写入结果未确认'}:{ok:true};}
  throw Error('Unexpected music request '+path);
 };
 window.openSync=async()=>{
  const key=NERatingPlaylists.bindingKey('netease',user);
  await chrome.storage.local.set({[key]:{'4.5':'301','3':'302'}});
  window.view=NERatingSync.createView({platform:'netease',call:music,back(){},active:()=>syncActive,library:lib});
  document.querySelector('#view')?.remove();view.element.id='view';document.body.append(view.element);view.render();await view.load();
 };
})();'''
with sync_playwright() as p:
    exe = Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    browser = p.chromium.launch(headless=True, executable_path=str(exe))
    context = browser.new_context(viewport={'width':1000,'height':900}); requests=[]; errors=[]
    def route(r):
        path = r.request.url.split('rateyourmusic.com',1)[1]
        if path.startswith('/collection/me/'):
            requests.append((path,time.monotonic())); body = second if path.endswith('/2') else first
        elif path.startswith('/collection/') and path != '/collection/other/rym/':
            raise AssertionError('Fetched another collection '+path)
        else:
            body = other
        r.fulfill(body='<!doctype html><title>RYM fixture</title>'+body,content_type='text/html')
    context.route('https://rateyourmusic.com/**',route)
    context.add_init_script(sources+'\n'+setup)
    a = context.new_page(); a.on('pageerror',lambda e: errors.append(str(e)))
    a.goto('https://rateyourmusic.com/genre/rock/',wait_until='networkidle')
    a.wait_for_function('window.cacheView?.scan?.pages===1')
    assert len(requests)==1
    a.goto('https://rateyourmusic.com/release/album/other/unrelated/',wait_until='networkidle')
    b = context.new_page(); b.on('pageerror',lambda e: errors.append(str(e)))
    b.goto('https://rateyourmusic.com/collection/other/rym/',wait_until='networkidle')
    b.wait_for_function('window.cacheView?.snapshot?.entries.length===2',timeout=18000)
    assert len(requests)==2,requests
    assert requests[1][1]-requests[0][1]>=4.8,requests
    assert requests[1][0].endswith('/2')
    assert a.evaluate('writes.length')==0 and b.evaluate('writes.length')==0
    b.evaluate('openSync()')
    panel = b.get_by_role('region',name='同步我的评分')
    expect(panel.locator('.sync-row')).to_have_count(2)
    panel.get_by_role('checkbox').nth(1).uncheck()
    expect(panel).to_contain_text('已同步 0 张 · 已选待同步 1 张')
    panel.get_by_role('checkbox').nth(1).check()
    panel.get_by_role('button',name='一键同步 2 张',exact=True).click()
    expect(panel).to_contain_text('✓ Example → 我的高分')
    expect(panel).to_contain_text('✓ Another → 我的三星',timeout=10000)
    expect(panel.get_by_role('button',name='所选专辑已同步',exact=True)).to_be_disabled()
    assert b.evaluate('writes.map(w=>w.body)')==[{'type':'song','id':101,'playlistId':'301','userId':'7'},{'type':'song','id':101,'playlistId':'302','userId':'7'}]
    b.evaluate('view.dispose();openSync()'); expect(panel).to_contain_text('已同步 2 张')
    b.evaluate('view.dispose();user="8";openSync()'); expect(panel).to_contain_text('已同步 0 张')
    b.evaluate('holdDetail=true')
    panel.get_by_role('button',name='一键同步 2 张',exact=True).click()
    b.wait_for_function('!!window.releaseDetail')
    b.evaluate('syncActive=false;view.dispose();holdDetail=false;releaseDetail()')
    b.wait_for_timeout(100); assert b.evaluate('writes.length')==2
    b.evaluate('syncActive=true;rejectWrite=true;openSync()')
    panel.get_by_role('button',name='一键同步 2 张',exact=True).click()
    expect(panel.locator('.status.error')).to_contain_text('写入结果未确认')
    b.wait_for_timeout(3200); assert b.evaluate('writes.length')==3
    assert not errors,errors
    print('PASS: real Collection DOM, own header, pagination, navigation resume, multiple tabs, 5s pacing, no automatic writes, bindings, first track, account scope, close cancellation and uncertain-write stop')
    context.close(); browser.close()
