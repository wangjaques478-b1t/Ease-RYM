"""
安卓包冒烟测试（本地、无外网）：把 dist 里的安卓 ZIP 解出来，用 Chromium 以
「解压加载」方式装进浏览器，再用本地伪造的 RYM release 页面检查内容脚本是否
注入、手机布局是否生效。

只验证「浏览器能接受这份 manifest 并跑起来」，不访问 RYM、不登录网易云。
  python tests/browser/android-bundle-smoke.py [zip 路径]
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import sys
import tempfile
import time
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"

FAKE_RELEASE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Aesthetically Speaking</title></head>
<body>
<h1 class="album_title">Aesthetically Speaking</h1>
<div class="album_artist"><a href="/artist/makeup-and-vanity-set/">Makeup and Vanity Set</a></div>
<div id="tracks">
  <table>
    <tr><td class="tracklist_num">1.</td>
      <td class="tracklist_title"><span itemprop="name"><a href="/song/a/">Everything Automatic at the Push of a Button</a></span>
        <span class="tracklist_artist"><a href="/artist/x/">Someone</a></span></td></tr>
    <tr><td class="tracklist_num">2.</td>
      <td class="tracklist_title"><span itemprop="name"><a href="/song/b/">Holiday in Rome on a Yacht with Some Girls</a></span>
        <span class="tracklist_artist"><a href="/artist/x/">Someone</a></span></td></tr>
  </table>
</div>
</body></html>"""


def newest_android_zip() -> Path:
    zips = sorted(glob.glob(str(DIST / "ease-rym-android-v*.zip")))
    if not zips:
        sys.exit("dist 里没有安卓 ZIP，先跑 node scripts/package-android.mjs")
    return Path(zips[-1])


def unpack(zip_path: Path) -> Path:
    out = Path(tempfile.mkdtemp(prefix="ease-rym-android-"))
    with zipfile.ZipFile(zip_path) as archive:
        archive.extractall(out)
    return out


def chromium_path() -> str | None:
    candidates = [
        os.environ.get("EASE_RYM_CHROMIUM"),
        os.path.expandvars(r"%LOCALAPPDATA%\ms-playwright\chromium-1223\chrome-win64\chrome.exe"),
        os.path.expandvars(r"%LOCALAPPDATA%\ms-playwright\chromium-1255\chrome-win64\chrome.exe"),
    ]
    for path in candidates:
        if path and Path(path).exists():
            return path
    return None


def main() -> int:
    zip_path = Path(sys.argv[1]) if len(sys.argv) > 1 else newest_android_zip()
    bundle = unpack(zip_path)
    manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
    print(f"bundle    {zip_path.name}")
    print(f"manifest  {manifest['name']} {manifest['version']} ({manifest['version_name']})")

    failures: list[str] = []
    console: list[str] = []

    with sync_playwright() as p:
        executable = chromium_path()
        launch = {"headless": True, "args": [
            f"--disable-extensions-except={bundle}",
            f"--load-extension={bundle}",
            "--no-first-run",
            "--no-default-browser-check",
        ]}
        if executable:
            launch["executable_path"] = executable
        context = p.chromium.launch_persistent_context(
            str(Path(tempfile.mkdtemp(prefix="ease-rym-profile-"))),
            viewport={"width": 390, "height": 844},
            **launch,
        )
        try:
            # 等 MV3 的 service worker 起来，说明浏览器确实接受了这份 manifest。
            extension_id, worker = None, None
            for _ in range(80):
                workers = context.service_workers
                if workers:
                    worker = workers[0]
                    extension_id = (worker.url.split("/")[2])
                    break
                time.sleep(0.1)
            if not extension_id:
                failures.append("service worker 没起来：浏览器可能拒绝了 manifest")
            else:
                print(f"extension {extension_id}")
                worker.evaluate('''() => {
                  callApi=async path=>{
                    const album={id:123,name:'Aesthetically Speaking',artist:'Makeup and Vanity Set',songs:[]};
                    if(path.startsWith('/login/status'))return {ok:true,loggedIn:false};
                    if(path.startsWith('/search/album'))return {ok:true,albums:[album],items:[album],total:1};
                    return {ok:true,items:[],albums:[],songs:[],total:0};
                  };
                }''')
                worker.on("console", lambda msg: console.append(f"sw:{msg.type}:{msg.text}"))

            page = context.pages[0] if context.pages else context.new_page()
            page.on("console", lambda msg: console.append(f"page:{msg.type}:{msg.text}"))
            page.on("pageerror", lambda err: console.append(f"pageerror:{err}"))

            page.route("**/rateyourmusic.com/**", lambda route: route.fulfill(
                status=200, content_type="text/html; charset=utf-8", body=FAKE_RELEASE))
            page.goto("https://rateyourmusic.com/release/album/aesthetically-speakin/test/", wait_until="domcontentloaded")
            page.wait_for_timeout(1500)

            entry = page.locator('#rym-netease-album-slot')
            entry.wait_for(state='visible')
            entry.click()
            page.locator('.panel.mobile').wait_for(state='visible')
            host = page.evaluate("() => Boolean(document.querySelector('#rym-netease-host')?.shadowRoot)")
            print(f"content script injected: {host}")
            if not host:
                failures.append("内容脚本没有注入（#rym-netease-host 不存在）")

            if host:
                print('album entry opened through the normal page button')
                page.wait_for_timeout(900)
                state = page.evaluate("""() => {
                  const root = document.querySelector('#rym-netease-host').shadowRoot;
                  const panel = root.querySelector('.panel');
                  const backdrop = root.querySelector('.backdrop');
                  if (!panel) return { panel: false };
                  const foot = root.querySelector('.foot');
                  return {
                    panel: true,
                    classes: panel.className,
                    rect: panel.getBoundingClientRect().toJSON(),
                    backdropVisible: Boolean(backdrop) && !backdrop.hidden,
                    accountButton: Boolean(foot) && /账号 \\/ 设置/.test(foot.textContent),
                    appChip: /在 App 打开|打开网页/.test(panel.textContent),
                  };
                }""")
                print("panel state: " + json.dumps(state, ensure_ascii=False))
                if not state.get("panel"):
                    failures.append("面板没有渲染")
                else:
                    if "mobile" not in state.get("classes", ""):
                        failures.append("面板没有走手机布局（缺 mobile class）")
                    if not state.get("backdropVisible"):
                        failures.append("手机布局下没有显示遮罩")
                    rect = state.get("rect") or {}
                    if rect.get("width", 0) > 480.5:
                        failures.append(f"面板宽度 {rect.get('width')} 超过 480")
                    if not state.get("accountButton"):
                        failures.append("手机布局页脚没有「账号 / 设置」")
                    if not state.get("appChip"):
                        failures.append("安卓文案「在 App 打开」没有出现")

                # 桌面链接模式不该出现在安卓包里：设置页应显示 android-link-setting。
                popup = context.new_page()
                popup.goto(f"chrome-extension://{extension_id}/popup.html")
                popup.wait_for_timeout(600)
                popup_state = popup.evaluate("""() => ({
                  dataAndroid: document.documentElement.getAttribute('data-android'),
                  mobileNote: !document.getElementById('mobile-note')?.hidden,
                  connectionHidden: !document.getElementById('connection-setting'),
                  androidLinks: !document.getElementById('android-link-setting')?.hidden,
                  perms: [...document.querySelectorAll('input[name="androidLinkMode"]')].map(i => i.value),
                })""")
                print("popup state: " + json.dumps(popup_state, ensure_ascii=False))
                if popup_state.get("dataAndroid") != "true":
                    failures.append("设置页没有标记 data-android")
                if not popup_state.get("androidLinks"):
                    failures.append("设置页没有显示安卓链接模式")
                if popup_state.get("perms") != ["scheme", "intent"]:
                    failures.append(f"安卓链接模式选项不对：{popup_state.get('perms')}")
        finally:
            context.close()
            shutil.rmtree(bundle, ignore_errors=True)

    errors = [line for line in console if ":error:" in line or line.startswith("pageerror:")]
    for line in errors[:20]:
        print("console  " + line)
    if errors:
        failures.append(f"控制台有 {len(errors)} 条错误")

    if failures:
        for item in failures:
            print("FAIL " + item)
        return 1
    print("PASS 安卓包能在 Chromium 里加载、注入并渲染手机布局")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
