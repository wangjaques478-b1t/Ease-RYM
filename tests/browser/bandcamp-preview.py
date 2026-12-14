"""Run the packaged MV3 code in an isolated Chromium profile with local HTML and mock accounts."""
import json
import os
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[2]
origin = 'https://c418.bandcamp.com'
album = origin+'/album/minecraft-volume-alpha'
song = origin+'/track/key'
music = origin+'/music'
fan = 'https://bandcamp.com/andrew'
other = 'https://other.bandcamp.com/album/minecraft-volume-alpha'
band = '<p id="band-name-location"><span class="title">C418</span></p>'
record = {'@type':'MusicAlbum','@id':album,'name':'Minecraft - Volume Alpha','byArtist':{'name':'C418'},
          'track':{'itemListElement':[{'position':i,'item':{'name':title}} for i,title in enumerate(['Key','Door'],1)]}}
rows = ''.join(f'<tr class="track_row_view"><td class="track-number-col"><div class="track_number">{i}.</div></td>'
               f'<td class="title-col"><div class="title"><a href="/track/key"><span class="track-title">{title}</span></a>'
               '<span class="time">01:05</span></div></td></tr>' for i,title in enumerate(['Key','Door'],1))
header = '<div id="name-section"><h2 class="trackTitle">{}</h2><h3><span><a>C418</a></span></h3></div>'
def card(url, title, artist):
    return f'''<li class="collection-item-container" data-title="{title}"><div class="collection-title-details">
    <a class="item-link" href="{url}"><div class="collection-item-title">{title}<span class="hidden">(gift given)</span></div>
    <div class="collection-item-artist">by {artist}</div></a></div></li>'''
pages = {
    album: header.format('Minecraft - Volume Alpha')+band+'<script type="application/ld+json">'+json.dumps(record)+'</script><table id="track_table">'+rows+'</table>',
    song: header.format('Key')+band,
    music: band+'<ul id="music-grid">'+''.join(f'<li class="music-grid-item"><a href="{url}"><p class="title">{title}</p></a></li>'
        for url,title in [(album,'Minecraft - Volume Alpha'),(song,'Key'),(album,'Minecraft - Volume Alpha')])+'</ul>',
    fan: '<div class="grid active" id="collection-grid"><ol class="collection-grid">'+card(album,'Alpha','C418')+card(other,'Other','Other')+
        '</ol></div><div class="grid" id="wishlist-grid"><ol class="collection-grid">'+card(song,'Key','C418')+'</ol></div>',
    origin+'/merch':band,
}
snapshots = os.environ.get('BANDCAMP_SNAPSHOTS')
if snapshots:
    for key,url in [('album',album),('track',song),('music',music),('fan',fan)]:
        pages[url] = (Path(snapshots)/('ease-bandcamp-'+key+'.html')).read_text(encoding='utf-8')
with TemporaryDirectory(prefix='ease-bandcamp-') as temp, sync_playwright() as pw:
    ext = Path(temp)/'extension'
    if os.environ.get('BANDCAMP_ZIP'):
        from zipfile import ZipFile
        with ZipFile(os.environ['BANDCAMP_ZIP']) as archive:
            archive.extractall(ext)
    else:
        copytree(root/'extension',ext)
    manifest = json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    manifest['host_permissions'] += [x for x in manifest['optional_host_permissions'] if 'bandcamp.com' in x]
    (ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    exe = Path(pw.chromium.executable_path)
    if not exe.exists():
        exe = next((Path(os.environ['LOCALAPPDATA'])/'ms-playwright').glob('chromium-*/chrome-win64/chrome.exe'))
    ctx = pw.chromium.launch_persistent_context(str(Path(temp)/'profile'),headless=True,executable_path=str(exe),
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    try:
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        assert sw.evaluate('EaseBandcampAccess.sync()')
        assert not sw.evaluate('EaseAOTYAccess.sync()')
        sw.evaluate('''() => {
          globalThis.intents=[];globalThis.requests=[];
          globalThis.fetch=async url=>{
            requests.push(url);
            if(url!=="https://other.bandcamp.com/album/minecraft-volume-alpha")return new Response("",{status:429});
            const data={"@type":"MusicAlbum","@id":url,name:"Other",byArtist:{name:"Other"},
              track:{itemListElement:[{position:1,item:{name:"Intro"}}]}};
            return new Response('<script type="application/ld+json">'+JSON.stringify(data)+'</script>');
          };
          const reply=async (path,options={})=>{
            if(path==='/playlist/migrate/submit'){
              intents.push(options.body);
              return {ok:true,requestId:options.body.requestId,status:'submitted',message:'Fixture submitted'};
            }
            const p=path.split('?')[0];
            if(p==='/login/status')return {ok:true,loggedIn:true,profile:{userId:'7',nickname:'Test'}};
            if(p==='/search/album')return {ok:true,items:[{id:1,mid:'a',name:'Minecraft - Volume Alpha',artist:'C418'}],albums:[{id:1,name:'Minecraft - Volume Alpha',artist:'C418'}]};
            return {ok:true,items:[],artists:[],songs:[],total:0};
          };
          callApi=reply;qqAccount={handle:reply};qqMusic={handle:reply};
        }''')
        def serve(route):
            if route.request.url.startswith('chrome-extension://'):
                route.continue_()
            elif snapshots and route.request.url.startswith('https://s4.bcbits.com/client-bundle/1/') and route.request.url.endswith('.css'):
                style = Path(snapshots)/('ease-bandcamp-'+route.request.url.split('/')[-1])
                if style.is_file():
                    route.fulfill(content_type='text/css',body=style.read_bytes())
                else:
                    route.abort()
            elif route.request.url in pages:
                route.fulfill(headers={'Content-Security-Policy':"script-src 'none'"},content_type='text/html',body='<meta charset="utf-8">'+pages[route.request.url])
            else:
                route.abort()
        ctx.route('**/*',serve)
        page = ctx.new_page()
        page.set_default_timeout(4500)
        errors = []
        page.on('pageerror',lambda e: errors.append(e.stack or str(e)))
        def visit(url):
            page.goto(url,wait_until='networkidle')
        def click(label):
            page.get_by_role('button',name=label,exact=True).click()
        def query(value):
            expect(page.locator('.searchbar input')).to_have_value(value)
            page.keyboard.press('Escape')
        visit(sw.url.replace('background.js','popup.html'))
        expect(page.locator('#bandcamp-toggle')).to_have_text('停用 Bandcamp')
        expect(page.locator('#aoty-toggle')).to_have_text('启用 AOTY')
        visit(origin+'/merch')
        expect(page.locator('.ease-bandcamp')).to_have_count(0)
        visit(album)
        expect(page.locator('.ease-bandcamp-track')).to_have_count(24 if snapshots else 2)
        page.locator('#rym-netease-album-slot').click()
        expect(page.get_by_text('★ 评分歌单')).to_have_count(0)
        query('Minecraft - Volume Alpha C418')
        page.locator('.ease-bandcamp-track').nth(1).click()
        query('Door C418')
        page.locator('#rym-netease-artist-slot').click()
        query('C418')
        click('迁移整张专辑')
        click('生成迁移文本')
        songs = page.locator('.migration-text').input_value().splitlines()
        assert len(songs)==(24 if snapshots else 2) and songs[:2]==['Key - C418','Door - C418'],songs
        visit(song)
        page.locator('#rym-netease-song-slot').click()
        query('Key C418')
        visit(music)
        click('迁移本页作品')
        if not snapshots:
            click('生成迁移文本')
            expect(page.locator('.migration-text')).to_have_value('Key - C418\nKey - C418\nKey - C418')
            assert sw.evaluate('requests')==[]
        visit(fan)
        click('迁移本页收藏')
        click('生成迁移文本')
        if snapshots:
            expect(page.get_by_text('继续读取未完成项')).to_be_visible()
            assert len(sw.evaluate('requests')) == 1
        else:
            expect(page.locator('.migration-text')).to_have_value('Key - C418\nIntro - Other')
            assert sw.evaluate('requests')==[other]
            assert not sw.evaluate('intents')
            page.locator('.list-field input[type=checkbox]').check()
            click('确认并直接迁移 2 首')
            expect(page.get_by_text('Fixture submitted')).to_be_visible()
            assert sw.evaluate('intents[0].source')==fan+'/collection'
            page.evaluate("""() => {
                document.querySelector('#collection-grid').classList.remove('active');
                document.querySelector('#wishlist-grid').classList.add('active');
            }""")
            click('迁移本页愿望单')
            click('生成迁移文本')
            expect(page.locator('.migration-text')).to_have_value('Key - C418')
        sw.evaluate("chrome.storage.local.set({musicProvider:'qq'})")
        page.set_viewport_size({'width':390,'height':800})
        visit(album)
        page.locator('#rym-netease-album-slot').click()
        expect(page.locator('#ease-qq-host .searchbar input')).to_have_value('Minecraft - Volume Alpha C418')
        page.keyboard.press('Escape')
        click('迁移整张专辑')
        click('生成歌曲清单')
        expect(page.locator('.migration-text')).to_have_value('\n'.join(songs))
        if not snapshots:
            visit(fan)
            click('迁移本页收藏')
            click('生成歌曲清单')
            expect(page.locator('.migration-text')).to_have_value('Key - C418\nIntro - Other')
            assert sw.evaluate('requests')==[other]
        assert not sw.evaluate('''async () => {
            const original=chrome.permissions.contains;
            chrome.permissions.contains=async()=>false;
            try{return await EaseBandcampAccess.sync()}finally{chrome.permissions.contains=original}
        }''')
        expect(page.locator('.ease-bandcamp')).to_have_count(0)
        expect(page.locator('#ease-qq-host')).to_have_count(0)
        visit(song)
        expect(page.locator('.ease-bandcamp')).to_have_count(0)
        assert not errors,errors
        print('Bandcamp Chromium passed', 'public HTML snapshots' if snapshots else 'offline fixtures')
    finally:
        ctx.close()
