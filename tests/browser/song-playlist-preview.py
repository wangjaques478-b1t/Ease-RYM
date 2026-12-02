"""Local UI checks with a fresh Chromium profile and mocked NetEase responses.
No user account, installed extension, or real playlist is modified.
Run: python tests/browser/song-playlist-preview.py
"""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import base64
import json
import os

root = Path(__file__).resolve().parents[2]
preview = root / 'dist'
preview.mkdir(exist_ok=True)
icon = 'data:image/png;base64,' + base64.b64encode((root / 'extension/icons/netease256.png').read_bytes()).decode()
source = (root / 'extension/content.js').read_text(encoding='utf-8')
song_url = 'https://rateyourmusic.com/song/olivia-rodrigo/take-me-home-4-christmas/'
release_url = 'https://rateyourmusic.com/release/album/olivia-rodrigo/example/'
song_html = '''<!doctype html><html><head><title>Take Me Home 4 Christmas by Olivia Rodrigo (Song): Reviews, Ratings - Rate Your Music</title></head>
<body><header>RYM <small>Ease RYM · 单曲页面预览</small></header><main>
<h1 class="song_title">Take Me Home 4 Christmas</h1><div class="song_artist"><a href="/artist/olivia-rodrigo/">Olivia Rodrigo</a></div>
<div class="media_links_btn_list" style="display:flex;gap:8px;margin:18px 0"></div>
<p>Song · 页面结构模拟</p></main></body></html>'''
release_html = song_html.replace('song_title', 'album_title').replace('song_artist', 'album_artist').replace('Take Me Home 4 Christmas', 'Example Album')
css = '''body{margin:0;background:#f2f3f6;color:#23252a;font-family:Segoe UI,sans-serif}header{background:white;border-bottom:1px solid #ddd;padding:18px 32px;font-size:22px;color:#4279ac}small{margin-left:18px;font-size:13px}main{padding:20px 34px}h1{font-size:24px}a{color:#326cad}'''

with sync_playwright() as p:
    existing = Path(os.environ.get('LOCALAPPDATA', 'C:/Users/HP/AppData/Local')) / 'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    options = {'headless': True}
    if existing.is_file():
        options['executable_path'] = str(existing)
    browser = p.chromium.launch(**options)
    page = browser.new_page(viewport={'width': 1100, 'height': 900}, device_scale_factor=1.5)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('https://rateyourmusic.com/**', lambda route: route.fulfill(status=200, content_type='text/html',
        body=(song_html if '/song/' in route.request.url else release_html).replace('</head>', '<style>'+css+'</style></head>')))
    page.add_init_script('''(() => {
      const icon = ICON;
      window.calls = [];
      const song = { id:22, name:'Take Me Home 4 Christmas', artist:'Olivia Rodrigo', album:'Example Album', cover:icon };
      const album = { id:123, name:'Example Album', artist:'Olivia Rodrigo', year:2026, type:'专辑', cover:icon };
      window.chrome = {storage:{onChanged:{addListener(){}}},runtime:{getURL(){return icon;},sendMessage(msg, callback){
        calls.push(JSON.parse(JSON.stringify(msg)));
        if (!callback) return;
        if (msg.type==='getSettings') { callback({playMode:'web'}); return; }
        if (msg.type==='getReleaseBadge') { callback({ok:true,collected:false});return; }
        const url = new URL(msg.path || '/', 'https://fixture'); let response;
        if (url.pathname==='/login/status') response={ok:true,loggedIn:true,profile:{userId:7,nickname:'Fixture User'}};
        else if (url.pathname==='/search/song') response={ok:true,songs:[{...song,id:23,artist:'Another Artist'},song]};
        else if (url.pathname==='/search/album') response={ok:true,albums:[album]};
        else if (url.pathname==='/album/stats') response={ok:true,count:111};
        else if (url.pathname==='/album/comments/count') response={ok:true,total:42};
        else if (url.pathname==='/album/detail') response={ok:true,album:{...album,songs:[{id:1},{id:2},{id:3}]}};
        else if (url.pathname==='/playlists') response={ok:true,userId:'7',playlists:[{id:'9',name:'RYM Finds',trackCount:10},{id:'10',name:'私密歌单',trackCount:4,private:true}],nextOffset:2,more:false};
        else if (url.pathname==='/playlist/add') response={ok:true,added:msg.options.body.type==='album'?2:1,skipped:msg.options.body.type==='album'?1:0};
        else response={ok:false,message:'Unexpected mock route: '+url.pathname};
        setTimeout(()=>callback(response),50);
      }}};
    })();'''.replace('ICON', json.dumps(icon)))
    page.add_init_script(source)
    page.goto(song_url, wait_until='networkidle')
    expect(page.locator('#rym-netease-song-slot')).to_have_count(1)
    page.locator('#rym-netease-song-slot').click()
    expect(page.locator('.row')).to_have_count(2)
    expect(page.locator('.row').first.locator('.sub')).to_have_text('Olivia Rodrigo · Example Album')
    assert not any((msg.get('path') or '').startswith('/search/album') for msg in page.evaluate('calls'))
    expect(page.locator('.tabs')).to_have_count(0)
    page.wait_for_function('''() => [...document.querySelectorAll('.row img.cover')].every(img => img.complete && img.naturalWidth > 0)''')
    # A missing URL and a failing CDN image must both use the bundled placeholder.
    page.route('https://fixture.invalid/**', lambda route: route.abort())
    page.evaluate('''() => { for (const img of document.querySelectorAll('.row img.cover')) img.src = 'https://fixture.invalid/broken.jpg'; }''')
    page.wait_for_function('''() => [...document.querySelectorAll('.row img.cover')].every(img => img.src.startsWith('data:') && img.complete && img.naturalWidth > 0)''')
    page.screenshot(path=str(preview / 'song-panel-preview.png'))
    page.get_by_role('button', name='＋ 加入歌单', exact=True).first.click()
    expect(page.get_by_role('radio', name='RYM Finds', exact=True)).to_be_visible()
    expect(page.get_by_role('button', name='加入选中歌单', exact=True)).to_be_disabled()
    assert not any(msg.get('path') == '/playlist/add' for msg in page.evaluate('calls'))
    page.get_by_role('radio', name='RYM Finds', exact=True).check()
    page.screenshot(path=str(preview / 'playlist-picker-preview.png'))
    page.get_by_role('button', name='加入选中歌单', exact=True).click()
    expect(page.locator('.playlist-result')).to_contain_text('1 首')
    writes = [msg for msg in page.evaluate('calls') if msg.get('path') == '/playlist/add']
    assert len(writes) == 1 and writes[0]['options']['body'] == {'playlistId':'9','type':'song','id':22,'userId':'7'}
    assert page.locator('.panel').evaluate('(e)=>e.scrollWidth<=e.clientWidth')

    page.goto(release_url, wait_until='networkidle')
    page.locator('#rym-netease-album-slot').click()
    expect(page.get_by_role('button', name='＋ 加入歌单', exact=True)).to_have_count(1)
    expect(page.get_by_text('网易云收藏：111', exact=True)).to_be_visible()
    expect(page.get_by_role('button', name='评论 42', exact=True)).to_be_visible()
    page.screenshot(path=str(preview / 'album-playlist-preview.png'))
    page.get_by_role('button', name='＋ 加入歌单', exact=True).click()
    page.get_by_role('radio', name='私密歌单', exact=True).check()
    page.get_by_role('button', name='加入选中歌单', exact=True).click()
    expect(page.locator('.playlist-result')).to_contain_text('2 首，已跳过 1 首已有歌曲')
    writes = [msg for msg in page.evaluate('calls') if msg.get('path') == '/playlist/add']
    assert len(writes) == 1 and writes[0]['options']['body']['type'] == 'album'
    page.get_by_role('button', name='← 返回', exact=True).click()
    page.get_by_role('button', name='单曲', exact=True).click()
    expect(page.locator('.row')).to_have_count(2)
    assert any((msg.get('path') or '').startswith('/search/song') for msg in page.evaluate('calls'))
    assert not errors, errors
    print(json.dumps({'browser_checks':'passed','song_default_search':True,'song_and_album_playlist_add':True,
      'tab_search_switch':True,'console_errors':errors}, ensure_ascii=False))
    browser.close()
