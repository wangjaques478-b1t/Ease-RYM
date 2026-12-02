"""Local popup checks: mock permission and OAuth results, no real login or token."""
from pathlib import Path
import os, json
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with sync_playwright() as p:
    existing = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    options = {'headless': True}
    if existing.is_file(): options['executable_path'] = str(existing)
    browser = p.chromium.launch(**options)
    page = browser.new_page(viewport={'width': 440, 'height': 1000})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script('''(() => {
      window.mock = {connected:false, connects:0, requests:0, allow:true};
      window.chrome = {
        permissions:{contains:async()=>false,request:async()=>{mock.requests++;return mock.allow;}},
        storage:{local:{get:async()=>({mode:'pure'}),set:async()=>{}},onChanged:{addListener(){}}},
        runtime:{getManifest:()=>({version:'0.2.41'}),sendMessage:(msg,done)=>{
          if(msg.type==='spotifyStatus')done({ok:true,connected:mock.connected,clientId:'08defacedfb14003a74211b46ff60d48',redirectUri:'https://cpnifblkgfbdmcliindaibbcnlknjpik.chromiumapp.org/spotify'});
          else if(msg.type==='spotifyConnect'){mock.connects++;mock.connected=true;done({ok:true,connected:true});}
          else if(msg.type==='spotifyDisconnect'){mock.connected=false;done({ok:true,connected:false,message:'已断开本机 Spotify 查询'});}
          else if(msg.type==='getSettings')done({mode:'pure',playMode:'web'});
          else done({ok:true,loggedIn:false});
        }}};
    })();''')
    page.goto((root / 'extension/popup.html').as_uri(), wait_until='networkidle')
    expect(page.locator('#catalog-settings')).not_to_have_attribute('open', '')
    expect(page.locator('#spotify-state')).not_to_be_visible()
    expect(page.locator('#metadata-enable')).not_to_be_visible()
    page.get_by_text('曲库查询', exact=True).click()
    expect(page.locator('#spotify-state')).to_be_visible()
    expect(page.locator('#metadata-enable')).to_be_visible()
    page.get_by_text('配置 Spotify 连接', exact=True).click()
    expect(page.locator('#spotify-client-id')).to_have_value('08defacedfb14003a74211b46ff60d48')
    expect(page.get_by_role('textbox',name='Spotify 回调地址')).to_have_value('https://cpnifblkgfbdmcliindaibbcnlknjpik.chromiumapp.org/spotify')
    assert page.evaluate('mock.requests') == 0 and page.evaluate('mock.connects') == 0
    page.get_by_role('button',name='连接 Spotify',exact=True).click()
    expect(page.get_by_text('Spotify 已连接。RYM 未取得首曲时，将优先查询 Spotify；浏览器重启后需重新连接。',exact=True)).to_be_visible()
    assert page.evaluate('mock.requests') == 1 and page.evaluate('mock.connects') == 1
    page.get_by_role('button',name='断开 Spotify',exact=True).click()
    expect(page.get_by_text('已断开本机 Spotify 查询',exact=True)).to_be_visible()
    page.evaluate('mock.allow=false')
    page.get_by_role('button',name='连接 Spotify',exact=True).click()
    expect(page.get_by_text('未获得 Spotify 访问权限，可稍后重新连接',exact=True)).to_be_visible()
    assert page.evaluate('mock.connects') == 1
    assert page.locator('body').evaluate('(e)=>e.scrollWidth<=window.innerWidth')
    # Source statuses stay visible when OAuth settings are collapsed.
    page.locator('#spotify-settings > summary').click()
    expect(page.locator('#spotify-state')).to_have_text('未连接')
    expect(page.locator('#metadata-state')).to_have_text('未启用')
    page.get_by_role('button',name='启用外部曲库查询',exact=True).click()
    expect(page.locator('#metadata-state')).to_have_text('未启用')
    expect(page.locator('#metadata-hint')).to_contain_text('未获得访问权限')
    page.evaluate('mock.allow=true')
    page.get_by_role('button',name='启用外部曲库查询',exact=True).click()
    expect(page.locator('#metadata-state')).to_have_text('已启用')
    expect(page.locator('#metadata-enable')).to_be_hidden()
    page.evaluate("showLoggedIn({nickname:'sL0wJamzZz',userId:'13559315229'}, {canCloseWebsite:true})")
    refresh = page.get_by_role('button', name='刷新', exact=True)
    assert refresh.evaluate('(e)=>e.clientWidth >= 48')
    page.locator('#catalog-settings > summary').click()
    expect(page.locator('#spotify-state')).not_to_be_visible()
    expect(page.locator('#metadata-hint')).not_to_be_visible()
    page.screenshot(path=str(root/'dist/popup-v0.2.55.png'), full_page=True)
    page.locator('#catalog-settings > summary').click()
    expect(page.locator('#metadata-state')).to_have_text('已启用')
    # Check narrow Android settings layout as well.
    page.set_viewport_size({'width':320,'height':900})
    page.evaluate("document.documentElement.setAttribute('data-android','true')")
    page.locator('#spotify-settings > summary').click()
    assert page.locator('body').evaluate('(e)=>e.scrollWidth<=window.innerWidth')
    assert not errors, errors
    print(json.dumps({'spotify_popup':'passed','automatic_permission_requests':0,'connect_after_click':1,'denial_handled':True,'console_errors':errors}))
    browser.close()
