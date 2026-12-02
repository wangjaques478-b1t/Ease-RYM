"""Test the local diagnostic popup with fixtures; no NetEase account or network."""
from pathlib import Path
import os, json
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with sync_playwright() as p:
    existing = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    options = {'headless': True}
    if existing.is_file(): options['executable_path'] = str(existing)
    browser = p.chromium.launch(**options)
    page = browser.new_page(viewport={'width': 360, 'height': 900})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script('''(() => {
      window.mock = {diagnostics:0, copied:'', api:[], report:{requests:42,cacheHits:9,events:[{status:200,code:-462,route:'/api/search/get'}]}};
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{mock.copied=text;}}});
      window.chrome = {
        permissions:{contains:async()=>false},
        storage:{local:{get:async()=>({mode:'pure'}),set:async()=>{}},onChanged:{addListener(){}}},
        runtime:{getManifest:()=>({version:'0.2.42'}),sendMessage:(msg,done)=>{
          if(msg.type==='api')mock.api.push(msg.path);
          if(msg.path==='/search/diagnostic'){mock.diagnostics++;done({ok:true,summary:'搜索请求 42 次；最近拒绝 code -462',diagnostic:mock.report});}
          else if(msg.type==='spotifyStatus')done({ok:true,connected:false});
          else if(msg.type==='getSettings')done({mode:'pure',playMode:'web'});
          else done({ok:true,loggedIn:false});
        }}};
    })();''')
    page.goto((root/'extension/popup.html').as_uri(),wait_until='networkidle')
    page.evaluate('mock.api=[]')
    page.get_by_role('button',name='搜索诊断',exact=True).click()
    expect(page.locator('#search-report')).to_have_value(page.evaluate('JSON.stringify(mock.report,null,2)'))
    assert page.evaluate('mock.api') == ['/search/diagnostic']
    assert page.locator('#search-report').get_attribute('readonly') == ''
    page.get_by_role('button',name='复制诊断',exact=True).click()
    expect(page.get_by_role('button',name='已复制',exact=True)).to_be_visible()
    assert json.loads(page.evaluate('mock.copied'))['requests'] == 42
    page.evaluate("() => { navigator.clipboard.writeText=async()=>{throw Error('denied');}; }")
    page.get_by_role('button',name='已复制',exact=True).click()
    expect(page.get_by_role('button',name='请手动复制',exact=True)).to_be_visible()
    page.get_by_role('button',name='刷新记录',exact=True).click()
    assert page.evaluate('mock.diagnostics') == 2
    assert page.locator('body').evaluate('(e)=>e.scrollWidth<=window.innerWidth')
    assert not errors, errors
    print(json.dumps({'search_diagnostic':'passed','local_only':True,'copy_and_denial':'passed','console_errors':errors}))
    browser.close()
