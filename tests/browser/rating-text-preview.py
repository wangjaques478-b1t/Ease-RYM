"""RYM track HTML to reviewed rating text batches; all traffic stays in fixtures."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import os
root=Path(__file__).resolve().parents[2]
setup=r'''(() => {
 const data={};window.calls=[];window.writes=[];window.owner='me';window.user='7';window.fail=true;
 window.chrome={storage:{local:{get:async k=>({[k]:data[k]}),set:async obj=>Object.assign(data,obj)}}};
 window.addEventListener('DOMContentLoaded',()=>{
 const snapshot={at:1,entries:[{title:'A',artist:'Artist',score:4.5,url:location.origin+'/release/album/artist/a/'},
 {title:'B',artist:'Artist',score:3,url:location.origin+'/release/album/artist/b/'}]};
 const library={get:async()=>({identity:{id:owner,start:location.origin+'/collection/'+owner+'/r0.5-5.0',username:owner},snapshot}),subscribe:()=>()=>{}};
 const lookup=NERYMFirstTrack.create({base:location.href,storage:chrome.storage.local,fetchPage:async url=>{
   if(fail&&url.endsWith('/b/'))throw Error('RYM fixture failure');
   return new DOMParser().parseFromString(await(await fetch(url)).text(),'text/html');
 },external:async()=>({ok:false,message:'No external requests'})});
 const service=NEMigrationService.create({scope:'rating_text_browser',account:async()=>({userId:user}),
 store:{get:async k=>data[k],set:async(k,v)=>{data[k]=structuredClone(v);}},call:async(path,payload)=>{
   writes.push({path,payload});return {status:200,json:{code:200,data:path.endsWith('/create')?{taskId:'77'}:[{taskId:'77',progress:10}]}};
 }});
 const call=async(path,args={})=>{calls.push(path);
   if(path==='/login/status')return {loggedIn:true,profile:{userId:user}};
   if(path==='/playlist/migrate/submit')return service.submit(args.body);
   if(path.startsWith('/playlist/migrate/status?'))return service.status(new URL(path,location.origin).searchParams.get('requestId'));
   throw Error('Unexpected API '+path);
 };
 window.make=async()=>{document.querySelector('#view')?.remove();window.view=NERatingText.createView({library,call,lookupAlbum:e=>{window.lookups=(window.lookups||0)+1;if(window.hardBlocked)return Promise.reject(Object.assign(Error('站点要求验证'),{batchPaused:true,url:e.url}));return lookup.resolve(e);},back(){},active:()=>true,copy:async text=>{window.copied=text;}});
 view.element.id='view';document.body.append(view.element);await view.load();};make();
 });
})();'''
with sync_playwright() as p:
    exe=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    browser=p.chromium.launch(headless=True,executable_path=str(exe));page=browser.new_page(viewport={'width':390,'height':900});errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def route(r):
        name='A Intro' if '/a/' in r.request.url else 'B Intro'
        r.fulfill(content_type='text/html',body='<title>RYM fixture</title><div id="tracks"><table><tr><td class="tracklist_num">1.</td><td class="tracklist_title"><span itemprop="name">'+name+'</span></td></tr><tr><td class="tracklist_num">2.</td><td class="tracklist_title">Wrong Second Song</td></tr></table></div>')
    page.route('https://rateyourmusic.com/**',route)
    for name in ['rym-first-track.js','migration-service.js','rating-text.js']:page.add_init_script((root/'extension/lib'/name).read_text(encoding='utf-8'))
    page.add_init_script(setup);page.goto('https://rateyourmusic.com/genre/rock/',wait_until='networkidle')
    page.evaluate('hardBlocked=true')
    page.get_by_role('button',name='生成按星级分组的迁移文本',exact=True).click()
    expect(page.locator('#view')).to_contain_text('2 张尚未读取，不是曲目失败')
    assert page.evaluate('view.state.failures.length')==0 and page.evaluate('lookups')<=3
    assert page.locator('textarea').count()==0
    page.evaluate('hardBlocked=false')
    page.get_by_role('button',name='继续读取未完成项',exact=True).click()
    expect(page.get_by_text('1 张首曲失败，完整核对前不会提供迁移清单',exact=True)).to_be_visible()
    assert page.locator('textarea').count()==0;assert page.evaluate('calls.length')==0
    page.get_by_role('button',name='确认排除全部失败项并生成清单',exact=True).click()
    expect(page.locator('textarea')).to_have_value('A Intro - Artist')
    page.evaluate('fail=false;view.generate()')
    expect(page.locator('textarea')).to_have_count(2)
    expect(page.locator('textarea').nth(1)).to_have_value('B Intro - Artist')
    assert page.evaluate('calls.length')==0
    page.get_by_role('button',name='复制 4.5 星文本',exact=True).click()
    assert page.evaluate('copied')=='A Intro - Artist'
    group=page.locator('section.list-migration').nth(0)
    with page.expect_download() as d:group.get_by_role('button',name='下载 TXT',exact=True).click()
    assert Path(d.value.path()).read_text(encoding='utf-8')=='A Intro - Artist'
    expect(group.get_by_role('button',name='批量迁移 4.5 星',exact=True)).to_be_disabled()
    group.get_by_role('checkbox').check();group.get_by_role('button',name='批量迁移 4.5 星',exact=True).click()
    page.wait_for_function('writes.length===1')
    assert page.evaluate('JSON.parse(writes[0].payload.songs)[0].url.includes("A%20Intro")')
    page.evaluate('view.dispose();make()');page.evaluate('view.generate()')
    group=page.locator('section.list-migration').nth(0);expect(group).to_be_visible()
    group.get_by_role('checkbox').check();group.get_by_role('button',name='批量迁移 4.5 星',exact=True).click()
    expect(group).to_contain_text('已有迁移记录');assert page.evaluate('writes.length')==1
    group.get_by_role('button',name='查询已有迁移进度',exact=True).click();expect(group).to_contain_text('progress: 10')
    page.evaluate('owner="other"');page.locator('section.list-migration').nth(1).get_by_role('checkbox').check()
    page.get_by_role('button',name='批量迁移 3.0 星',exact=True).click()
    expect(page.locator('#view')).to_contain_text('RYM 账号已变化');assert page.evaluate('writes.filter(x=>x.path.endsWith("/create")).length')==1
    # Controlled slow lookups prove that rating generation overlaps three reads
    # and preserves original order when completions arrive in another order.
    page.evaluate("""() => {
      view.dispose();window.activeReads=0;window.peakReads=0;window.finishes={};
      const entries=['A','B','C','D'].map(title=>({title,artist:'Artist',score:4.5,url:location.origin+'/release/album/artist/'+title+'/'}));
      const library={get:async()=>({identity:{id:'parallel',username:'parallel'},snapshot:{entries}}),subscribe:()=>()=>{}};
      window.parallel=NERatingText.createView({library,call:async()=>{throw Error('No music API calls');},back(){},active:()=>true,
        lookupAlbum:e=>new Promise(resolve=>{activeReads++;peakReads=Math.max(peakReads,activeReads);finishes[e.title]=()=>{activeReads--;resolve({ok:true,found:true,title:e.title+' Intro',artist:'Artist'});};})});
      document.body.append(parallel.element);return parallel.load();
    }""")
    page.evaluate('window.generating=parallel.generate();void 0')
    page.wait_for_function('Object.keys(finishes).length===3')
    page.evaluate('finishes.C()');page.wait_for_function('!!finishes.D')
    page.evaluate('finishes.D();finishes.B();finishes.A()');page.evaluate('generating')
    assert page.evaluate('peakReads')==3
    assert page.evaluate('parallel.state.groups[0].text')=='A Intro - Artist\nB Intro - Artist\nC Intro - Artist\nD Intro - Artist'
    page.evaluate("""async () => {
      parallel.dispose();window.failedReads=0;
      const entries=Array.from({length:471},(_,i)=>({title:'Album '+i,artist:'Artist',score:4.5,url:location.origin+'/release/album/artist/work-'+i+'/'}));
      const library={get:async()=>({identity:{id:'workload',username:'workload'},snapshot:{entries}}),subscribe:()=>()=>{}};
      const lookup=NERYMFirstTrack.create({base:location.href,fetchPage:async()=>{failedReads++;throw TypeError('Failed to fetch');},external:async()=>({ok:true,found:false,reason:'iTunes 未取得首曲'})});
      window.workload=NERatingText.createView({library,lookupAlbum:e=>lookup.resolve(e),cachedAlbums:async rows=>rows.map((e,i)=>i>=398?{ok:true,found:true,title:'Cached Intro',artist:'Artist'}:null),call:async()=>{throw Error('No API calls');},back(){},active:()=>true});
      document.body.append(workload.element);await workload.load();await workload.generate();
    }""")
    assert page.evaluate('workload.state.progress')==73
    assert page.evaluate('workload.state.failures.length')==0
    assert page.evaluate('!!workload.state.blocked') and page.evaluate('failedReads')<=3
    assert page.evaluate('workload.state.groups.length')==0
    assert all('/search/' not in x for x in page.evaluate('calls'))
    assert not errors,errors
    print('PASS: RYM first tracks, star grouping, failure exclusion, copy/download, reviewed single batch, resume and owner isolation; zero NetEase searches')
    browser.close()
