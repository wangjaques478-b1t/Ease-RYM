"""Popup permission, session credential handling, and narrow layouts; mock key only."""
from pathlib import Path
import os, json
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with sync_playwright() as p:
    exe = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    browser = p.chromium.launch(headless=True, **({'executable_path': str(exe)} if exe.is_file() else {}))
    page = browser.new_page(viewport={'width': 440, 'height': 1100})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script('''(() => {
      window.mock={connected:false,requests:0,connects:0,allow:true};
      window.chrome={permissions:{contains:async()=>false,request:async()=>{mock.requests++;return mock.allow;}},
        storage:{local:{get:async()=>({mode:'pure'}),set:async()=>{}},onChanged:{addListener(){}}},
        runtime:{getManifest:()=>({version:'0.2.88'}),sendMessage:(msg,done)=>{
          if(msg.type==='tavilyConnect'){mock.connects++;mock.connected=true;done({ok:true,connected:true,requests:0,remaining:1000});}
          else if(msg.type==='tavilyDisconnect'){mock.connected=false;done({ok:true,connected:false,message:'已断开 Tavily，并清除本机会话 Key'});}
          else if(msg.type==='tavilyStatus')done({ok:true,connected:mock.connected,requests:0,remaining:1000});
          else if(msg.type==='getSettings')done({mode:'pure',playMode:'web'});
          else done({ok:true,loggedIn:false});
        }}};
    })();''')
    page.goto((root / 'extension/popup.html').as_uri(), wait_until='networkidle')
    assert page.evaluate('mock.requests') == 0 and page.evaluate('mock.connects') == 0
    page.locator('#catalog-settings > summary').click()
    expect(page.locator('#tavily-state')).to_have_text('未连接')
    page.locator('#tavily-settings > summary').click()
    expect(page.locator('#tavily-key')).to_have_attribute('type', 'password')
    expect(page.locator('#tavily-key')).to_have_value('')
    page.locator('#tavily-connect').click()
    expect(page.locator('#tavily-hint')).to_contain_text('有效')
    assert page.evaluate('mock.requests') == 0
    page.locator('#tavily-key').fill('tvly-' + 'x'*40)
    page.evaluate('mock.allow=false')
    page.locator('#tavily-connect').click()
    expect(page.locator('#tavily-hint')).to_contain_text('未获得访问权限')
    assert page.evaluate('mock.connects') == 0
    page.evaluate('mock.allow=true')
    page.locator('#tavily-connect').click()
    expect(page.locator('#tavily-state')).to_have_text('已连接')
    expect(page.locator('#tavily-key')).to_have_value('')
    expect(page.locator('#tavily-hint')).to_contain_text('1000')
    page.locator('#tavily-disconnect').click()
    expect(page.locator('#tavily-state')).to_have_text('未连接')
    expect(page.locator('#tavily-hint')).to_contain_text('清除本机会话 Key')
    page.set_viewport_size({'width':320,'height':900})
    page.evaluate("document.documentElement.setAttribute('data-android','true')")
    assert page.locator('body').evaluate('(e)=>e.scrollWidth<=window.innerWidth')
    page.screenshot(path=str(root/'dist/tavily-settings-v0.2.88.png'),full_page=True)
    assert not errors, errors
    print(json.dumps({'tavily_popup':'passed','connects':page.evaluate('mock.connects'),'key_cleared':True,'console_errors':errors}))
    browser.close()
