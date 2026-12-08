import os, sys, time
from playwright.sync_api import sync_playwright

exe = os.path.expandvars(r'%LOCALAPPDATA%\ms-playwright\chromium-1223\chrome-win64\chrome.exe')
url = 'http://127.0.0.1:8788/'
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'dist')

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=exe, headless=True)
    logs = []
    for name, size in [('site-desktop', {'width': 1280, 'height': 940}), ('site-mobile', {'width': 390, 'height': 880})]:
        ctx = browser.new_context(viewport=size, device_scale_factor=2)
        page = ctx.new_page()
        page.on('console', lambda m: logs.append(f'{m.type}:{m.text}'))
        page.on('pageerror', lambda e: logs.append(f'pageerror:{e}'))
        page.goto(url, wait_until='networkidle')
        page.wait_for_timeout(600)
        info = page.evaluate("""() => {
          const latest = document.querySelector('#latest .version')?.textContent;
          const rows = [...document.querySelectorAll('#latest .dl')].map(d => ({
            kind: d.dataset.kind,
            name: d.querySelector('.dl-name')?.textContent.trim(),
            meta: d.querySelector('.dl-meta')?.textContent.trim(),
            href: d.querySelector('a')?.getAttribute('href'),
          }));
          const entries = document.querySelectorAll('#releases details.entry').length;
          const first = document.querySelector('#releases .entry summary')?.textContent.trim();
          const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          return { latest, rows, entries, first, overflow };
        }""")
        print(name, info)
        page.screenshot(path=os.path.join(out, name + '.png'), full_page=True)
        ctx.close()
    browser.close()
    print('console', logs[:10])
