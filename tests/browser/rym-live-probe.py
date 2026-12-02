"""Read-only probe of the real RYM site: does a browser navigation get the tracklist,
and does a same-origin fetch() (what the extension does) get it too?

No user cookies, no login, no writes. Optional local HTTP proxy via DSH_RYM_PROXY.
"""
import json
import os
import sys
from playwright.sync_api import sync_playwright

RELEASE = 'https://rateyourmusic.com/release/album/makeup-and-vanity-set/aesthetically-speaking/'
LIST = 'https://rateyourmusic.com/list/Ingratius/the-music-that-led-to-vaporwave-2008-2011-%F0%9F%8C%85%F0%9F%8C%86%F0%9F%92%BB/'
PROXY = os.environ.get('DSH_RYM_PROXY', 'http://127.0.0.1:7897')
URL = sys.argv[1] if len(sys.argv) > 1 else RELEASE

TRACK_PROBE = r"""
() => {
  const rows = Array.from(document.querySelectorAll('#tracks .track, #tracks .tracklist_line, #track_listing .tracklist_line'));
  const tracks = rows.map(r => ({
    n: (r.querySelector('.tracklist_num')?.textContent || '').trim(),
    t: (r.querySelector('.tracklist_title [itemprop="name"] .rendered_text, .tracklist_title [itemprop="name"], [itemprop="name"] .rendered_text, .tracklist_title .rendered_text')?.textContent || '').trim().replace(/\s+/g, ' '),
    artists: Array.from(r.querySelectorAll('.tracklist_artist, .tracklist_title .artist')).map(a => (a.textContent || '').trim()).filter(Boolean),
  }));
  return { title: document.title, rows: tracks.length, tracks: tracks.slice(0, 10) };
}
"""

FETCH_PROBE = r"""
async () => {
  const report = {};
  for (const mode of ['state_only']) {
    const r = await fetch(location.href, { credentials: 'include', redirect: 'error' });
    const text = await r.text();
    report.status = r.status;
    report.type = r.headers.get('content-type');
    report.mitigated = r.headers.get('cf-mitigated');
    report.bytes = text.length;
    report.hasTracks = /id=["']tracks["']/.test(text);
    report.challenge = /just a moment|attention required|cf-challenge/i.test(text.slice(0, 4000));
    report.firstTrackTitle = (text.match(/Everything Automatic at the Push of a Button/) || [null])[0];
  }
  return report;
}
"""

with sync_playwright() as p:
    local = os.path.expandvars(r'%LOCALAPPDATA%\ms-playwright\chromium-1223\chrome-win64\chrome.exe')
    options = {'headless': False, 'proxy': {'server': PROXY},
        'args': ['--disable-blink-features=AutomationControlled']}
    if os.path.isfile(local):
        options['executable_path'] = local
    browser = p.chromium.launch(**options)
    context = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN',
        user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')
    page = context.new_page()
    responses = []
    page.on('response', lambda r: responses.append((r.status, r.url))) if URL == RELEASE else None
    page.goto(URL, wait_until='domcontentloaded', timeout=60000)
    for _ in range(20):
        probe = page.evaluate(TRACK_PROBE)
        if '/just a moment/i' not in probe['title'] and probe['rows']:
            break
        page.wait_for_timeout(3000)
    probe = page.evaluate(TRACK_PROBE)
    fetch_report = page.evaluate(FETCH_PROBE)
    out = {'url': URL, 'proxy': PROXY, 'navigation': probe, 'same_origin_fetch': fetch_report}
    if responses:
        out['first_responses'] = responses[:5]
    print(json.dumps(out, ensure_ascii=False, indent=1))
    context.close()
    browser.close()
