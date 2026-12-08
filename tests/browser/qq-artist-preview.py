"""Real Ian McDonald search and CDN images, with isolated test login and no successful follow write."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
import json,os,shutil,urllib.request

root=Path(__file__).resolve().parents[2]
payload={'comm':{'ct':19,'cv':2201,'uin':0,'g_tk':5381,'format':'json'},'req_0':{'module':'music.search.SearchCgiService',
    'method':'DoSearchForQQMusicDesktop','param':{'query':'Ian McDonald','search_type':1,'page_num':1,'num_per_page':3,'highlight':0}}}
req=urllib.request.Request('https://u.y.qq.com/cgi-bin/musicu.fcg',json.dumps(payload).encode(),{'Content-Type':'application/json'})
raw=json.load(urllib.request.urlopen(req,timeout=15))
assert raw.get('code')==0 and raw.get('req_0',{}).get('code')==0,'QQ sample search was rejected; do not retry automatically'
with TemporaryDirectory(prefix='ease-qq-artist-') as temp,sync_playwright() as p:
    ext=Path(temp)/'extension';shutil.copytree(root/'extension',ext)
    m=json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    m['host_permissions']+=['https://u.y.qq.com/*','https://y.qq.com/*','http://u.y.qq.com/*','http://y.qq.com/*','https://qq.com/*','http://qq.com/*']
    (ext/'manifest.json').write_text(json.dumps(m),encoding='utf-8')
    executable=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium-1223/chrome-win64/chrome.exe'
    ctx=p.chromium.launch_persistent_context(str(Path(temp)/'profile'),headless=True,executable_path=str(executable),
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'],viewport={'width':1100,'height':900})
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sample=sw.evaluate('''async(raw)=>{
      const endpoint='https://u.y.qq.com/cgi-bin/musicu.fcg',original=globalThis.fetch;
      if(!raw.req_0.data.body?.singer?.list?.length)throw Error('QQ sample did not return artists');
      await chrome.storage.local.set({musicProvider:'qq'});
      for(const [name,value]of [['uin','123'],['qm_keyst','isolated-test-not-real']])
        await chrome.cookies.set({url:'https://y.qq.com/',domain:'.qq.com',path:'/',name,value,secure:false});
      globalThis.fetch=async(url,init)=>{
        if(String(url).startsWith(endpoint+'?ease_qq_account=1')){
          const q=JSON.parse(init.body).req_0;
          const json=q.method==='GetLoginUserInfo'?{code:0,req_0:{code:0,data:{info:{nick:'Isolated Test User'}}}}
            :q.method==='GetFollowSingerList'?{code:0,req_0:{code:0,data:{Total:0,List:[],HasMore:false,LockFlag:0}}}
            :q.method==='cgi_qry_concern_num'?{code:0,req_0:{code:0,data:{map_singer_num:Object.fromEntries(q.param.vec_userinfo.map(u=>[u.userid,{user_fansnum:4321}]))}}}
            :q.method==='cgi_concern_user_v2'?{code:999}
            :q.method==='DoSearchForQQMusicDesktop'?raw:{code:999};
          return new Response(JSON.stringify(json),{headers:{'Content-Type':'application/json'}});
        }
        return original(url,init);
      };
      return {count:raw.req_0.data.body.singer.list.length,follow_permission:await chrome.permissions.contains({origins:['https://c.y.qq.com/*']})};
    }''',raw)
    assert sample['follow_permission'] is False
    page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('https://rateyourmusic.com/**',lambda r:r.fulfill(content_type='text/html',body='''<html><head><title>Ian McDonald - Rate Your Music</title><style>body{background:#f3f4f7;font-family:Segoe UI;padding:25px}h1{font-size:24px}</style></head><body><h1>Ian McDonald</h1></body></html>'''))
    page.goto('https://rateyourmusic.com/artist/ian-mcdonald/',wait_until='networkidle')
    page.locator('#rym-netease-artist-slot').click()
    rows=page.locator('#ease-qq-host .row');expect(rows).to_have_count(sample['count'],timeout=15000)
    expect(page.get_by_text('已登录 · Isolated Test User',exact=True)).to_be_visible()
    expect(page.locator('#ease-qq-host')).to_have_attribute('data-version',m['version'])
    expect(page.locator('.foot')).to_contain_text('v'+m['version'])
    for row in rows.all():expect(row.get_by_role('button',name='＋ 关注',exact=True)).to_be_visible()
    page.wait_for_function('''()=>[...document.querySelector('#ease-qq-host').shadowRoot.querySelectorAll('img.cover')].every(i=>
      i.src.startsWith('https://y.gtimg.cn/music/photo_new/')&&i.complete&&i.naturalWidth>0)''',timeout=15000)
    first=rows.first.locator('img.cover');assert '_1.jpg' in first.get_attribute('src')
    assert '003D85G41BVvic_0.jpg' in rows.nth(1).locator('img.cover').get_attribute('src')
    page.screenshot(path=str(root/'dist/qq-ian-mcdonald-v64.png'))
    expect(rows.first.locator('.sub')).to_contain_text('粉丝 4,321',timeout=15000)
    rows.first.get_by_role('button',name='＋ 关注',exact=True).click()
    expect(page.locator('.favourite-error')).to_contain_text('接口拒绝请求',timeout=15000)
    for row in rows.all():expect(row.get_by_role('button',name='＋ 关注',exact=True)).to_be_visible()
    page.set_viewport_size({'width':390,'height':844});expect(page.locator('.panel.mobile')).to_be_visible()
    assert page.locator('.panel').evaluate('p=>p.scrollWidth<=p.clientWidth')
    assert not errors,errors
    print(json.dumps({'real_ian_search':sample['count'],'live_avatars_loaded':sample['count'],'follow_visible':True,
      'follow_rejection_explained':True,'panel_version':m['version'],'page_errors':errors}));ctx.close()
