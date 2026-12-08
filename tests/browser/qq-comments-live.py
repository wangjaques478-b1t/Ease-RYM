"""Read-only real QQ comments from an isolated extension; never uses the user's profile."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import json,os,shutil

root=Path(__file__).resolve().parents[2]
with TemporaryDirectory(prefix='ease-qq-comments-') as temp,sync_playwright() as p:
    ext=Path(temp)/'extension';shutil.copytree(root/'extension',ext)
    m=json.loads((ext/'manifest.json').read_text(encoding='utf-8'));m['host_permissions'].append('https://u.y.qq.com/*')
    (ext/'manifest.json').write_text(json.dumps(m),encoding='utf-8')
    executable=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium-1223/chrome-win64/chrome.exe'
    ctx=p.chromium.launch_persistent_context(str(Path(temp)/'profile'),headless=True,executable_path=str(executable),
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    result=sw.evaluate('''async()=>{
      const c=QQMusic.create(),mid='003DFRzD192KKD';
      const first=await c.comments('album',mid),hot=await c.comments('album',mid,{sort:'hot'});
      if(!first.items.length||!hot.items.length||!first.more)throw Error('Live sample did not return usable comments');
      const next=await c.comments('album',mid,{page:first.nextPage,cursor:first.nextCursor});
      const song=await c.comments('song','004Z8Ihr0JIu5s');
      if(!song.items.length)throw Error('Live song comments were empty');
      const old=new Set(first.items.map(c=>c.id));
      if(!next.items.some(c=>!old.has(c.id)))throw Error('Live cursor did not advance');
      return {live_anonymous_comments:true,album_mid:mid,total:first.total,latest:first.items.length,hot:hot.items.length,next_page:next.items.length,new_items:next.items.filter(c=>!old.has(c.id)).length,song_latest:song.items.length};
    }''')
    print(json.dumps(result));ctx.close()
