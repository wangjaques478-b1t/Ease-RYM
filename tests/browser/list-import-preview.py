"""RYM list import UI checks using local HTML and mocked NetEase, without real account writes."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import base64
import json
import os
import re

root = Path(__file__).resolve().parents[2]
source = 'https://rateyourmusic.com/list/MarilynRoxie/sonemic-selects-christmas-music/'
icon = 'data:image/png;base64,' + base64.b64encode((root / 'extension/icons/netease256.png').read_bytes()).decode()

def row(kind, slug, title, artist='Artist'):
    path = '/song/artist/'+slug+'/' if kind=='song' else '/release/album/artist/'+slug+'/' if kind=='album' else '/artist/'+slug+'/'
    return f'''<tr><td><a href="{path}"><img alt="" src="{icon}" width="30"></a></td><td>
      <a class="list_artist" href="/artist/{artist.lower()}/">{artist}</a><br>
      <a class="{'list_song' if kind=='song' else 'list_album'}" href="{path}">{title}</a>
      <p class="list_item_comment">A note mentioning <a href="/song/other/not-an-entry/">another song</a>.</p></td></tr>'''

def html(rows, next_page=False):
    pagination = f'<div class="pagination"><a href="{source}2/?_wl_challenge_response=secret">Next</a></div>' if next_page else ''
    return f'''<!doctype html><html><head><title>Christmas Music - Rate Your Music</title><style>
      body{{margin:0;background:#f2f3f6;font:14px Segoe UI,sans-serif;color:#24262a}}header{{padding:18px 30px;background:white;color:#4279ac;font-size:22px}}main{{padding:24px 34px}}h1{{font-size:24px}}table{{background:#fff;width:80%;border-collapse:collapse}}td{{padding:12px;border-bottom:1px solid #ddd}}a{{color:#326cad}}p{{color:#777}}
      </style></head><body><header>RYM · List import preview</header><main><h1>Christmas Music</h1>
      <p>模拟列表：包含专辑、歌曲、重复曲目和未匹配项。</p><table id="user_list">{rows}</table>{pagination}</main></body></html>'''

first = html(row('song','first','First Christmas') + row('album','winter','Winter Album'), True)
second = html(row('song','first','First Christmas') + row('song','missing','Missing Christmas') + row('artist','someone','Someone', 'Someone'))

with sync_playwright() as p:
    existing = Path(os.environ.get('LOCALAPPDATA', 'C:/Users/HP/AppData/Local')) / 'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    options = {'headless':True}
    if existing.is_file(): options['executable_path'] = str(existing)
    browser = p.chromium.launch(**options)
    page = browser.new_page(viewport={'width':1150,'height':950},device_scale_factor=1.5)
    errors, requests = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    def serve_rym(route):
        url = route.request.url
        requests.append(url)
        if '/release/' in url:
            if '/qq-fail/' in url:
                route.fulfill(status=200, content_type='text/html', body='<title>Release</title><p>No tracklist</p>')
                return
            if '/qq-pause/' in url:
                if page.evaluate("localStorage.getItem('mock_qq_pause')"):
                    route.fulfill(status=403, content_type='text/html', body='<title>Blocked</title>')
                    return
                route.fulfill(status=200, content_type='text/html', body='<title>Release</title><div id="tracks"><div class="track"><span class="tracklist_num">1</span><span class="tracklist_title">Paused Intro</span></div></div>')
                return
            if '/qq-untried/' in url:
                route.fulfill(status=200, content_type='text/html', body='<title>Release</title><div id="tracks"><div class="track"><span class="tracklist_num">1</span><span class="tracklist_title">Untried Intro</span></div></div>')
                return
            if page.evaluate("localStorage.getItem('mock_403')"):
                route.fulfill(status=403, content_type='text/html', body='<title>Blocked</title>')
                return
            slug = url.rstrip('/').split('/')[-1]
            title = 'Winter' if slug == 'winter' else titles[int(slug.split('-')[-1])]
            if title == 'Aesthetically Speaking' and page.evaluate("localStorage.getItem('mock_timeout')"):
                body = '<title>Release</title><p>No tracklist</p>'
            else:
                body = f'<title>Release</title><div id="tracks"><div class="track"><span class="tracklist_num">1</span><span class="tracklist_title">{title} Intro</span></div><div class="track"><span class="tracklist_num">2</span><span class="tracklist_title">Later Song</span></div></div>'
            route.fulfill(status=200, content_type='text/html', body=body)
        else:
            route.fulfill(status=200, content_type='text/html', body=second if '/2/' in url else first)
    page.route('https://rateyourmusic.com/**', serve_rym)
    page.add_init_script('''(() => {
      const icon=ICON;
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
        if(localStorage.getItem('mock_deny_copy'))throw new Error('denied');
        localStorage.setItem('mock_copied',text);
      }}});
      const read=()=>JSON.parse(localStorage.getItem('mock_storage')||'{}');
      const save=data=>localStorage.setItem('mock_storage',JSON.stringify(data));
      const net=()=>JSON.parse(localStorage.getItem('mock_net')||'[]');
      const write=value=>{const all=net();all.push(value);localStorage.setItem('mock_net',JSON.stringify(all));};
      let migrationService;
      window.chrome={storage:{onChanged:{addListener(){}},local:{get:async key=>Array.isArray(key)?Object.fromEntries(key.map(k=>[k,read()[k]])):({[key]:read()[key]}),set:async obj=>save({...read(),...obj})}},
        runtime:{getURL(){return icon},sendMessage(msg,callback){
          if(!callback)return;
          if(msg.type==='getSettings'){callback({mode:'pure',playMode:'web',musicProvider:localStorage.getItem('mock_provider')||'netease'});return;}
          const url=new URL(msg.path||'/','https://fixture');const body=msg.options?.body;let result;
          if(url.pathname.startsWith('/playlist/migrate/')){
            migrationService ||= NEMigrationService.create({scope:'browser_fixture',account:async()=>({userId:7}),
              store:{get:async key=>read()[key],set:async(key,value)=>save({...read(),[key]:value})},
              call:async(path,payload)=>{
                if(path.endsWith('/create')){
                  localStorage.setItem('mock_migrate_count',String(Number(localStorage.getItem('mock_migrate_count')||0)+1));
                  localStorage.setItem('mock_migrate_payload',JSON.stringify(payload));
                  if(localStorage.getItem('mock_migrate_uncertain'))return {networkError:true};
                  return {status:200,json:{code:200,data:{taskId:'777'}}};
                }
                return {status:200,json:{code:200,data:[{taskId:'777',status:2,progress:64,successCount:2}]}};
              }});
            const task=url.pathname.endsWith('/submit')?migrationService.submit(body):url.pathname.endsWith('/attach')?
              migrationService.attach(body):migrationService.status(url.searchParams.get('requestId'));
            task.then(callback).catch(error=>callback({ok:false,message:error.message}));return;
          }
          if(url.pathname.startsWith('/metadata/')){localStorage.setItem('mock_metadata',url.pathname);throw Error('List must not query external metadata: '+url.pathname);}
          else if(url.pathname==='/login/status')result=localStorage.getItem('mock_logout')?{ok:true,loggedIn:false}:{ok:true,loggedIn:true,profile:{userId:7,nickname:'Fixture User'}};
          else if(url.pathname.startsWith('/search/')){
            const attempt=Number(localStorage.getItem('mock_search_count')||0)+1;
            localStorage.setItem('mock_search_count',String(attempt));
            if(Number(localStorage.getItem('mock_limit_at'))===attempt){
              setTimeout(()=>callback({ok:false,rateLimited:true,code:405,retryAt:Date.now()+60000,message:'网易云暂时限制搜索 code 405'}),30);return;
            }
            const q=url.searchParams.get('q');const missing=q.includes('Missing');
            const album=url.pathname.endsWith('/album');
            const item={id:album?201:11,mid:album?'alb01':'song01',name:album?'Winter Album':'First Christmas',artist:'Artist',year:2026};
            result={ok:true,albums:album&&!missing?[item,{...item,id:202}]:[],songs:!album&&!missing?[item,{...item,id:12}]:[],items:!missing?[item]:[]};
          }else if(url.pathname==='/album/detail')result={ok:true,album:{id:201,name:'Winter Album',songs:[{id:21,name:'Winter Intro',artist:'Artist'},{id:22,name:'Later Song',artist:'Artist'}]}};
          else if(url.pathname==='/playlist/import/prepare'){
            const ids=[...new Set(body.ids)];result={ok:true,jobId:body.jobId,status:'ready',name:body.name,source:body.source,
              userId:'7',total:ids.length,duplicates:body.ids.length-ids.length,skippedEntries:body.skippedEntries,verified:0,complete:false};
            save({...read(),mockJob:result,mockIds:ids,mockPrivacy:body.privacy});
          }else if(url.pathname==='/playlist/import/status')result={...read().mockJob,ok:true};
          else if(url.pathname==='/playlist/import/step'){
            const job=read().mockJob;
            if(job.status==='ready'){job.status='adding';job.playlistId='99';write('create');}
            else if(job.status==='adding'){job.status='verifying';job.verified=job.total;write({tracks:read().mockIds});}
            else{job.status='complete';job.complete=true;job.message='曲目与顺序已核验';}
            job.ok=job.complete;save({...read(),mockJob:job});result=job;
          }else result={ok:false,message:'Unexpected mock path '+url.pathname};
          setTimeout(()=>callback(result),30);
        }}};
    })();'''.replace('ICON',json.dumps(icon)))
    names=['lib/aoty.js','lib/bandcamp.js','lib/migration-service.js']+json.loads((root/'extension/manifest.json').read_text(encoding='utf-8'))['content_scripts'][0]['js']
    page.add_init_script('\n'.join((root/'extension'/name).read_text(encoding='utf-8') for name in names))
    page.goto(source+'?_wl_challenge_id=secret',wait_until='networkidle')
    page.locator('#rym-netease-list-slot').click()
    expect(page.get_by_label('首曲并发')).to_have_value('16')
    page.get_by_label('首曲并发').select_option('4')
    page.get_by_role('button',name='生成迁移文本',exact=True).click()
    text='First Christmas - Artist\nWinter Intro - Artist\nFirst Christmas - Artist\nMissing Christmas - Artist'
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_value(text)
    expect(page.get_by_text(re.compile('1 行专辑 · 1 张不同发行 · 0 张已缓存 · 0 张待查'))).to_be_visible()
    assert page.evaluate("Number(localStorage.getItem('mock_search_count')||0)")==0
    expect(page.get_by_role('button', name='查看未包含（1）',exact=True)).to_be_visible()
    page.get_by_role('button', name='查看未包含（1）',exact=True).click()
    expect(page.get_by_text(re.compile('Someone.*不是单曲条目'))).to_be_visible()
    page.get_by_text('已将 1 张专辑转换为首曲 · 点击核对',exact=True).click()
    expect(page.get_by_text(re.compile('Winter Album.*Winter Intro'))).to_be_visible()
    page.get_by_role('button',name='复制迁移文本',exact=True).click()
    expect(page.get_by_text(re.compile('^已复制。请到网易云'))).to_be_visible()
    assert page.evaluate("localStorage.getItem('mock_copied')")==text
    with page.expect_download() as info:
        page.get_by_role('button',name='下载 TXT',exact=True).click()
    assert info.value.suggested_filename=='Christmas Music.txt'
    assert Path(info.value.path()).read_text(encoding='utf-8')==text
    page.evaluate("localStorage.setItem('mock_deny_copy','1')")
    page.get_by_role('button',name='复制迁移文本',exact=True).click()
    expect(page.get_by_text('复制未成功，请点击文本框后全选复制，或下载 TXT。',exact=True)).to_be_visible()
    page.evaluate("localStorage.removeItem('mock_deny_copy')")
    assert page.locator('.panel').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
    page.screenshot(path=str(root/'dist/list-text-migration-preview.png'))
    expect(page.get_by_text('逐首匹配导入（原方式）',exact=True)).to_have_count(0)
    expect(page.get_by_role('button',name='读取列表并匹配',exact=True)).to_have_count(0)
    expect(page.get_by_role('checkbox',name='私密歌单',exact=True)).to_have_count(0)
    assert any(url==source+'2/' for url in requests)
    assert all('challenge' not in url for url in requests[1:])
    assert page.evaluate("() => {try {NEListImport.parse(new DOMParser().parseFromString('<title>Just a moment...</title>','text/html'),location.href);return false;}catch{return true;}}")
    assert page.evaluate("() => {const d=new DOMParser().parseFromString('<h1>Mixed</h1><table id=user_list><tr><td><a class=list_film href=/film/example/>A Film</a></td></tr></table>','text/html');const p=NEListImport.parse(d,location.href);return p.entries.length===1&&p.entries[0].type==='unsupported';}")
    assert page.evaluate("""() => {
      const d=new DOMParser().parseFromString('<h1>Real layout</h1><table id=user_list><tr><td><a href=/song/laufey-dodie/love-to-keep-me-warm/><img alt=cover></a></td><td><h3><a href=/song/laufey-dodie/love-to-keep-me-warm/>Love to Keep Me Warm</a>(2021)</h3><h4><a href=/artist/laufey>Laufey /</a> <a href=/artist/dodie>dodie</a></h4></td></tr><tr><td><h3>Kirov Orchestra / Valery Gergiev</h3><h3><a href=/release/album/kirov/the-nutcracker/>The Nutcracker</a> (1998)</h3></td></tr></table>','text/html');
      const entries=NEListImport.parse(d,location.href).entries;
      return entries.length===2&&entries[0].title==='Love to Keep Me Warm'&&entries[0].artist==='Laufey / dodie'&&entries[1].artist==='Kirov Orchestra / Valery Gergiev';
    }""")
    # The same RYM list goes through the QQ panel with the shared batched cache and no metadata fallback.
    page.evaluate("localStorage.setItem('mock_provider','qq')")
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    expect(page.locator('#ease-qq-host').get_by_label('首曲并发')).to_have_value('16')
    page.locator('#ease-qq-host').get_by_label('首曲并发').select_option('8')
    page.get_by_role('button',name='生成歌曲清单',exact=True).click()
    expect(page.locator('#ease-qq-host .migration-text')).to_have_value(text)
    expect(page.locator('#ease-qq-host').get_by_text(re.compile('1 行专辑 · 1 张不同发行 · 1 张已缓存 · 0 张待查'))).to_be_visible()
    assert len([url for url in requests if '/release/' in url])==1
    assert page.evaluate("localStorage.getItem('mock_metadata')") is None
    # Verify independent failures, continued reads, immediate retry and QQ match confirmation.
    qq_mixed_source='https://rateyourmusic.com/list/MarilynRoxie/qq-mixed-state/'
    qq_mixed_html=html(row('album','qq-fail','Fail Album')+row('album','qq-pause','Pause Album')+row('album','qq-untried','Untried Album'))
    page.route(qq_mixed_source,lambda route:route.fulfill(status=200,content_type='text/html',body=qq_mixed_html))
    page.evaluate("localStorage.setItem('mock_qq_pause','1')")
    page.goto(qq_mixed_source,wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    qq_host=page.locator('#ease-qq-host')
    qq_host.get_by_role('button',name='生成歌曲清单',exact=True).click()
    expect(qq_host.get_by_text(re.compile('3 行专辑 · 3 张不同发行 · 0 张已缓存 · 0 张待查'))).to_be_visible(timeout=10000)
    expect(qq_host.get_by_text('首曲查询失败 2 项 · 成功结果已保留',exact=True)).to_be_visible()
    expect(qq_host.get_by_text(re.compile('1\\. Fail Album — Artist：.*曲目表'))).to_be_visible()
    expect(qq_host.get_by_role('button',name='继续读取未完成项',exact=True)).to_have_count(0)
    expect(qq_host.get_by_role('button',name='排除第 1 项',exact=True)).to_be_enabled()
    expect(qq_host.get_by_role('button',name='重试首曲失败项',exact=True)).to_be_enabled()
    expect(qq_host.get_by_role('button',name='确认跳过首曲失败项',exact=True)).to_be_enabled()
    expect(qq_host.locator('.migration-text')).to_have_count(0)
    # Hold the retry cache read so we can deterministically assert disabled states while reading.
    page.evaluate("""() => {
      const orig = chrome.storage.local.get;
      chrome.storage.local.get = keys => new Promise((resolve, reject) => {
        window.__releaseQqRead = () => { chrome.storage.local.get = orig; orig(keys).then(resolve, reject); };
      });
    }""")
    qq_host.get_by_role('button',name='重试首曲失败项',exact=True).click()
    expect(qq_host.get_by_role('button',name='正在读取…',exact=True)).to_be_disabled()
    expect(qq_host.get_by_label('首曲并发')).to_be_disabled()
    expect(qq_host.get_by_role('button',name='排除第 1 项',exact=True)).to_be_disabled()
    expect(qq_host.get_by_role('button',name='重试首曲失败项',exact=True)).to_be_disabled()
    expect(qq_host.get_by_role('button',name='确认跳过首曲失败项',exact=True)).to_be_disabled()
    page.evaluate("window.__releaseQqRead()")
    expect(qq_host.get_by_role('button',name='排除第 1 项',exact=True)).to_be_enabled()
    expect(qq_host.get_by_role('button',name='继续读取未完成项',exact=True)).to_have_count(0)
    # Excluding one failed item cannot publish the remaining failed release.
    qq_host.get_by_role('button',name='排除第 1 项',exact=True).click()
    expect(qq_host.get_by_role('button',name='排除第 1 项',exact=True)).to_have_count(0)
    expect(qq_host.get_by_role('button',name='重试首曲失败项',exact=True)).to_be_enabled()
    expect(qq_host.locator('.migration-text')).to_have_count(0)
    # Retry immediately after clearing only the fixture HTTP failure. Old cooldown is ignored.
    page.evaluate("""() => {
      localStorage.removeItem('mock_qq_pause');
      const s = JSON.parse(localStorage.getItem('mock_storage') || '{}');
      s['ne_rym_metadata_cooldown_v1:'+location.origin]=Date.now()+900000;
      localStorage.setItem('mock_storage', JSON.stringify(s));
    }""")
    qq_host.get_by_role('button',name='重试首曲失败项',exact=True).click()
    expect(qq_host.locator('.migration-text')).to_have_value('Paused Intro - Artist\nUntried Intro - Artist')
    expect(qq_host.get_by_text(re.compile('3 行专辑 · 3 张不同发行 · 0 张已缓存 · 0 张待查'))).to_be_visible()
    qq_host.get_by_role('button',name='批量匹配 QQ 歌曲',exact=True).click()
    expect(qq_host.get_by_text('核对 QQ 匹配结果（2）',exact=True)).to_be_visible()
    expect(qq_host.get_by_text('未包含 1 项',exact=True)).to_be_visible()
    expect(qq_host.get_by_role('button',name='选择 QQ 歌单并确认录入',exact=True)).to_be_disabled()
    qq_host.get_by_role('checkbox',name='我确认省略上述未包含的条目',exact=True).check()
    expect(qq_host.get_by_role('button',name='选择 QQ 歌单并确认录入',exact=True)).to_be_enabled()
    page.evaluate("localStorage.removeItem('mock_provider')")
    page.goto(source+'?_wl_challenge_id=secret',wait_until='networkidle')
    legacy={
        'ne_list_import_resume:pure:'+source:'old-job',
        'ne_list_match_v1:pure:'+source:{'retryAt':9999999999999,'selected':'11'}
    }
    page.evaluate('(data)=>{localStorage.clear();localStorage.setItem("mock_storage",JSON.stringify(data));localStorage.setItem("mock_logout","1");}',legacy)
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    page.get_by_role('button',name='生成迁移文本',exact=True).click()
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_value(text)
    assert page.evaluate("Number(localStorage.getItem('mock_search_count')||0)")==0
    saved=page.evaluate("JSON.parse(localStorage.getItem('mock_storage'))")
    assert all(saved.get(key)==value for key,value in legacy.items())
    assert any(key.startswith('ne_rym_first_track_v1:') for key in saved)
    expect(page.get_by_text('逐首匹配导入（原方式）',exact=True)).to_have_count(0)
    page.evaluate('localStorage.clear()')
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    page.get_by_role('button',name='生成迁移文本',exact=True).click()
    direct=page.get_by_role('button',name='确认并直接迁移 4 首',exact=True)
    expect(direct).to_be_disabled()
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count')||0)")==0
    page.get_by_role('checkbox',name='我已核对清单，确认省略未包含的条目，并接受网易云默认歌单可见性',exact=True).check()
    expect(direct).to_be_enabled()
    direct.click()
    expect(page.get_by_text('网易云任务 ID：777',exact=True)).to_be_visible()
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count'))")==1
    assert page.evaluate("Number(localStorage.getItem('mock_search_count')||0)")==0
    payload=page.evaluate("JSON.parse(localStorage.getItem('mock_migrate_payload'))")
    assert payload['importStarPlaylist']==False and payload['playlistName']=='Christmas Music'
    assert 'rpc://playlist/import?text=' in json.loads(payload['songs'])[0]['url']
    page.get_by_role('button',name='刷新迁移进度',exact=True).click()
    expect(page.get_by_text('网易云返回的迁移进度',exact=True)).to_be_visible()
    page.get_by_text('网易云返回的迁移进度',exact=True).click()
    expect(page.get_by_text('progress: 64',exact=True)).to_be_visible()
    assert page.locator('.panel').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
    page.screenshot(path=str(root/'dist/list-direct-migration-preview.png'))
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    expect(page.get_by_text('网易云任务 ID：777',exact=True)).to_be_visible()
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count'))")==1
    page.evaluate("localStorage.clear();localStorage.setItem('mock_migrate_uncertain','1')")
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    page.get_by_role('button',name='生成迁移文本',exact=True).click()
    page.get_by_role('checkbox',name='我已核对清单，确认省略未包含的条目，并接受网易云默认歌单可见性',exact=True).check()
    page.get_by_role('button',name='确认并直接迁移 4 首',exact=True).click()
    expect(page.get_by_role('button',name='绑定迁移任务',exact=True)).to_be_visible()
    page.get_by_role('button',name='刷新迁移进度',exact=True).click()
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count'))")==1
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    expect(page.get_by_role('button',name='绑定迁移任务',exact=True)).to_be_visible()
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count'))")==1
    # Reproduce the screenshot's 32-album workload with a single source timeout.
    user_source='https://rateyourmusic.com/list/Ingratius/the-music-that-led-to-vaporwave-2008-2011-%F0%9F%8C%85%F0%9F%8C%86%F0%9F%92%BB/'
    titles=['Aesthetically Speaking' if i==1 else f'Album {i}' for i in range(32)]
    page.route(user_source,lambda route:route.fulfill(status=200,content_type='text/html',body=html(''.join(row('album',f'album-{i}',title) for i,title in enumerate(titles)))))
    page.evaluate("localStorage.clear();localStorage.setItem('mock_32','1');localStorage.setItem('mock_timeout','1')")
    page.goto(user_source,wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    page.get_by_role('button',name='生成迁移文本',exact=True).click()
    retry=page.get_by_role('button',name='重试失败的 1 项',exact=True)
    expect(retry).to_be_enabled(timeout=25000)
    expect(page.get_by_text(re.compile('已处理全部 32 张专辑，其中 1 张首曲查询失败'))).to_be_visible()
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_count(0)
    expect(page.get_by_role('button',name=re.compile('确认并直接迁移'))).to_have_count(0)
    album_reads=[url for url in requests if '/release/album/artist/album-' in url]
    assert len(album_reads)==32
    assert page.locator('.panel').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
    page.evaluate("localStorage.removeItem('mock_timeout')")
    retry.click()
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_value('\n'.join(title+' Intro - Artist' for title in titles))
    attempts=[url for url in requests if '/release/album/artist/album-' in url]
    assert len(attempts)==33 and attempts[-1].endswith('/album-1/')
    # Generating again must reuse the RYM cache, without any additional release reads.
    page.get_by_role('button',name='重新生成迁移文本',exact=True).click()
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_value('\n'.join(title+' Intro - Artist' for title in titles))
    assert len([url for url in requests if '/release/album/artist/album-' in url])==33
    expect(page.get_by_role('button',name=re.compile('Deezer'))).to_have_count(0)
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count')||0)")==0
    # HTTP errors finish the whole batch as failures, with no cooldown or partial text.
    before=len([url for url in requests if '/release/' in url])
    page.evaluate("localStorage.clear();localStorage.setItem('mock_403','1')")
    page.reload(wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    page.get_by_role('button',name='生成迁移文本',exact=True).click()
    expect(page.get_by_text('首曲查询失败 32 项 · 成功结果已保留',exact=True)).to_be_visible()
    expect(page.get_by_role('button',name='继续读取未完成项',exact=True)).to_have_count(0)
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_count(0)
    assert len([url for url in requests if '/release/' in url])-before==32
    page.evaluate("localStorage.removeItem('mock_403')")
    page.get_by_role('button',name='重试失败的 32 项',exact=True).click()
    expect(page.get_by_role('textbox',name='迁移歌曲文本',exact=True)).to_have_value('\n'.join(title+' Intro - Artist' for title in titles))
    assert len([url for url in requests if '/release/' in url])-before==64
    assert page.evaluate("Number(localStorage.getItem('mock_migrate_count')||0)")==0
    assert not errors,errors
    print(json.dumps({'browser_checks':'passed','pages':2,'entries':5,'migration_lines':4,
        'creation_before_confirmation':0,'creation_count':1,'resume_verified':True,'timeout_batch':32,'retry_queries':1,'console_errors':errors},ensure_ascii=False))
    browser.close()
