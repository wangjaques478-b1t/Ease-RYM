"""Both rating-playlist panels in isolated Chromium; all music/RYM responses are fixtures.
Run: python tests/browser/rating-playlists-preview.py
"""
from pathlib import Path
import base64
import json
import os
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
icon = 'data:image/png;base64,' + base64.b64encode((root/'extension/icons/netease256.png').read_bytes()).decode()
sources = '\n'.join((root/'extension'/file).read_text(encoding='utf-8') for file in
    ['lib/qqmusic.js', 'lib/rating-playlists.js', 'lib/rating-sync.js', 'lib/rating-library.js', 'lib/qq-panel.js', 'content.js'])
html = '''<!doctype html><title>Example by Artist - Rate Your Music</title>
<style>body{font:16px Arial;background:#f3f4f5;margin:24px}h1{font-size:24px}</style>
<div id="page_header"><a href="/~fixture">fixture</a></div>
<h1 class="album_title">Example</h1><div class="album_artist"><a href="/artist/artist/">Artist</a></div>
<div class="media_links_btn_list"></div>
<div class="my_catalog_rating" id="my_catalog_rating_l_1130">
<div class="rating_stars star-9m" id="rating_stars_l_1130"></div>
<div class="rating_loading" style="display:none">Saving...</div>
<div class="rating_num" id="rating_num_l_1130">4.5</div></div>
<div id="catalog_list"><span class="my_rating">1.0</span></div>
<div id="collection_list">
<div class="row"><a href="/release/1/a/b">Example</a><a href="/artist/artist/">Artist</a><span class="page_rating">4.5</span></div>
<div class="row"><a href="/release/2/c/d">Another One</a><a href="/artist/other/">Other</a><span class="page_rating">3</span></div>
</div>'''
setup = '''(() => {
  const provider = PROVIDER, icon = ICON;
  window.fixture = {lists:[],sets:{},calls:[],writes:[],owner:'7',unknownAt:0,created:0,storage:{}};
  const album = {id:42,mid:'album01',name:'Example',artist:'Artist',cover:icon};
  const intro = {id:101,mid:'intro01',name:'Intro',artist:'Artist',unavailable:true};
  window.chrome = {storage:{local:{get:async key=>({[key]:fixture.storage[key]}),set:async data=>{if(fixture.failSave)throw Error('本机存储写入失败');Object.assign(fixture.storage,data);}},onChanged:{addListener(){}}},runtime:{
    getURL(){return icon;},getManifest(){return {version:'0.2.73'};},sendMessage(msg,cb){
      if(!cb)return;
      const s=fixture; s.calls.push(msg);
      if(msg.type==='getSettings'){cb({playMode:'web',musicProvider:provider});return;}
      if(msg.type==='getReleaseBadge'){cb({ok:true,collected:false});return;}
      const u=new URL(msg.path||'/','https://fixture');const body=msg.options?.body||{};let r;
      if(u.pathname==='/login/status')r={ok:true,loggedIn:true,profile:{userId:s.owner,nickname:'Test User'}};
      else if(u.pathname==='/search/album')r={ok:true,albums:[album],items:[album]};
      else if(u.pathname==='/album/stats')r={ok:true,count:12};
      else if(u.pathname==='/album/comments/count')r={ok:true,total:0};
      else if(u.pathname==='/favourite/status')r={ok:true,collected:false};
      else if(u.pathname==='/album/detail')r=s.empty?{ok:false,message:'曲目接口 HTTP 500'}:{ok:true,album:{...album,songs:[intro,{id:102,mid:'second01',name:'Second'}]}};
      else if(u.pathname==='/playlists')r={ok:true,userId:s.owner,profile:{userId:s.owner},playlists:s.lists,more:false,nextOffset:s.lists.length};
      else if(u.pathname==='/playlist/create'){
        if(body.userId!==s.owner)r={ok:false,message:'账号已变化'};
        else if(s.rejectCreate)r={ok:false,code:403,message:'新建歌单失败（HTTP 200 / code 403）：illegal request!'};
        else {
          s.created++;const p={id:String(s.created+200),dirId:s.created+10,name:body.name,trackCount:0};
          s.lists.push(p);s.sets[p.id]=[];s.writes.push(msg);
          r=s.unknownAt===s.created?{ok:false,uncertain:true,message:'创建结果未确认'}:{ok:true,playlist:p};
        }
      }else if(u.pathname==='/playlist/add'){
        if(body.userId!==s.owner)r={ok:false,message:'账号已变化'};
        else {
          const songs=s.sets[body.playlistId],song=body.mid||body.id;
          if(songs.includes(song))r={ok:true,added:0,skipped:1};
          else{songs.push(song);s.writes.push(msg);r={ok:true,added:1,skipped:0};}
        }
      }else r={ok:false,message:'Unexpected fixture route '+u.pathname};
      setTimeout(()=>cb(JSON.parse(JSON.stringify(r))),15);
    }
  }};
})();'''

def expect_score(panel,value):
    if value: expect(panel.get_by_role('radio',name=f'{float(value):.1f} 星',exact=True)).to_be_checked()
    else: expect(panel.locator('.rating-value')).to_have_text('未选择')

def choose_score(panel,value):
    panel.get_by_role('radio',name=f'{float(value):.1f} 星',exact=True).click()

with sync_playwright() as p:
    exe = Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    browser = p.chromium.launch(headless=True, executable_path=str(exe))
    for provider in ['netease','qq']:
        context = browser.new_context(viewport={'width':1100,'height':950})
        page = context.new_page(); errors=[]
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('https://rateyourmusic.com/**', lambda route: route.fulfill(content_type='text/html',body=html))
        page.add_init_script(setup.replace('PROVIDER',json.dumps(provider)).replace('ICON',json.dumps(icon))+'\n'+sources)
        page.goto('https://rateyourmusic.com/release/album/artist/example/',wait_until='networkidle')
        page.locator('#rym-netease-album-slot').click()
        page.get_by_role('button',name='★ 评分歌单',exact=True).click()
        panel=page.get_by_role('region',name='评分歌单')
        expect(panel.get_by_text('首曲：Intro — Artist',exact=True)).to_be_visible()
        expect_score(panel,4.5)
        init=panel.get_by_role('button',name='建立 / 补齐 10 个评分歌单',exact=True)
        expect(init).to_be_enabled() if provider=='netease' else expect(init).to_be_disabled()
        assert page.evaluate('fixture.writes.length')==0
        if provider=='qq': panel.get_by_role('checkbox').check()
        init.click()
        # Creation is paced: a burst would trip NetEase's 405 rate limit.
        page.wait_for_timeout(300)
        assert page.evaluate('fixture.created')<=1,provider
        expect(panel.get_by_role('button',name='10 个评分歌单已就绪',exact=True)).to_be_visible(timeout=60000)
        assert page.evaluate('fixture.created')==10
        assert page.evaluate('fixture.writes.every(m=>m.path==="/playlist/create")')
        add=panel.get_by_role('button',name='将首曲加入评分歌单',exact=True)
        add.click()
        expect(panel.locator('.playlist-result')).to_contain_text('RYM · 4.5 星')
        # Every bucket receives exactly the intro, never the second track or whole album.
        for i in range(1,11):
            choose_score(panel,i/2)
            add.click()
            expect(panel.locator('.playlist-result')).to_be_visible()
        assert page.evaluate('Object.values(fixture.sets).every(s=>s.length===1&&s[0]===("qq"===P?"intro01":101))'.replace('P',json.dumps(provider)))
        assert page.evaluate('fixture.writes.filter(m=>m.path==="/playlist/add").length')==10
        # Refresh does not recreate playlists, and import of an existing song is skipped.
        panel.get_by_role('button',name='刷新',exact=True).click()
        expect(add).to_be_enabled(); add.click()
        expect(panel.locator('.playlist-result')).to_contain_text('已跳过')
        assert page.evaluate('fixture.created')==10
        assert page.evaluate('fixture.writes.filter(m=>m.path==="/playlist/add").length')==10
        # Re-read after RYM scoring: average-like scores and removed ratings do not become personal scores.
        page.evaluate('document.querySelector("#rating_num_l_1130").textContent="3.68"')
        panel.get_by_role('button',name='读取我的 RYM 评分',exact=True).click()
        expect_score(panel,''); expect(add).to_be_disabled()
        page.evaluate('document.querySelector("#rating_num_l_1130").textContent="0.5"')
        panel.get_by_role('button',name='读取我的 RYM 评分',exact=True).click()
        expect_score(panel,0.5)
        # Clearing a personal score must not resurrect the stale catalog-list value.
        page.evaluate('document.querySelector("#rating_num_l_1130").textContent="---"')
        panel.get_by_role('button',name='读取我的 RYM 评分',exact=True).click()
        expect_score(panel,'')
        for mode in ['loading','inrate']:
            page.evaluate('(mode)=>{document.querySelector("#rating_num_l_1130").textContent="5.0";document.querySelector("#my_catalog_rating_l_1130").classList.add(mode)}',mode)
            panel.get_by_role('button',name='读取我的 RYM 评分',exact=True).click()
            expect_score(panel,'')
            page.evaluate('(mode)=>document.querySelector("#my_catalog_rating_l_1130").classList.remove(mode)',mode)
        page.evaluate('document.querySelector("#rating_num_l_1130").textContent="0.5"')
        panel.get_by_role('button',name='读取我的 RYM 评分',exact=True).click()
        expect_score(panel,0.5)
        # Hovering a half star fills up to it without changing the saved score.
        page.set_viewport_size({'width':1100,'height':950})
        panel.get_by_role('radio',name='3.5 星',exact=True).hover()
        page.wait_for_timeout(420)
        expect_score(panel,0.5)
        page.screenshot(path=str(root/f'dist/rating-hover-{provider}-1100.png'))
        # Screenshots and measured layout at desktop and phone widths.
        for width in [1100,390]:
            page.set_viewport_size({'width':width,'height':900})
            page.mouse.move(2,2); page.wait_for_timeout(360)
            expect(panel).to_be_visible()
            assert panel.evaluate('(e)=>e.scrollWidth<=e.clientWidth'),provider
            page.screenshot(path=str(root/f'dist/rating-{provider}-{width}.png'))
        # An account switch stops a write, even while the old picker is visible.
        page.evaluate('fixture.owner="8"'); add.click()
        expect(panel.locator('.status.error')).to_contain_text('账号已变化')
        assert page.evaluate('fixture.writes.filter(m=>m.path==="/playlist/add").length')==10
        # Partial creation: the fifth playlist exists but its response is unknown. Stop, read, then fill five missing.
        page.set_viewport_size({'width':1100,'height':950})
        page.evaluate('Object.assign(fixture,{owner:"7",lists:[],sets:{},created:0,unknownAt:5,writes:[]})')
        panel.get_by_role('button',name='刷新',exact=True).click()
        expect(init).to_be_enabled(); init.click()
        expect(panel.locator('.status.error')).to_contain_text('创建结果未确认',timeout=60000)
        assert page.evaluate('fixture.created')==5
        expect(init).to_be_disabled()
        panel.get_by_role('button',name='刷新',exact=True).click()
        expect(init).to_be_enabled(); init.click()
        expect(panel.get_by_role('button',name='10 个评分歌单已就绪',exact=True)).to_be_visible(timeout=60000)
        assert page.evaluate('fixture.created')==10
        assert page.evaluate('new Set(fixture.lists.map(p=>p.name)).size')==10
        # Creation rejected by NetEase: bind existing owned playlists without any remote write.
        page.evaluate('''Object.assign(fixture,{rejectCreate:true,lists:[{id:'901',dirId:91,name:'已有精选',private:true},{id:'902',dirId:92,name:'另一个已有歌单'}],sets:{901:[],902:[]},writes:[]})''')
        panel.get_by_role('button',name='刷新',exact=True).click()
        expect(init).to_be_enabled(); init.click()
        expect(panel.locator('.status.error')).to_contain_text('code 403')
        expect(panel.get_by_text('网页版也无法新建时',exact=False)).to_be_visible()
        choose=panel.get_by_role('combobox',name='绑定当前星级的歌单',exact=True)
        choose.select_option('901')
        save=panel.get_by_role('button',name='保存当前星级绑定',exact=True);save.click()
        expect(panel.get_by_text('0.5 星绑定已保存。',exact=True)).to_be_visible()
        expect(panel.get_by_text('目标：已有精选',exact=True)).to_be_visible()
        assert page.evaluate('fixture.writes.length')==0
        page.set_viewport_size({'width':390,'height':900})
        assert panel.evaluate('(e)=>e.scrollWidth<=e.clientWidth')
        page.screenshot(path=str(root/f'dist/rating-bindings-{provider}-390.png'))
        page.set_viewport_size({'width':1100,'height':950})
        add.click();expect(panel.locator('.playlist-result').filter(has_text='Intro')).to_be_visible()
        assert page.evaluate('fixture.sets[901].length')==1
        assert page.evaluate('fixture.writes[0].options.body.playlistId')=='901'
        # A binding is restored after closing and reopening the panel, and is stored by account.
        panel.get_by_role('button',name='← 返回',exact=True).click()
        page.get_by_role('button',name='★ 评分歌单',exact=True).click()
        panel=page.get_by_role('region',name='评分歌单')
        choose_score(panel,0.5)
        expect(panel.get_by_text('目标：已有精选',exact=True)).to_be_visible()
        panel.locator('summary').click()
        # Choosing a playlist already used by another rating cannot collapse two buckets.
        choose_score(panel,1)
        choose.select_option('901');save.click()
        expect(panel.locator('.status.error')).to_contain_text('不同星级')
        choose.select_option('902');page.evaluate('fixture.failSave=true');save.click()
        expect(panel.locator('.status.error')).to_contain_text('存储写入失败')
        page.evaluate('fixture.failSave=false');save.click()
        expect(panel.get_by_text('目标：另一个已有歌单',exact=True)).to_be_visible()
        # Removing an owned playlist never silently reroutes a saved binding to a same-name list.
        page.evaluate('fixture.lists=fixture.lists.filter(p=>p.id!=="902")')
        panel.get_by_role('button',name='刷新',exact=True).click()
        expect(panel.locator('.status.error')).to_contain_text('不可用')
        expect(add).to_be_disabled()
        page.evaluate('fixture.owner="8"')
        panel.get_by_role('button',name='← 返回',exact=True).click()
        page.get_by_role('button',name='★ 评分歌单',exact=True).click()
        panel=page.get_by_role('region',name='评分歌单')
        expect(panel.get_by_role('button',name='刷新',exact=True)).to_be_enabled()
        choose_score(panel,0.5)
        expect(panel.get_by_text('目标：已有精选',exact=True)).to_have_count(0)
        # A failed album detail blocks initialization and import with an actionable error.
        page.evaluate('fixture.empty=true')
        panel.get_by_role('button',name='刷新',exact=True).click()
        expect(panel.locator('.status.error')).to_contain_text('HTTP 500')
        expect(add).to_be_disabled()
        # 批量同步：读取当前页的评分列表，逐张取首曲并入对应星级歌单；对不上的专辑如实报错。
        if provider=='netease':
            page.evaluate('''Object.assign(fixture,{owner:"7",empty:false,rejectCreate:false,
              lists:[{id:"901",dirId:91,name:"已有精选",private:true}],sets:{901:[]},created:0,unknownAt:0,writes:[],calls:[]})''')
            panel.get_by_role('button',name='← 返回',exact=True).click()
            page.get_by_role('button',name='★ 评分歌单',exact=True).click()
            panel=page.get_by_role('region',name='评分歌单')
            page.get_by_role('button',name='同步我的评分',exact=True).click()
            sync=page.get_by_role('region',name='同步我的评分')
            expect(sync).to_be_visible()
            expect(sync.locator('.sync-row')).to_have_count(2)
            expect(sync).to_contain_text('共 2 张已评分的专辑')
            page.screenshot(path=str(root/f'dist/sync-ready-{provider}-1100.png'))
            sync.get_by_role('button',name='一键同步 2 张',exact=True).click()
            expect(sync).to_contain_text('✓ Example → RYM · 4.5 星',timeout=60000)
            expect(sync).to_contain_text('✗ Another One：网易云没有匹配的专辑',timeout=60000)
            assert page.evaluate('fixture.created')==1
            assert page.evaluate('fixture.writes.filter(m=>m.path==="/playlist/add").length')==1
            expect(sync.locator('.sync-row')).to_have_count(2)
            page.screenshot(path=str(root/f'dist/sync-{provider}-1100.png'))
            sync.get_by_role('button',name='← 返回',exact=True).click()
            expect(page.get_by_role('region',name='评分歌单')).to_be_visible()
        assert not errors,errors
        print(provider+': rating import, 403 fallback binding, reopen persistence, account isolation, duplicate binding rejection, storage failure and desktop/mobile layout passed')
        context.close()
    browser.close()
