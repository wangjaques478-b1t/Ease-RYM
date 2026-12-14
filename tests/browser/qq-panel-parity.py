"""Compare rendered panels and QQ UI races in an isolated browser with mocked APIs."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import base64, json, os

root=Path(__file__).resolve().parents[2]
source='\n'.join((root/'extension'/f).read_text(encoding='utf-8') for f in json.loads((root/'extension/manifest.json').read_text('utf-8'))['content_scripts'][0]['js'])
icon='data:image/png;base64,'+base64.b64encode((root/'extension/icons/netease256.png').read_bytes()).decode()
qq_icon='data:image/svg+xml;base64,'+base64.b64encode((root/'extension/icons/qq.svg').read_bytes()).decode()
fixture=r"""(() => {
  const icon=ICON,qqIcon=QQICON,provider=PROVIDER;
  window.fixture={calls:[],saved:false,trackFailure:false,unknown:false,storage:{}};
  const album={id:42,mid:'album01',name:'Los Jaivas',artist:'Los Jaivas',year:'2007',cover:icon};
  const songs=[{id:101,mid:'track01',name:'First',artist:'Los Jaivas',duration:181000,paid:true},{id:102,mid:'track02',name:'Second',duration:65000}];
  window.chrome={storage:{onChanged:{addListener(){}},local:{get:async key=>Array.isArray(key)?Object.fromEntries(key.map(k=>[k,fixture.storage[k]])):({[key]:fixture.storage[key]}),set:async data=>Object.assign(fixture.storage,data)}},runtime:{
    getURL:path=>path.endsWith('qq.svg')?qqIcon:icon,
    sendMessage(msg,cb){
      fixture.calls.push(JSON.parse(JSON.stringify(msg)));if(!cb)return;
      if(msg.type==='getSettings'){cb({musicProvider:provider,playMode:'web'});return;}
      if(msg.type==='getReleaseBadge'){cb({ok:true,collected:false});return;}
      const url=new URL(msg.path||'/', 'https://fixture');let r,delay=20;
      if(url.pathname==='/login/status')r={ok:true,loggedIn:true,profile:{userId:'123',nickname:'Panel User'}};
      else if(url.pathname==='/search/album'){
        const q=url.searchParams.get('q');if(q==='slow')delay=300;
        const a={...album,name:q==='slow'?'Old result':q==='fast'?'Latest result':album.name};
        r={ok:true,items:[a,{...a,id:43,mid:'album02',name:a.name+' · Live',cover:'https://broken.invalid/cover'}],albums:[a]};
        if(q==='error')r={ok:false,message:'QQ 登录搜索受限（code 2001，filter -12）'};
        if(q==='empty')r={ok:true,items:[],albums:[]};
      }
      else if(url.pathname==='/search/song')r={ok:true,items:songs,songs};
      else if(url.pathname==='/search/artist')r={ok:true,items:[{id:5,mid:'artist01',name:'Los Jaivas'}],artists:[]};
      else if(url.pathname==='/album/detail')r=fixture.trackFailure?{ok:false,message:'曲目暂时无法读取'}:{ok:true,album:{...album,songs}};
      else if(url.pathname==='/album/stats')r={ok:true,count:123};
      else if(url.pathname==='/album/comments/count')r={ok:true,total:12};
      else if(url.pathname==='/favourite/status')r={ok:true,collected:fixture.saved};
      else if(url.pathname==='/favourite/set'){fixture.saved=msg.options.body.collected;r={ok:true,collected:fixture.saved};delay=100;}
      else if(url.pathname==='/playlists')r={ok:true,profile:{userId:'123'},playlists:[{id:'99',dirId:7,name:'RYM Finds',count:12}]};
      else if(url.pathname==='/playlist/add'){r=fixture.unknown?{ok:false,uncertain:true,message:'结果未确认，请先核对 QQ'}:{ok:true,added:2,message:'已核对录入 2 首，原有 0 首'};delay=150;}
      else r={ok:false,message:'Unexpected fixture path: '+url.pathname};
      setTimeout(()=>cb(r),delay);
    }
  }};
})();""".replace('QQICON',json.dumps(qq_icon)).replace('ICON',json.dumps(icon))
html='''<html><head><title>Los Jaivas by Los Jaivas (Album): Rate Your Music</title><style>body{margin:30px;background:#f2f3f6;font-family:Segoe UI}h1{font-size:24px}.media_links_btn_list{display:flex;margin-top:18px}</style></head><body><h1 class="album_title">Los Jaivas</h1><div class="album_artist"><a href="/artist/los-jaivas/">Los Jaivas</a></div><div class="media_links_btn_list"></div><p>4.20 / 5.0 from 418 ratings</p></body></html>'''
url='https://rateyourmusic.com/release/album/los-jaivas/los-jaivas-el-indio/'

with sync_playwright() as p:
    executable=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    browser=p.chromium.launch(headless=True,executable_path=str(executable))
    errors=[]
    def page_for(provider):
        page=browser.new_page(viewport={'width':1100,'height':900})
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('https://broken.invalid/**',lambda r:r.abort())
        page.route('https://rateyourmusic.com/**',lambda r:r.fulfill(content_type='text/html',body=html))
        page.add_init_script(fixture.replace('PROVIDER',json.dumps(provider)))
        page.add_init_script(source)
        page.goto(url,wait_until='networkidle');page.locator('#rym-netease-album-slot').click()
        expect(page.locator('.row').first).to_be_visible()
        expect(page.get_by_text('已登录 · Panel User',exact=True)).to_be_visible()
        return page
    ne=page_for('netease');qq=page_for('qq')
    def metrics(page):
        return page.locator('.panel').evaluate("""p=>{
          const pick=(selector,props)=>{const s=getComputedStyle(p.querySelector(selector));return Object.fromEntries(props.map(k=>[k,s[k]]));};
          const s=getComputedStyle(p);
          return {panel:{width:s.width,maxHeight:s.maxHeight,borderRadius:s.borderRadius,fontFamily:s.fontFamily,fontSize:s.fontSize},
            head:pick('.head',['padding','gap','backgroundColor']),search:pick('.searchbar',['padding','gap']),
            input:pick('.searchbar input',['padding','fontSize','borderRadius']),tabs:pick('.tabs',['padding','gap']),
            row:pick('.row',['padding','gap','borderRadius']),cover:pick('.cover',['width','height','borderRadius']),
            name:pick('.name',['fontSize','lineHeight','fontWeight']),actions:pick('.actions',['gap','marginTop']),
            chip:pick('.chip',['padding','fontSize','borderRadius','lineHeight']),foot:pick('.foot',['padding','fontSize','gap'])};
        }""")
    assert metrics(ne)==metrics(qq),(metrics(ne),metrics(qq))
    expect(qq.locator('.backdrop')).to_be_hidden()
    expect(qq.get_by_role('tab')).to_have_count(2)
    assert qq.locator('.primary').evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(24, 129, 67)'
    assert ne.locator('.primary').evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(194, 12, 12)'
    expect(qq.locator('.rating-strip')).to_have_count(1)
    qq.wait_for_function("""()=>document.querySelector('#ease-qq-host').shadowRoot.querySelectorAll('.cover')[1].src.startsWith('data:')""")
    row=qq.locator('article').first
    row.get_by_role('button',name='曲目',exact=True).click();expect(row.locator('.track')).to_have_count(2)
    expect(row.locator('.duration').first).to_have_text('3:01')
    expect(row.get_by_text('需播放权限',exact=True)).to_be_visible()
    row.get_by_role('button',name='收起曲目',exact=True).click();expect(row.locator('.track')).to_have_count(0)
    row.get_by_role('button',name='曲目',exact=True).click();expect(row.locator('.track')).to_have_count(2)
    assert len([c for c in qq.evaluate('fixture.calls') if c.get('path','').startswith('/album/detail')])==1
    row.get_by_role('button',name='♡ 收藏',exact=True).dispatch_event('click')
    expect(row.get_by_role('button',name='✓ 已收藏',exact=True)).to_be_visible()
    expect(qq.locator('.toast')).to_contain_text('已收藏')
    assert row.get_by_role('button',name='✓ 已收藏',exact=True).is_enabled()
    assert len([c for c in qq.evaluate('fixture.calls') if c.get('path')=='/favourite/set'])==1
    assert not [c for c in qq.evaluate('fixture.calls') if c.get('path')=='/favourite/status']
    qq.screenshot(path=str(root/'dist/qq-panel-desktop-v62.png'))
    ne.screenshot(path=str(root/'dist/netease-panel-reference-v62.png'))
    row.get_by_role('button',name='＋ 加入歌单',exact=True).click()
    expect(qq.get_by_role('radio',name='RYM Finds')).to_be_visible()
    expect(qq.get_by_role('button',name='加入选中歌单',exact=True)).to_be_disabled()
    assert not [c for c in qq.evaluate('fixture.calls') if c.get('path')=='/playlist/add']
    qq.get_by_role('radio',name='RYM Finds').check()
    qq.get_by_role('button',name='加入选中歌单',exact=True).dispatch_event('click')
    expect(qq.get_by_role('button',name='← 返回',exact=True)).to_be_disabled()
    qq.get_by_role('button',name='正在加入…',exact=True).dispatch_event('click')
    expect(qq.locator('.playlist-result')).to_have_text('已核对录入 2 首，原有 0 首')
    assert len([c for c in qq.evaluate('fixture.calls') if c.get('path')=='/playlist/add'])==1
    qq.screenshot(path=str(root/'dist/qq-playlist-v62.png'))
    qq.get_by_role('button',name='← 返回',exact=True).click();expect(row.locator('.track')).to_have_count(2)
    row.get_by_role('button',name='＋ 加入歌单',exact=True).click()
    qq.get_by_role('radio',name='RYM Finds').check();qq.evaluate('fixture.unknown=true')
    qq.get_by_role('button',name='加入选中歌单',exact=True).click()
    expect(qq.get_by_text('结果未确认，请先核对 QQ',exact=True)).to_be_visible()
    expect(qq.get_by_role('button',name='加入选中歌单',exact=True)).to_be_disabled()
    qq.get_by_role('button',name='← 返回',exact=True).click()
    query=qq.get_by_label('QQ 音乐搜索词')
    query.fill('slow');query.press('Enter');query.fill('fast');query.press('Enter')
    expect(row.locator('.name')).to_have_text('Latest result');qq.wait_for_timeout(350)
    expect(row.locator('.name')).to_have_text('Latest result')
    query.fill('error');query.press('Enter');expect(qq.locator('.status.error')).to_contain_text('QQ 登录搜索受限（code 2001，filter -12）')
    expect(qq.get_by_role('link',name='在 QQ 官网搜索 ↗',exact=True)).to_be_visible()
    query.fill('empty');query.press('Enter');expect(qq.locator('.empty')).to_contain_text('没有搜到专辑')
    query.fill('Los Jaivas Los Jaivas');query.press('Enter');expect(row).to_be_visible()
    qq.evaluate('fixture.trackFailure=true')
    second=qq.locator('article').nth(1);second.get_by_role('button',name='曲目',exact=True).click()
    expect(second.get_by_text('曲目暂时无法读取',exact=True)).to_be_visible()
    qq.evaluate('fixture.trackFailure=false');second.get_by_role('button',name='重试',exact=True).click()
    expect(second.locator('.track')).to_have_count(2)
    for page in [ne,qq]:page.set_viewport_size({'width':390,'height':844})
    for page in [ne,qq]:expect(page.locator('.panel.mobile')).to_be_visible()
    assert metrics(ne)==metrics(qq),(metrics(ne),metrics(qq))
    for page in [ne,qq]:
        box=page.locator('.panel').bounding_box();assert box['x']>=0 and box['x']+box['width']<=390 and box['y']>=0 and box['y']+box['height']<=844
    expect(qq.get_by_role('button',name='账号 / 设置',exact=True)).to_be_hidden()
    assert qq.locator('.panel').evaluate('e=>e.scrollWidth<=e.clientWidth')
    assert qq.get_by_role('tab').first.bounding_box()['height']>=44
    qq.screenshot(path=str(root/'dist/qq-panel-mobile-v62.png'))
    qq.set_viewport_size({'width':390,'height':360})
    expect(qq.locator('.panel.compact')).to_be_visible()
    box=qq.locator('.panel').bounding_box();assert box['y']>=0 and box['y']+box['height']<=360
    qq.keyboard.press('Escape');expect(qq.locator('#ease-qq-host')).to_have_count(0)
    qq.set_viewport_size({'width':1100,'height':900});qq.locator('#rym-netease-album-slot').click();expect(row).to_be_visible()
    expect(row.get_by_role('button',name='✓ 已收藏',exact=True)).to_be_visible()
    qq.locator('#rym-netease-album-slot').click();expect(qq.locator('#ease-qq-host')).to_have_count(0)
    qq.goto('https://rateyourmusic.com/song/los-jaivas/first/',wait_until='networkidle')
    qq.locator('#rym-netease-song-slot').click();expect(qq.locator('.row').first).to_be_visible()
    expect(qq.locator('.tabs')).to_be_hidden()
    assert '/search/song' in [c.get('path','').split('?')[0] for c in qq.evaluate('fixture.calls')]
    qq.goto('https://rateyourmusic.com/artist/los-jaivas/',wait_until='networkidle')
    qq.locator('#rym-netease-artist-slot').click();expect(qq.locator('.cover.round')).to_be_visible()
    expect(qq.locator('.tabs')).to_be_hidden()
    assert not errors,errors
    print(json.dumps({'panel_style_parity':'passed','desktop_mobile_geometry':True,'green_theme':True,'track_toggle_cache_retry':True,'favourite_single_click':True,'playlist_confirmation_and_uncertain_lock':True,'late_search_ignored':True,'page_errors':errors}))
    browser.close()
