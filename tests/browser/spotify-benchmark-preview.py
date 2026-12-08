"""Isolated fixture check; this is NOT the user's real Spotify benchmark."""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
with sync_playwright() as p:
    exe=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
    browser=p.chromium.launch(headless=True,executable_path=str(exe))
    page=browser.new_page(); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script('''window.fixture={calls:[],fail:false};window.chrome={permissions:{contains:async()=>true},runtime:{id:'fixture'},storage:{session:{get:async key=>key==='ne_spotify_session_v1'?{[key]:{accessToken:'fixture-token',refreshToken:'fixture-refresh',expires:Date.now()+3600000}}:{},set:async()=>{}},local:{get:async()=>({})}}};window.fetch=async url=>{fixture.calls.push(Date.now());if(fixture.fail)return new Response(JSON.stringify({error:{reason:'QUOTA_EXCEEDED'}}),{status:429,headers:{'Retry-After':'7'}});if(url.includes('/search?'))return new Response(JSON.stringify({albums:{items:[{id:'a'.repeat(22),name:'Fixture album'}]}}),{status:200});return new Response(JSON.stringify({items:[{disc_number:1,track_number:1,name:'Fixture song',artists:[{name:'Fixture artist'}]}]}),{status:200});};''')
    page.goto((root/'extension/spotify-test.html').as_uri(),wait_until='networkidle')
    expect(page.locator('#state')).to_contain_text('已连接')
    page.locator('#albums').fill('\n'.join('Fixture artist\tFixture '+str(i) for i in range(20)))
    page.locator('#spacing').select_option('0')
    page.locator('#run').click();expect(page.locator('#summary')).to_contain_text('20/20')
    expect(page.locator('#summary')).to_contain_text('40 次');assert page.locator('#rows tr').count()==20
    with page.expect_download() as dl:page.locator('#download').click()
    report=json.loads(Path(dl.value.path()).read_text(encoding='utf-8'))
    assert report['found']==20 and report['cache'] is False and report['concurrency']==3
    encoded=json.dumps(report);assert 'fixture-token' not in encoded and 'fixture-refresh' not in encoded and 'Authorization' not in encoded
    page.locator('#spacing').select_option('350')
    page.locator('#albums').fill('Fixture artist\tAlbum A\nFixture artist\tAlbum B')
    page.evaluate('fixture.calls=[]');page.locator('#run').click()
    expect(page.locator('#summary')).to_contain_text('2/2')
    starts=page.evaluate('fixture.calls');assert len(starts)==4
    assert all(b-a>=320 for a,b in zip(starts,starts[1:])),starts
    page.evaluate('fixture.fail=true;fixture.calls=[]')
    page.locator('#albums').fill('\n'.join('a\tb'+str(i) for i in range(20)))
    page.locator('#run').click();expect(page.locator('#summary')).to_contain_text('0/20')
    assert len(page.evaluate('fixture.calls'))==1
    with page.expect_download() as dl:page.locator('#download').click()
    failure=json.loads(Path(dl.value.path()).read_text(encoding='utf-8'))
    assert failure['requests'][0]['retryAfter']=='7' and failure['requests'][0]['reason']=='QUOTA_EXCEEDED'
    assert failure['attempted']==3 and failure['stopped'] is True
    assert not errors,errors
    print(json.dumps({'fixture_only':True,'albums':20,'requests':40,'report_redacted':True,'errors':errors}))
    browser.close()
