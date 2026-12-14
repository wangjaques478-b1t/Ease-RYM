"""Benchmark the selected site's reader/UI in a disposable MV3 extension with local HTTP fixtures.

Every cold album waits 1000 ms inside the isolated script before its mocked response.
No requests reach live sites and no platform account writes are available.
"""
import argparse
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
origin = 'https://www.albumoftheyear.org'
driver = r'''
(async()=>{
  const params=new URL(location.href).searchParams, concurrency=Number(params.get('c'));
  const hot=params.get('hot')==='1', count=32, delay=1000, rym=location.hostname==='rateyourmusic.com';
  const album=i=>location.origin+(rym?'/release/album/artist/fixture-'+(120000+i)+'/':'/album/'+(120000+i)+'-fixture.php');
  const keys=Array.from({length:count},(_,i)=>rym?'ne_rym_first_track_v1:'+album(i+1):'ne_aoty_first_track_v1:'+(120001+i));
  await chrome.storage.local.remove(keys);
  const seed=rym?{['ne_rym_metadata_cooldown_v1:'+location.origin]:Date.now()+900000}
    :{['ne_aoty_cooldown_v1:'+location.origin]:{until:Date.now()+900000,next:Date.now()+900000}};
  if(hot)for(let i=1;i<=count;i++)seed[keys[i-1]]={expires:Date.now()+60000,
    result:{ok:true,found:true,title:'Intro '+i,artist:'Artist',provider:rym?'RYM':'AOTY',url:album(i)}};
  await chrome.storage.local.set(seed);
  let active=0, peak=0, requests=0, renders=0;
  const nativeFetch=globalThis.fetch.bind(globalThis);
  globalThis.fetch=async(...args)=>{
    requests++;peak=Math.max(peak,++active);
    try{await new Promise(resolve=>setTimeout(resolve,delay));return await nativeFetch(...args)}
    finally{active--}
  };
  const lookup=rym?NERYMFirstTrack.create({base:location.href,storage:chrome.storage.local,
    fetchPage:async url=>{
      const response=await fetch(url);if(!response.ok)throw Error('HTTP '+response.status);
      return new DOMParser().parseFromString(await response.text(),'text/html');
    }}):EaseAOTYLibrary.lookup(()=>true);
  const el=(tag,props={},children=[])=>{
    const e=document.createElement(tag);
    for(const [key,value]of Object.entries(props)){
      if(value===undefined)continue;
      if(key==='text')e.textContent=value;
      else if(key.startsWith('on'))e.addEventListener(key.slice(2),value);
      else e.setAttribute(key,value);
    }
    e.append(...[].concat(children));return e;
  };
  const slot=document.querySelector('aside');
  const view=NEListImportUI.create({el,doc:document,url:location.href,active:()=>true,
    model:rym?NEListImport:EaseAOTYLibrary.model,albumKey:lookup.keyOf,cachedAlbums:lookup.cachedMany,lookupAlbum:lookup.resolve,
    login:()=>({loggedIn:false}),render(){renders++;slot.replaceChildren(view.render())}});
  view.setLookupConcurrency(concurrency);
  const start=performance.now();await view.generateMigration();
  const ms=performance.now()-start,m=view.state.migration;
  const expected=Array.from({length:count},(_,i)=>'Intro '+(i+1)+' - Artist').join('\n');
  if(!m.ready||m.text!==expected)throw Error(m.error||'Incorrect output/order');
  if(requests!==(hot?0:count)||peak>concurrency)throw Error('Incorrect request count/concurrency');
  lookup.dispose();
  document.body.dataset.benchmark=JSON.stringify({concurrency,hot,count,simulated_latency_ms:delay,
    milliseconds:ms,requests,peak,renders,failures:m.failures.length,lines:m.count});
})().catch(error=>document.body.dataset.benchmark=JSON.stringify({error:String(error),stack:error.stack}));
'''


def run(site='aoty'):
    origin='https://rateyourmusic.com' if site=='rym' else 'https://www.albumoftheyear.org'
    results = []
    with TemporaryDirectory(prefix='ease-aoty-speed-') as temp, sync_playwright() as pw:
        ext = Path(temp)/'extension'
        (ext/'lib').mkdir(parents=True)
        names = ['list-import.js','rym-first-track.js','aoty.js','aoty-library.js','list-import-ui.js']
        for name in names:
            (ext/'lib'/name).write_bytes((root/'extension/lib'/name).read_bytes())
        (ext/'driver.js').write_text(driver,encoding='utf-8')
        (ext/'manifest.json').write_text(json.dumps({
            'manifest_version':3,'name':'AOTY local speed benchmark','version':'1',
            'permissions':['storage'],
            'content_scripts':[{'matches':[origin+'/*'],'js':['lib/'+name for name in names]+['driver.js']}],
        }),encoding='utf-8')
        exe = Path(pw.chromium.executable_path)
        if not exe.exists():
            exe = next((Path(os.environ['LOCALAPPDATA'])/'ms-playwright').glob('chromium-*/chrome-win64/chrome.exe'))
        ctx = pw.chromium.launch_persistent_context(str(Path(temp)/'profile'),headless=True,executable_path=str(exe),
            args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
        try:
            def serve(route):
                url=urlparse(route.request.url)
                if url.netloc!=urlparse(origin).netloc:
                    return route.abort()
                if url.path.startswith(('/album/','/release/')):
                    i=(int(url.path.rstrip('/').split('/')[-1].split('-')[-1]) if site=='rym'
                        else int(url.path.split('/')[2].split('-')[0]))-120000
                    body=f'''<div id="tracks"><div class="track"><span class="tracklist_num">1</span>
                      <span class="tracklist_title">Intro {i}</span></div></div>''' if site=='rym' else f'''<div class="albumHeadline"><h1>Album {i}</h1><div class="artist">
                      <a href="/artist/123-artist/">Artist</a></div></div><table class="trackListTable">
                      <tr><td class="trackNumber">1</td><td class="trackTitle"><a href="/song/123-intro/">Intro {i}</a></td></tr></table>'''
                else:
                    body=('<h1>Speed fixture</h1><table id="user_list">'+''.join(
                        f'<tr><td><a class="list_album" href="/release/album/artist/fixture-{120000+i}/">Album {i}</a>'
                        '<a class="list_artist" href="/artist/artist/">Artist</a></td></tr>' for i in range(1,33))+'</table><aside></aside>') if site=='rym' else '<h1>Speed fixture</h1><main>'+''.join(
                        f'<div class="userListRow"><div class="artistName">Artist</div><div class="albumTitle">'
                        f'<a href="/album/{120000+i}-fixture.php">Album {i}</a></div></div>' for i in range(1,33))+'</main><aside></aside>'
                route.fulfill(content_type='text/html',body='<meta charset="utf-8">'+body)
            ctx.route('**/*',serve)
            page=ctx.new_page()
            for concurrency,hot in [(1,False),(4,False),(8,False),(16,False),(8,True)]:
                page.goto(origin+('/list/fixture/speed/' if site=='rym' else '/user/fixture/list/123/speed/')+f'?c={concurrency}&hot={int(hot)}')
                value=page.locator('body[data-benchmark]').get_attribute('data-benchmark',timeout=50000)
                result=json.loads(value)
                assert 'error' not in result,result
                assert result['peak']==(0 if hot else concurrency),result
                results.append(result)
                print(json.dumps(result),flush=True)
        finally:
            ctx.close()
    destination=root/f'dist/{site}-speed-fixtures.json'
    destination.parent.mkdir(exist_ok=True)
    destination.write_text(json.dumps({'mode':'isolated fixtures','site':site,'results':results},indent=2),encoding='utf-8')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site',choices=['aoty','rym'],default='aoty')
    run(parser.parse_args().site)
