from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
with sync_playwright() as p:
 exe=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
 browser=p.chromium.launch(headless=True,executable_path=str(exe));page=browser.new_page(viewport={'width':390,'height':900});errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('about:blank');page.add_script_tag(path=str(root/'extension/lib/manual-first-track.js'))
 page.evaluate('''() => {
 window.data={};window.owner='me';window.writes=0;window.copied='';
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>copied=text}});
 const entries=[{artist:'A',title:'Album',score:4.5,url:'https://rateyourmusic.com/release/album/a/album/'},
 {artist:'A',title:'Cached',score:3,url:'https://rateyourmusic.com/release/album/a/cached/'}];
 data['ne_rym_first_track_v1:'+entries[1].url]={expires:Date.now()+100000,result:{title:'Old Intro',artist:'A'}};
 const storage={get:async keys=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,data[k]])),set:async value=>{writes++;Object.assign(data,value);}};
 window.panel=NEManualFirstTrack.create({storage,getEntries:async()=>entries,check:async()=>{if(owner!=='me')throw Error('账号已变化');}});
 document.body.append(panel.element);panel.element.open=true;
 }''')
 page.get_by_role('button',name='复制待查专辑与提示词',exact=True).click()
 page.wait_for_function("copied.includes('A\\tAlbum')")
 assert not page.evaluate("copied.includes('A\\tCached')")
 page.get_by_role('textbox',name='模型首曲回答',exact=True).fill('| 艺人 | 专辑 | 第一首歌 |\n|---|---|---|\n| A | Album | **Wrong**（或 **Intro**，视版本而定） |\n| B | Other | **Unmatched** |')
 page.get_by_role('button',name='解析并预览模型回答',exact=True).click()
 expect(page.locator('body')).to_contain_text('解析 2 行；匹配 1 行')
 assert page.evaluate('writes')==0
 page.get_by_role('textbox',name='Album首曲',exact=True).fill('Intro')
 page.get_by_role('checkbox').nth(1).check()
 page.get_by_role('button',name='确认保存已核对的首曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('尚未确认');assert page.evaluate('writes')==0
 page.get_by_role('checkbox').nth(0).check()
 page.evaluate("owner='other'")
 page.get_by_role('button',name='确认保存已核对的首曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('账号已变化');assert page.evaluate('writes')==0
 page.evaluate("owner='me'")
 page.get_by_role('button',name='确认保存已核对的首曲',exact=True).click()
 expect(page.locator('body')).to_contain_text('已保存 1 张首曲');assert page.evaluate('writes')==1
 assert page.evaluate("Object.values(data).filter(x=>x.result?.title==='Intro').length")==2
 assert page.evaluate("data['ne_rym_first_track_v1:https://rateyourmusic.com/release/album/a/album/'].result.title")=='Intro'
 assert page.locator('body').evaluate('(e)=>e.scrollWidth<=innerWidth')
 assert not errors,errors
 print(json.dumps({'manual_import':'passed','writes_after_review':1,'account_guard':True,'network_queries':0,'errors':errors}))
 browser.close()
