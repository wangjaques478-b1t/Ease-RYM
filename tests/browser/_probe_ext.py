import json, tempfile, zipfile, time, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

z = sorted(Path('dist').glob('ease-rym-android-v*.zip'))[-1]
b = Path(tempfile.mkdtemp(prefix='sm-'))
zipfile.ZipFile(z).extractall(b)
exe = os.path.expandvars(r'%LOCALAPPDATA%\ms-playwright\chromium-1223\chrome-win64\chrome.exe')
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=exe, headless=False,
                                args=['--enable-unsafe-extension-debugging',
                                      '--no-first-run', '--no-default-browser-check'])
    cdp = browser.new_browser_cdp_session()
    try:
        res = cdp.send('Extensions.loadUnpacked', {'path': str(b)})
        print('loadUnpacked', res)
    except Exception as e:
        print('loadUnpacked failed:', e)
    time.sleep(1.5)
    ctx = browser.new_context(viewport={'width': 390, 'height': 844})
    pg = ctx.new_page()
    pg.goto('chrome://extensions/')
    time.sleep(1.5)
    js = """() => {
      const m = document.querySelector('extensions-manager');
      const l = m && m.shadowRoot && m.shadowRoot.querySelector('extensions-item-list');
      const items = l && l.shadowRoot ? Array.from(l.shadowRoot.querySelectorAll('extensions-item')) : [];
      return items.map(i => (i.shadowRoot.querySelector('#name') || {}).textContent);
    }"""
    try:
        print('items', pg.evaluate(js))
    except Exception as e:
        print('items error', e)
    try:
        sw = cdp.send('Target.getTargets', {})['targetInfos']
        print('sw targets', [t['url'] for t in sw if 'service_worker' in t['url']])
    except Exception as e:
        print('targets error', e)
    browser.close()
