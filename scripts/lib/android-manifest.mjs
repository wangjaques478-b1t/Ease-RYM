/**
 * 安卓包的 manifest 变换：同一份源码，只改这里列出的字段。
 * 保持纯函数，方便测试直接拿桌面 manifest 断言结果。
 */
const ANDROID_PERMISSIONS = ['storage', 'cookies', 'alarms', 'webRequest', 'declarativeNetRequest', 'scripting'];
const ANDROID_HOSTS = ['https://music.163.com/*', 'https://interface.music.163.com/*'];
// 手机侧没有本地服务、没有原生消息宿主，也没有 offscreen 文档；这些文件不打进安卓包。
const DESKTOP_ONLY_FILES = new Set(['offscreen.html', 'offscreen.js', 'offscreen-frame.js']);
const DESKTOP_ONLY_HOSTS = new Set(['http://127.0.0.1/*', 'http://localhost/*']);
const DESKTOP_ONLY_PERMISSIONS = new Set(['nativeMessaging', 'offscreen']);
const PLATFORM_SCRIPT = 'lib/platform.js';

export function androidManifest(base, packageVersion) {
  const permissions = Array.from(new Set([
    ...(base.permissions || []).filter((name) => !DESKTOP_ONLY_PERMISSIONS.has(name)),
    ...ANDROID_PERMISSIONS,
  ]));
  const hosts = new Set((base.host_permissions || []).filter((origin) => !DESKTOP_ONLY_HOSTS.has(origin)));
  ANDROID_HOSTS.forEach((origin) => hosts.add(origin));

  const scripts = base.content_scripts?.[0]?.js || [];
  const js = scripts[0] === PLATFORM_SCRIPT
    ? scripts.slice()
    : [PLATFORM_SCRIPT, ...scripts.filter((file) => file !== PLATFORM_SCRIPT)];

  return {
    ...base,
    name: 'Ease RYM · Android',
    version: packageVersion || base.version,
    version_name: `${packageVersion || base.version} Android Preview`,
    description: '在安卓浏览器逛 RYM，搜索网易云专辑、打开 App、查看收藏；支持把 RYM list 导入网易云歌单。',
    permissions,
    host_permissions: Array.from(hosts),
    content_scripts: [{ ...base.content_scripts[0], js }, ...(base.content_scripts || []).slice(1)
      .filter(group => !(group.js || []).some(file => DESKTOP_ONLY_FILES.has(file)))],
    options_ui: { page: 'popup.html', open_in_tab: true },
    minimum_chrome_version: '109',
  };
}

export function androidEntries(entries) {
  // 手机侧不需要 offscreen 文档与 Windows 原生宿主相关文件；其余一律原样带上。
  return entries.filter((entry) => !DESKTOP_ONLY_FILES.has(entry.name) && !/^native-host\//.test(entry.name));
}

export const ANDROID_DESCRIPTION = 'Ease RYM · Android';
export { DESKTOP_ONLY_FILES };
