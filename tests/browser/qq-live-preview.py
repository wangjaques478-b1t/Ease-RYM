"""Fresh Chromium + temporary extension copy. Only QQ public read requests; no user profile."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import re
import shutil
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with TemporaryDirectory(prefix='ease-qq-test-') as temp, sync_playwright() as p:
    ext = Path(temp) / 'extension'
    shutil.copytree(root / 'extension', ext)
    manifest = json.loads((ext / 'manifest.json').read_text(encoding='utf-8'))
    # Test fixture pregrants QQ host access; production requests it on user selection.
    manifest['host_permissions'].append('https://u.y.qq.com/*')
    manifest['host_permissions']+=['https://y.qq.com/*','http://y.qq.com/*','http://u.y.qq.com/*','https://qq.com/*','http://qq.com/*','https://c.y.qq.com/*']
    (ext / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
    executable = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium-1223/chrome-win64/chrome.exe'
    context = p.chromium.launch_persistent_context(str(Path(temp) / 'profile'), headless=True,
        executable_path=str(executable), args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}'],
        viewport={'width': 1100, 'height': 850})
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    worker.evaluate("chrome.storage.local.set({musicProvider:'qq'})")
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    url = 'https://rateyourmusic.com/release/album/radiohead/ok-computer/'
    page.route('https://rateyourmusic.com/**', lambda route: route.fulfill(content_type='text/html', body='''
        <html><head><title>Radiohead - Rate Your Music</title></head><body><h1>Radiohead</h1></body></html>'''
        if '/artist/' in route.request.url else '''
        <html><head><title>OK Computer by Radiohead (Album): Rate Your Music</title></head><body>
        <h1 class="album_title">OK Computer</h1><div class="album_artist"><a href="/artist/radiohead/">Radiohead</a></div>
        <div class="media_links_btn_list" style="display:flex;gap:8px"></div></body></html>'''))
    page.goto(url, wait_until='networkidle')
    entry = page.locator('#rym-netease-album-slot')
    expect(entry).to_have_attribute('data-qq-provider', 'true')
    entry.click()
    expect(page.get_by_role('dialog', name='QQ 音乐搜索')).to_be_visible()
    album = page.locator('#ease-qq-host article').filter(has=page.get_by_text('OK Computer', exact=True)).first
    expect(album).to_be_visible(timeout=25000)
    album.get_by_role('button', name='曲目',exact=True).click()
    expect(album.locator('.track')).to_have_count(12, timeout=25000)
    assert album.locator('.tname').first.inner_text()=='Airbag'
    assert album.locator('.tname').last.inner_text()=='The Tourist'
    assert '/songDetail/' in album.locator('a.track').first.get_attribute('href')
    page.screenshot(path=str(root / 'dist/qq-desktop-preview.png'))
    page.get_by_role('tab', name='单曲', exact=True).click()
    expect(page.locator('#ease-qq-host article').first).to_be_visible(timeout=25000)
    page.goto('https://rateyourmusic.com/artist/radiohead/',wait_until='networkidle')
    entry=page.locator('#rym-netease-artist-slot')
    entry.click()
    expect(page.locator('#ease-qq-host article').first).to_be_visible(timeout=25000)
    page.set_viewport_size({'width':390,'height':844})
    dialog = page.get_by_role('dialog')
    box = dialog.bounding_box()
    assert box['x'] >= 0 and box['x'] + box['width'] <= 390
    page.screenshot(path=str(root / 'dist/qq-mobile-preview.png'))
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    # Switching back restores the original entry and does not route QQ calls to NetEase.
    worker.evaluate("chrome.storage.local.set({musicProvider:'netease'})")
    expect(entry).not_to_have_attribute('data-qq-provider', 'true')
    popup = context.new_page()
    popup_errors = []
    popup.on('pageerror', lambda error: popup_errors.append(str(error)))
    popup.goto('chrome-extension://' + worker.url.split('/')[2] + '/popup.html', wait_until='domcontentloaded')
    select = popup.locator('#music-provider')
    expect(select).to_have_value('netease')
    select.select_option('qq')
    expect(select).to_be_enabled()
    expect(entry).to_have_attribute('data-qq-provider', 'true')
    assert not popup_errors, popup_errors
    assert not errors, errors
    print(json.dumps({'live_qq_extension':True,'album':'OK Computer','tracks':12,'first':'Airbag',
        'last':'The Tourist','search_types':['album','song','artist'],'mobile_width':390,'page_errors':errors},ensure_ascii=False))
    context.close()
