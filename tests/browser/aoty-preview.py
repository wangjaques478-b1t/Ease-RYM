"""Isolated MV3 smoke test. All AOTY pages and music providers are local fixtures."""
import json
import os
import re
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[2]
origin = 'https://www.albumoftheyear.org'
album = '/album/123-a-b.php'
plain_album = '/album/1814633-the-hobknobs-helmets-off.php'
plain_media = '/list/89-plain-tracks/'
song = '/song/12-song/'
artist = '/artist/456-artist/'
user_list = '/user/sample/list/111/test/'
ratings = '/user/sample/ratings/'
chart = '/ratings/6-highest-rated/2026/1'
pages = {
    album: '''<div class="albumHeadline"><div class="artist"><a href="/artist/456-artist/">Artist</a></div>
        <h1>Album (Live)</h1></div><div class="albumLinksFlex"><a>Apple Music</a></div>
        <div class="albumUserScore"><a>78</a></div><div class="albumCriticScore"><a>92</a></div>
        <input id="value" value="99"><table class="trackListTable">
        <tr><td class="trackNumber">1</td><td class="trackTitle"><a href="/song/12-song/">Intro</a> 1:20</td></tr>
        <tr><td class="trackNumber">2</td><td class="trackTitle"><a href="/song/13-next/">Next</a> feat. <a href="/artist/1-guest/">Guest</a></td></tr>
        <tr><td class="trackNumber">3</td><td class="trackTitle">
          <span>Unlinked <em>Track</em></span><span class="length">3:35</span><span class="trackRating">80</span>
          <span class="featuredArtists">feat. <a href="/artist/1-guest/">Guest</a></span></td></tr>
        </table>''',
    plain_album: '''<div class="albumHeadline"><div class="artist"><a href="/artist/456-the-hobknobs/">The Hobknobs</a></div>
        <h1>Helmets Off</h1></div><div class="albumLinksFlex"><a>Apple Music</a></div>
        <section id="plain-tracks"><div class="sectionHeading">Track List</div>
        <div><ol><li>The Mind</li><li><span>My <em>Conditions</em></span></li><li>Interlude 1</li></ol></div>
        </section><section><h2>Reviews</h2><ol id="unrelated"><li>Top review</li></ol></section>''',
    plain_media: f'''<h1>Plain Tracks</h1><div class="albumListRow"><div class="albumListTitle">
        <span class="albumListArtist">The Hobknobs</span>
        <a href="{plain_album}">Helmets Off</a></div></div>''',
    song: '''<div class="albumHeadline small"><h1 class="songTitle">Intro</h1>
        <div class="artist"><a href="/artist/456-artist/">Artist</a></div></div>''',
    artist: '<h1 class="artistHeadline">Artist</h1>',
    user_list: '<h1>List</h1>' + ''.join(
        f'<div class="userListRow"><div class="artistName">Artist</div><div class="albumTitle"><a href="{url}">{title}</a><a href="/2026/releases/">2026</a></div></div>'
        for url,title in [(album,'Album (Live)'),(song,'Track'),(album,'Album (Live)')]),
    ratings: '<div class="fullWidth"></div>' + ''.join(
        f'<div class="albumBlock"><div class="image"><a href="/album/{i+1}-record.php"></a></div>'
        f'<a href="/artist/456-artist/"><div class="artistTitle">Artist</div></a><a href="/album/{i+1}-record.php"><div class="albumTitle">Record {i}</div></a>'
        '<div class="ratingRow"><div class="ratingBlock"><div class="rating">88</div></div><div class="ratingText">User Score</div></div>'
        f'<div class="ratingRow"><div class="ratingBlock"><div class="rating">{value}</div></div><div class="ratingText">Jan 1</div></div></div>'
        for i,value in enumerate([0,89,90,100,'NR'])),
    '/list/99-media/': '''<h1>Media List</h1><div class="albumListRow"><div class="albumListTitle">
        <span class="albumListArtist"><a href="/artist/456-artist/">Artist</a></span> -
        <a href="/album/124-loaded.php">Album (Live)</a></div></div>''',
    chart: '''<h1>Best Albums</h1><div class="albumListRow"><div class="albumListTitle">
        <span class="albumListArtist"><a href="/artist/456-artist/">Artist</a></span> -
        <a href="/album/888-missing.php">Missing</a></div></div>''',
    '/album/123-a-b/user-reviews/': '<h1>Reviews</h1>',
    '/album/777-notrack.php': '''<div class="albumHeadline"><div class="artist"><a href="/artist/456-artist/">Artist</a></div>
        <h1>No Track Album</h1></div><section><h2>Top Reviews</h2><ol><li>Review text</li></ol></section>''',
    '/user/sample/list/222/qq-mixed/': '<h1>QQ Mixed</h1>' + ''.join(
        f'<div class="userListRow"><div class="artistName">Artist</div><div class="albumTitle"><a href="{url}">{title}</a><a href="/2026/releases/">2026</a></div></div>'
        for url,title in [(album,'Album (Live)'),('/album/777-notrack.php','No Track Album'),('/album/888-missing.php','Missing')]),
}

pages['/album/124-loaded.php'] = pages[album].replace('Intro','Overture')
pages['/album/1814634-incomplete.php'] = pages[plain_album].replace('<ol><li>The Mind','<ol start="2"><li>The Mind')
pages['/list/90-incomplete/'] = pages[plain_media].replace(plain_album,'/album/1814634-incomplete.php')
allow_888 = {'ok': False}
with TemporaryDirectory(prefix='ease-aoty-') as temp, sync_playwright() as pw:
    ext = Path(temp)/'extension'
    copytree(root/'extension',ext)
    # Hold one fixture explicitly while checking busy controls, independent of CPU timing.
    fixture_lib = ext/'lib/aoty-library.js'
    with fixture_lib.open('a',encoding='utf-8') as handle:
        handle.write('''\n(() => {
          const fixtureFetch=globalThis.fetch.bind(globalThis);
          globalThis.fetch=async (...args)=>{
            if(document.documentElement.hasAttribute('data-hold-fixture')&&String(args[0]).includes('/album/777-'))
              await new Promise(resolve=>document.addEventListener('release-fixture',resolve,{once:true}));
            return fixtureFetch(...args);
          };
        })();\n''')
    manifest = json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    # Only the temporary copy gets pre-granted host access.
    manifest['host_permissions'] += [x for x in manifest['optional_host_permissions'] if 'albumoftheyear.org' in x]
    (ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    exe = Path(pw.chromium.executable_path)
    if not exe.exists():
        exe = next((Path(os.environ['LOCALAPPDATA'])/'ms-playwright').glob('chromium-*/chrome-win64/chrome.exe'))
    ctx = pw.chromium.launch_persistent_context(str(Path(temp)/'profile'),headless=True,executable_path=str(exe),
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    try:
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        assert sw.evaluate('EaseAOTYAccess.sync()')
        sw.evaluate('''async () => {
          globalThis.writes=[];globalThis.intents=[];
          const reply=async (path, options={})=>{
            if(path==='/playlist/migrate/submit'){
              intents.push(options.body);
              return {ok:true,requestId:options.body.requestId,status:'submitted',message:'Fixture submitted'};
            }
            if(options.method==='POST') {writes.push(path);throw Error('unexpected write')}
            const p=path.split('?')[0];
            const album={id:45,mid:'a',name:'Album (Live)',artist:'Artist'};
            if(p==='/login/status')return {ok:true,loggedIn:true,profile:{userId:'7',nickname:'Test'}};
            if(p==='/album/detail')return {ok:true,album:{...album,songs:[{name:'Intro',id:3,mid:'3'}]}};
            if(p==='/playlists')return {ok:true,profile:{userId:'7'},userId:'7',playlists:[]};
            if(p==='/search/album')return {ok:true,albums:[album],items:[album]};
            return {ok:true,items:[],artists:[],songs:[],total:0};
          };
          callApi=reply;qqAccount={handle:reply};qqMusic={handle:reply};
          const store={};
          for(let n=0;n<4;n++)store['ne_deezer_representative_v1:'+JSON.stringify(['record '+n,'artist'])]={
            expires:Date.now()+100000,result:{provider:'Deezer',title:'Song '+n,artist:'Artist'}};
          await chrome.storage.local.set(store);
        }''')
        def serve(route):
            path = route.request.url.removeprefix(origin)
            if path in pages:
                route.fulfill(content_type='text/html',body='<meta charset="utf-8">'+pages[path])
            elif path == '/album/888-missing.php':
                if allow_888['ok']:
                    route.fulfill(content_type='text/html',body='<meta charset="utf-8">'+pages[album].replace('Intro','Recovered').replace('Album (Live)','Missing'))
                else:
                    route.fulfill(status=403,body='Forbidden')
            else:
                route.abort()
        ctx.route('**/*',serve)
        page = ctx.new_page()
        page.set_default_timeout(4000)
        errors = []
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.on('console',lambda msg: errors.append(msg.text[:250]) if msg.type == 'error' and 'Failed to load resource' not in msg.text else None)
        def visit(path):
            page.goto(origin+path,wait_until='networkidle')
        def click(label):
            page.get_by_role('button',name=label,exact=True).click()
        visit(album)
        btn = page.locator('.albumLinksFlex .ease-aoty')
        expect(btn).to_have_count(1)
        page.evaluate("document.querySelector('.albumLinksFlex').replaceChildren()")
        expect(btn).to_have_count(1)
        btn.click()
        expect(page.locator('.searchbar input')).to_have_value('Album (Live) Artist')
        expect(page.locator('.rating-note')).to_contain_text('媒体 92/100 · 用户 78/100')
        click('★ 评分歌单')
        page.get_by_label('AOTY 个人评分').select_option('0')
        expect(page.locator('.rating-playlists')).to_contain_text('AOTY · 0–59 分')
        page.keyboard.press('Escape')
        page.get_by_role('button',name='搜索歌曲 Next',exact=True).click()
        expect(page.locator('.searchbar input')).to_have_value('Next Artist / Guest')
        page.keyboard.press('Escape')
        page.get_by_role('button',name='搜索歌曲 Unlinked Track',exact=True).click()
        expect(page.locator('.searchbar input')).to_have_value('Unlinked Track Artist / Guest')
        # Read the album in the batch before visiting its detail page, so no cache can mask a parser failure.
        visit(plain_media)
        click('迁移本页清单')
        click('生成迁移文本')
        expect(page.locator('.migration-text')).to_have_value('The Mind - The Hobknobs')
        expect(page.get_by_text(re.compile('1 行专辑 · 1 张不同发行 · 0 张已缓存 · 0 张待查'))).to_be_visible()
        visit('/list/90-incomplete/')
        click('迁移本页清单')
        click('生成迁移文本')
        expect(page.get_by_text('首曲查询失败 1 项 · 成功结果已保留',exact=True)).to_be_visible()
        expect(page.locator('.migration-text')).to_have_count(0)
        assert not sw.evaluate("chrome.storage.local.get('ne_aoty_first_track_v1:1814634')")
        visit(plain_album)
        expect(page.locator('#plain-tracks li > .ease-aoty-track')).to_have_count(3)
        expect(page.locator('#unrelated .ease-aoty-track')).to_have_count(0)
        page.get_by_role('button',name='搜索歌曲 The Mind',exact=True).click()
        expect(page.locator('.searchbar input')).to_have_value('The Mind The Hobknobs')
        page.keyboard.press('Escape')
        # Rerendering an unlinked item replaces its button and retains the right search query.
        page.evaluate("""() => {
          const row=document.querySelector('#plain-tracks li');
          row.replaceChildren(document.createTextNode('The Mind'));
        }""")
        expect(page.locator('#plain-tracks li > .ease-aoty-track')).to_have_count(3)
        page.get_by_role('button',name='搜索歌曲 My Conditions',exact=True).click()
        expect(page.locator('.searchbar input')).to_have_value('My Conditions The Hobknobs')
        visit(song)
        page.locator('.ease-aoty').click()
        expect(page.locator('.searchbar input')).to_have_value('Intro Artist')
        visit(artist)
        page.locator('.ease-aoty').click()
        expect(page.locator('.searchbar input')).to_have_value('Artist')
        visit(user_list)
        click('迁移本页清单')
        expect(page.get_by_label('首曲并发')).to_have_value('16')
        page.get_by_label('首曲并发').select_option('4')
        click('生成迁移文本')
        expect(page.locator('.migration-text')).to_have_value('Intro - Artist\nTrack - Artist\nIntro - Artist')
        # The album page was already browsed, so the batch reads its cache once and sends no album request.
        expect(page.get_by_text(re.compile('2 行专辑 · 1 张不同发行 · 1 张已缓存 · 0 张待查'))).to_be_visible()
        # Two independently opened panels must share the same submission intent.
        second = ctx.new_page()
        second.goto(origin+user_list,wait_until='networkidle')
        second.get_by_text('迁移本页清单').click()
        second.get_by_text('生成迁移文本').click()
        expect(second.locator('.migration-text')).to_be_visible()
        for tab in (page,second):
            tab.locator('.list-field input[type=checkbox]').check()
        assert sw.evaluate('intents.length') == 0
        click('确认并直接迁移 3 首')
        expect(page.get_by_text('Fixture submitted')).to_be_visible()
        second.get_by_text('确认并直接迁移 3 首').click()
        expect(second.get_by_text('另一页已有',exact=False)).to_be_visible()
        assert sw.evaluate('intents.length') == 1
        assert sw.evaluate('intents[0].source') == origin+user_list
        second.close()
        visit('/list/99-media/')
        click('迁移本页清单')
        click('生成迁移文本')
        expect(page.locator('.migration-text')).to_have_value('Overture - Artist')
        expect(page.locator('.migration-excluded').first).to_contain_text('Album (Live) — Artist')
        visit(chart)
        sw.evaluate("chrome.storage.local.set({'ne_aoty_cooldown_v1:https://www.albumoftheyear.org':{until:Date.now()+900000}})")
        click('迁移本页清单')
        click('生成迁移文本')
        expect(page.get_by_text('首曲查询失败 1 项 · 成功结果已保留',exact=True)).to_be_visible()
        expect(page.get_by_text('继续读取未完成项')).to_have_count(0)
        expect(page.locator('.migration-text')).to_have_count(0)
        allow_888['ok']=True
        click('重试失败的 1 项')
        expect(page.locator('.migration-text')).to_have_value('Recovered - Artist')
        allow_888['ok']=False
        sw.evaluate("chrome.storage.local.remove('ne_aoty_first_track_v1:888')")
        visit(ratings)
        click('按本页评分生成歌单')
        click('用已核对代表曲生成分数清单')
        expect(page.locator('.migration-text')).to_have_count(4)
        assert [x.input_value() for x in page.locator('.migration-text').all()] == [f'Song {i} - Artist' for i in (3,2,1,0)]
        page.get_by_label('最低分').fill('89')
        page.locator('.rating-field select').select_option('exact')
        click('应用范围')
        click('用已核对代表曲生成分数清单')
        expect(page.locator('.migration-text')).to_have_count(3)
        expect(page.locator('.rating-sync')).to_contain_text('AOTY · 89 分')
        page.evaluate("document.querySelector('.albumBlock .albumTitle').textContent='Changed'")
        click('用已核对代表曲生成分数清单')
        expect(page.locator('.rating-sync')).to_contain_text('条目或分数已变化')
        expect(page.locator('.migration-text')).to_have_count(0)
        visit('/album/123-a-b/user-reviews/')
        expect(page.locator('.ease-aoty')).to_have_count(0)
        sw.evaluate("chrome.storage.local.set({musicProvider:'qq'})")
        page.set_viewport_size({'width':390,'height':800})
        visit(plain_album)
        page.get_by_role('button',name='搜索歌曲 Interlude 1',exact=True).click()
        expect(page.locator('#ease-qq-host .searchbar input')).to_have_value('Interlude 1 The Hobknobs')
        visit(album)
        btn.click()
        expect(page.locator('#ease-qq-host .searchbar input')).to_have_value('Album (Live) Artist')
        visit(user_list)
        click('迁移本页清单')
        click('生成歌曲清单')
        expect(page.locator('.migration-text')).to_have_value('Intro - Artist\nTrack - Artist\nIntro - Artist')
        expect(page.locator('#ease-qq-host').get_by_text(re.compile('2 行专辑 · 1 张不同发行 · 1 张已缓存 · 0 张待查'))).to_be_visible()
        # Both errors remain per-item failures, with no cooldown, and can be retried immediately.
        visit('/user/sample/list/222/qq-mixed/')
        click('迁移本页清单')
        qq_host = page.locator('#ease-qq-host')
        expect(qq_host.get_by_label('首曲并发')).to_have_value('16')
        qq_host.get_by_label('首曲并发').select_option('8')
        qq_host.get_by_role('button',name='生成歌曲清单',exact=True).click()
        expect(qq_host.get_by_text('首曲查询失败 2 项 · 成功结果已保留',exact=True)).to_be_visible(timeout=10000)
        expect(qq_host.get_by_text(re.compile('2\\. No Track Album — Artist：.*第 1 首'))).to_be_visible()
        expect(qq_host.get_by_text(re.compile('3 行专辑 · 3 张不同发行 · 1 张已缓存 · 0 张待查'))).to_be_visible()
        expect(qq_host.get_by_role('button',name='继续读取未完成项',exact=True)).to_have_count(0)
        expect(qq_host.locator('.migration-text')).to_have_count(0)
        page.evaluate("document.documentElement.setAttribute('data-hold-fixture','')")
        qq_host.get_by_role('button',name='重试首曲失败项',exact=True).click()
        expect(qq_host.get_by_role('button',name='正在读取…',exact=True)).to_be_disabled()
        expect(qq_host.get_by_label('首曲并发')).to_be_disabled()
        expect(qq_host.get_by_role('button',name='排除第 2 项',exact=True)).to_be_disabled()
        expect(qq_host.get_by_role('button',name='重试首曲失败项',exact=True)).to_be_disabled()
        expect(qq_host.get_by_role('button',name='确认跳过首曲失败项',exact=True)).to_be_disabled()
        page.evaluate("""() => {
          document.documentElement.removeAttribute('data-hold-fixture');
          document.dispatchEvent(new Event('release-fixture'));
        }""")
        expect(qq_host.get_by_role('button',name='排除第 2 项',exact=True)).to_be_enabled(timeout=5000)
        # Excluding one failed item cannot publish the other failed album.
        qq_host.get_by_role('button',name='排除第 2 项',exact=True).click()
        expect(qq_host.get_by_role('button',name='排除第 2 项',exact=True)).to_have_count(0)
        expect(qq_host.get_by_role('button',name='重试首曲失败项',exact=True)).to_be_enabled()
        expect(qq_host.locator('.migration-text')).to_have_count(0)
        # No cooldown reset is needed before immediately retrying the remaining album.
        allow_888['ok'] = True
        qq_host.get_by_role('button',name='重试首曲失败项',exact=True).click()
        expect(qq_host.locator('.migration-text')).to_have_value('Intro - Artist\nRecovered - Artist',timeout=8000)
        expect(qq_host.get_by_text(re.compile('3 行专辑 · 3 张不同发行 · 1 张已缓存 · 0 张待查'))).to_be_visible()
        expect(qq_host.get_by_text('未包含 1 项',exact=True)).to_be_visible()
        # Model permission loss in this temporary extension, exercising real script unregistration.
        assert not sw.evaluate('''async () => {
            const original = chrome.permissions.contains;
            chrome.permissions.contains = async () => false;
            try {return await EaseAOTYAccess.sync()} finally {chrome.permissions.contains=original}
        }''')
        assert not sw.evaluate('chrome.scripting.getRegisteredContentScripts({ids:["ease-aoty"]})')
        expect(page.locator('.ease-aoty')).to_have_count(0)
        expect(page.locator('#ease-qq-host')).to_have_count(0)
        visit(song)
        expect(page.locator('.ease-aoty')).to_have_count(0)
        assert not sw.evaluate('writes') and not errors, errors
        print('AOTY Chromium fixtures passed: dual providers, concurrency selector, no cooldown, per-item retries, score ranges and cleanup')
    finally:
        ctx.close()
