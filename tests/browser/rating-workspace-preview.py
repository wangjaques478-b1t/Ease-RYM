"""Independent workspace: no RYM page/tab; background print reads are mocked with synthetic HTML."""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
from print_fixture import print_html
sample=print_html()
with sync_playwright() as p:
 exe=Path(os.environ.get('LOCALAPPDATA',''))/'ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-win64/chrome-headless-shell.exe'
 browser=p.chromium.launch(headless=True,executable_path=str(exe) if exe.exists() else None);page=browser.new_page(viewport={'width':800,'height':1000});errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.add_init_script('''(() => {window.allowed=false;window.requests=[];window.permissionsAsked=0;window.copied='';window.data={};
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>copied=t}});const listeners=[];
 window.chrome={permissions:{contains:async()=>allowed,request:async args=>{permissionsAsked++;allowed=true;return true;}},
 storage:{local:{get:async keys=>keys===null?data:Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,data[k]])),set:async v=>{Object.assign(data,v);for(const f of listeners)f(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,{newValue:x}])),'local');}},onChanged:{addListener:f=>listeners.push(f),removeListener(){}}},
 runtime:{sendMessage:(msg,done)=>{requests.push(msg);if(msg.type==='rymPrintFetch'){if(!allowed)done({ok:false,message:'请先启用后台读取 RYM'});else done({ok:true,html:window.sampleHTML});}else done({ok:false,message:'No music writes allowed'});}}};
 })();'''+ '\nwindow.sampleHTML='+json.dumps(sample)+';')
 page.goto((root/'extension/ratings.html').as_uri(),wait_until='networkidle')
 assert len(page.context.pages)==1 and page.url.startswith('file:')
 assert page.evaluate('permissionsAsked')==0 and page.evaluate('requests.length')==0
 page.get_by_role('textbox',name='RYM 用户名',exact=True).fill('FixtureUser')
 page.get_by_role('button',name='使用这个用户的清单',exact=True).click()
 page.get_by_role('combobox',name='打印清单评分范围').select_option('r3.5')
 page.get_by_role('button',name='读取所选打印清单',exact=True).click()
 expect(page.locator('#workspace')).to_contain_text('启用后台读取 RYM')
 assert page.evaluate('requests.length')==0
 assert page.evaluate("Object.values(data).filter(x=>x?.error?.includes('启用后台读取'))[0].nextAllowedAt")==0
 assert page.get_by_role('button',name='自动联网补查首曲（备用）',exact=True).count()==0
 # Local HTML import works with no optional host grant and requires no RYM tab.
 page.get_by_label('导入已保存的 RYM 打印页 HTML').set_input_files({'name':'fixture.html','mimeType':'text/html','buffer':sample.encode()})
 expect(page.locator('#workspace')).to_contain_text('125 张已评分专辑')
 # Only Deezer is offered; preserve old data and independently seed a reviewed fixture in this isolated browser.
 assert page.get_by_role('button',name='复制整份打印清单与提示词',exact=True).count()==0
 assert page.get_by_role('button',name='用 Deezer 查询代表曲',exact=True).count()==1
 assert page.get_by_role('combobox',name='专辑歌曲选择方式').count()==0
 page.evaluate("data['ne_deezer_representative_v1:'+JSON.stringify(['fixture album 0','fixture artist 0'])]={expires:Date.now()+100000,result:{title:'Fixture representative',artist:'Fixture Artist 0',provider:'Deezer',selection:'representative',url:'https://www.deezer.com/album/99'}}")
 page.get_by_role('button',name='用已核对代表曲生成星级文本',exact=True).click()
 expect(page.locator('#workspace')).to_contain_text('124 张代表曲失败')
 assert page.locator('[aria-label="选择待处理专辑"]').is_hidden()
 page.get_by_role('button',name='确认排除全部失败项并生成清单',exact=True).click()
 expect(page.get_by_role('textbox',name='RYM · 3.5 星迁移文本')).to_have_value('Fixture representative - Fixture Artist 0')
 assert all(x['type']=='rymPrintFetch' for x in page.evaluate('requests'))
 # A fresh source avoids old cooldown; explicit enable then one background fetch.
 page.get_by_role('button',name='启用后台读取 RYM',exact=True).click()
 expect(page.locator('#source-status')).to_contain_text('已启用')
 page.get_by_role('textbox',name='RYM 用户名',exact=True).fill('Other')
 page.get_by_role('button',name='使用这个用户的清单',exact=True).click()
 expect(page.locator('#workspace')).not_to_contain_text('125 张已评分专辑')
 page.get_by_role('combobox',name='打印清单评分范围').select_option('r3.5')
 page.evaluate('sampleHTML=sampleHTML.replaceAll("FixtureUser","Other")')
 page.get_by_role('button',name='读取所选打印清单',exact=True).click()
 expect(page.locator('#workspace')).to_contain_text('125 张已评分专辑')
 assert page.evaluate('permissionsAsked')==1
 assert len(page.context.pages)==1
 assert not errors,errors
 print(json.dumps({'workspace':'passed','RYM_tabs':0,'fixture_rows':125,'permission_requests_before_click':0,'offline_import_without_host_grant':True,'deezer_only':True,'unmatched_collapsed':True,'source_isolation':True,'music_writes':0,'errors':errors}))
 popup=browser.new_page()
 popup.add_init_script('''(() => {window.opened=[];window.asked=0;window.chrome={permissions:{contains:async()=>false,request:async()=>{asked++;return false;}},storage:{local:{get:async()=>({mode:'pure'}),set:async()=>{}},onChanged:{addListener(){}}},tabs:{create:async v=>opened.push(v.url)},runtime:{getURL:f=>'chrome-extension://test/'+f,getManifest:()=>({version:'0.2.91'}),sendMessage:(m,cb)=>cb?.(m.type==='getSettings'?{mode:'pure',playMode:'web'}:{ok:true,loggedIn:false})}};})();''')
 popup.goto((root/'extension/popup.html').as_uri(),wait_until='networkidle')
 popup.get_by_role('button',name='打开评分批处理',exact=True).click()
 assert popup.evaluate('opened')==['chrome-extension://test/ratings.html'] and popup.evaluate('asked')==0
 print('PASS: popup opens own workspace only, no RYM page and no automatic permission request')
 browser.close()
