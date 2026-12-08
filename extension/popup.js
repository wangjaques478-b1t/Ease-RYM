'use strict';
/** 扩展弹窗：官方网页登录 / 账号状态 / 设置 */

const view = document.getElementById('view');
const bridgeInput = document.getElementById('bridge');
const saveBtn = document.getElementById('save');
document.getElementById('rating-workspace')?.addEventListener('click',()=>chrome.tabs.create({url:chrome.runtime.getURL('ratings.html')}));
// 安卓安装包没有工具栏弹窗，popup.html 会作为标签页打开：换成手机可读的说明与入口。
const isAndroid = Boolean(globalThis.NEPlatform?.isAndroid);
if (isAndroid) {
  document.documentElement.setAttribute('data-android', 'true');
  const show = (id) => { const node = document.getElementById(id); if (node) node.hidden = false; };
  const hide = (id) => { const node = document.getElementById(id); if (node) node.hidden = true; };
  show('mobile-note');
  hide('connection-setting');
  hide('bridge-setting');
  show('android-link-setting');
  const testHint = document.getElementById('testClientHint');
  if (testHint) testHint.textContent = '测试在网易云 App 打开陈绮贞《太聪明》。如无响应，请允许浏览器唤起外部应用，或切换上方跳转方式；也可使用网页入口。';
  const testBtn = document.getElementById('testClient');
  if (testBtn) testBtn.textContent = '测试打开网易云 App';
}
const metadataEnable = document.getElementById('metadata-enable');
if (metadataEnable) {
  const origins = ['https://api.deezer.com/*'];
  const showMetadataPermission = allowed => {
    metadataEnable.disabled = allowed;
    metadataEnable.hidden = allowed;
    const state = document.getElementById('metadata-state');
    state.textContent = allowed ? '已启用' : '未启用';
    state.dataset.state = allowed ? 'ready' : '';
    document.getElementById('metadata-hint').textContent = allowed
      ? '已允许访问 Deezer。可在评分批处理或 list 查询代表曲，核对保存后生成迁移文本。'
      : '启用后只向 Deezer 发送专辑名和艺人，无需登录或 Key。';
  };
  chrome.permissions?.contains({ origins }).then(showMetadataPermission).catch(() => {
    metadataEnable.disabled = false;
    const state = document.getElementById('metadata-state');
    state.textContent = '权限读取失败';
    state.dataset.state = 'error';
    document.getElementById('metadata-hint').textContent = '可点击启用按钮重新申请访问权限。';
  });
  metadataEnable.addEventListener('click', async () => {
    try {
      // 在明确的扩展弹窗点击中申请可选站点权限，避免更新时强制新增权限。
      const allowed = await chrome.permissions.request({ origins });
      showMetadataPermission(allowed);
      document.getElementById('metadata-hint').textContent = allowed
        ? '已启用 Deezer 查询。返回评分批处理或 list 查询并核对代表曲。'
        : '未获得访问权限。可以稍后重新启用；登录、播放和已有迁移任务不受影响。';
    } catch (err) { document.getElementById('metadata-hint').textContent = err.message || '申请访问权限失败'; }
  });
}

let pollTimer = null;
let pollKey = null;
let pollBusy = false;
let loginRun = 0;
let confirmAttempts = 0;
let pollBackend = null;
let officialPollTimer = null;
let officialBusy = false;

// ------------------------------------------------------------------ 工具
function api(pathname, options = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'api', path: pathname, options }, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, offline: true, message: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false, message: '无响应' });
    });
  });
}

function loginMessage(type, extra = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(Object.assign({ type }, extra), (res) => {
      if (chrome.runtime.lastError) return resolve({ ok: false, message: '扩展后台无响应，请重新加载扩展。' });
      resolve(res || { ok: false, message: '登录服务无响应。' });
    });
  });
}

function h(tag, props, children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, v);
    }
  }
  (Array.isArray(children) ? children : children ? [children] : []).forEach((c) => {
    if (c === null || c === undefined) return;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return node;
}

function setView(nodes) {
  view.textContent = '';
  (Array.isArray(nodes) ? nodes : [nodes]).forEach((n) => view.appendChild(n));
}

function stopPoll() {
  if (pollTimer) clearInterval(pollTimer);
  if (officialPollTimer) clearInterval(officialPollTimer);
  officialPollTimer = null;
  officialBusy = false;
  pollTimer = null;
  pollKey = null;
  pollBusy = false;
  pollBackend = null;
  confirmAttempts = 0;
  loginRun += 1;
}

// ------------------------------------------------------------------ 视图
function showLoading() {
  setView(h('div', { class: 'status' }, [h('span', { class: 'spinner' }), ' 正在连接网易云…']));
}

function showOffline(res) {
  authorLinks.refresh(null);
  setView([
    h('div', { class: 'status err' }, [
      h('div', { text: '连不上网易云' }),
      h('div', { text: res && res.message ? res.message : '' }),
    ]),
    h('div', { style: 'height:10px' }),
    h('div', { class: 'status' }, [
      h('div', { text: '纯插件模式下，这通常是请求被浏览器拦住了。点「自检」能看到卡在哪一步。' }),
      h('div', { text: '实在不行就在设置里切到「本地服务」，并在 server 目录启动 start.bat。' }),
    ]),
    h('div', { class: 'actions' }, [
      h('button', { class: 'primary', text: '重新检测', onclick: refresh }),
      h('button', { text: '自检', onclick: runProbe }),
    ]),
  ]);
}

function showLoggedOut() {
  authorLinks.refresh(null);
  setView([
    h('div', { class: 'status' }, [
      h('div', { text: '还没有连接网易云账号。' }),
      h('div', { text: '在网易云官网完成登录即可连接；已经登录的话，可直接检测账号。' }),
    ]),
    h('div', { class: 'actions' }, [
      h('button', { class: 'primary wide', text: '通过网易云网页登录', onclick: startOfficialLogin }),
    ]),
    h('div', { class: 'actions' }, [
      h('button', { class: 'wide', text: '检测已登录的账号', onclick: adoptLogin }),
    ]),
  ]);
}

function showLoggedIn(profile, session = {}) {
  authorLinks.refresh(profile);
  const avatar = profile.avatar || '';
  setView([
    h('div', { class: 'row' }, [
      avatar
        ? h('img', { class: 'avatar', src: avatar, referrerpolicy: 'no-referrer', alt: '' })
        : h('div', { class: 'avatar' }),
      h('div', {}, [
        h('div', { class: 'nick', text: profile.nickname || '已登录' }),
        h('div', { class: 'sub', text: profile.userId ? 'UID ' + profile.userId : '网易云账号' }),
      ]),
    ]),
    h('div', { class: 'status', text: session.canCloseWebsite
      ? '账号已连接，可以关闭网易云官网标签页。'
      : session.sessionMessage || '账号已连接。' }),
    h('div', { class: 'actions' }, [
      h('button', { class: 'wide', text: '退出登录', onclick: logout }),
      h('button', { text: '刷新', onclick: refresh }),
    ]),
  ]);
}

function showQr(data) {
  const children = [];
  if (data.qrimg) {
    children.push(h('img', { src: data.qrimg, alt: '登录二维码', id: 'qr-img' }));
  } else {
    children.push(h('div', { class: 'status err' }, [
      h('div', { text: '本地没有生成二维码图片。' }),
      h('div', { text: data.warning || '在 server 目录执行 npm install 后重启服务即可。' }),
    ]));
  }
  children.push(h('div', { class: 'hint', id: 'qr-hint', html: '打开<b>网易云音乐 App</b><br>扫一扫上面的二维码' }));
  children.push(h('div', { class: 'actions' }, [
    h('button', { class: 'ghost', text: '刷新二维码', onclick: startLogin }),
    h('button', { class: 'ghost', text: '取消', onclick: refresh }),
  ]));
  setView(h('div', { class: 'qrbox' }, children));
}

function setQrHint(text, isErr) {
  const hint = document.getElementById('qr-hint');
  if (!hint) return;
  hint.innerHTML = '';
  hint.textContent = text;
  hint.style.color = isErr ? '#C20C0C' : '';
}

// ------------------------------------------------------------------ 流程
async function refresh() {
  if (document.getElementById('music-provider')?.value === 'qq') return;
  stopPoll();
  const run = loginRun;
  showLoading();
  const res = await api('/health');
  if (run !== loginRun) return;
  if (res.offline || !res.ok) {
    showOffline(res);
    return;
  }
  if (res.loggedIn && res.profile) showLoggedIn(res.profile, res);
  else if (res.loggedIn) showLoggedIn({});
  else {
    const pending = await loginMessage('getOfficialLoginStatus');
    if (run !== loginRun) return;
    if (pending.loggedIn && pending.profile) showLoggedIn(pending.profile, pending);
    else if (pending.pending) showOfficialWaiting(pending);
    else showLoggedOut();
  }
}

function showOfficialWaiting(res) {
  setView([
    h('div', { class: 'status' }, [
      h('div', { text: '等待网易云网页登录' }),
      h('div', { id: 'official-hint', text: res.message || '请在官网点「登录」，使用网易云 App 扫码或选择官网提供的其他登录方式。' }),
      h('div', { text: '完成后插件会自动连接，无需再手动接管；可以关闭这个弹窗。' }),
    ]),
    h('div', { class: 'actions' }, [
      h('button', { class: 'primary', text: '打开网易云官网', onclick: startOfficialLogin }),
      h('button', { text: '取消等待', onclick: async () => {
        await loginMessage('cancelOfficialLogin'); refresh();
      } }),
    ]),
  ]);
  if (!officialPollTimer) officialPollTimer = setInterval(checkOfficialLogin, 2000);
}

async function startOfficialLogin() {
  stopPoll();
  const run = loginRun;
  showLoading();
  const res = await loginMessage('startOfficialLogin');
  if (run !== loginRun) return;
  if (res.loggedIn && res.profile) { showLoggedIn(res.profile, res); return; }
  if (res.pending) { showOfficialWaiting(res); return; }
  setView([
    h('div', { class: 'status err', text: res.message || '无法发起官方登录，请重试。' }),
    h('div', { class: 'actions' }, [h('button', { text: '返回', onclick: refresh })]),
  ]);
}

async function checkOfficialLogin() {
  if (officialBusy) return;
  const run = loginRun;
  officialBusy = true;
  let res;
  try { res = await loginMessage('getOfficialLoginStatus'); }
  finally { if (run === loginRun) officialBusy = false; }
  if (run !== loginRun) return;
  if (res.loggedIn && res.profile) { stopPoll(); showLoggedIn(res.profile, res); }
  else if (res.status === 'done') await refresh();
  else if (res.pending) {
    const hint = document.getElementById('official-hint');
    if (hint && res.message) hint.textContent = res.message;
  }
  else if (!res.pending) {
    stopPoll();
    setView([
      h('div', { class: 'status err', text: res.message || '连接已结束，可重新打开官方登录页。' }),
      h('div', { class: 'actions' }, [h('button', { text: '重新连接', onclick: startOfficialLogin })]),
    ]);
  }
}


async function startLogin() {
  stopPoll();
  const run = loginRun;
  showLoading();
  const res = await api('/login/qrcode');
  if (run !== loginRun) return;
  if (!res.ok) {
    setView([
      h('div', { class: 'status err', text: res.message || '获取二维码失败' }),
      h('div', { class: 'actions' }, [h('button', { text: '重试', onclick: startLogin })]),
    ]);
    return;
  }
  showQr(res);
  pollKey = res.key;
  pollBackend = res.via || null;
  pollTimer = setInterval(checkQr, 2000);
}

async function checkQr() {
  if (!pollKey || pollBusy) return;
  const key = pollKey;
  const run = loginRun;
  pollBusy = true;
  let res;
  try {
    res = await api('/login/qrcode/check?key=' + encodeURIComponent(key), { loginBackend: pollBackend });
  } finally {
    if (run === loginRun) pollBusy = false;
  }
  if (run !== loginRun || pollKey !== key) return;
  if (res.loggedIn === true && res.profile) {
    stopPoll();
    showLoggedIn(res.profile);
    return;
  }
  if (res.code === 803 || res.loginPending) {
    confirmAttempts += 1;
    if (confirmAttempts >= 5) {
      const reason = res.message || '暂时无法验证登录态';
      stopPoll();
      setQrHint('手机已确认，但插件尚未完成登录。' + reason.replace(/，正在重试…$/, '') + '；请点「刷新二维码」重试，仍失败可点「自检」检查。', true);
    } else {
      setQrHint(res.message || '手机已确认，正在保存凭据并验证账号…');
    }
    return;
  }
  if (res.code === 800) {
    stopPoll();
    setQrHint('二维码已过期，点下面「刷新二维码」', true);
    return;
  }
  if (res.terminal || (![800, 801, 802, 803].includes(res.code) && !res.offline && !res.ok)) {
    stopPoll();
    setQrHint((res.message || '扫码接口拒绝了登录请求') + '（状态码：' + (res.code || 0) + '），可点「自检」查看最近扫码阶段。', true);
    return;
  }
  if (res.code === 802) setQrHint('已扫码，请在手机上点「确认登录」');
  else if (res.code === 801) setQrHint('等待扫码…');
  else if (res.offline) {
    stopPoll();
    setQrHint(res.message || '与登录服务断开，请检查网络后刷新二维码', true);
  } else if (!res.ok) {
    setQrHint(res.message || '检查扫码状态失败，稍后自动重试', true);
  }
}

async function logout() {
  await api('/logout', { method: 'POST', body: {} });
  refresh();
}

/** 已经在网页版登录过时，直接读浏览器里的 Cookie */
async function adoptLogin() {
  stopPoll();
  setView(h('div', { class: 'status' }, [h('span', { class: 'spinner' }), ' 正在读取浏览器里的网易云登录态…']));
  const run = loginRun;
  const res = await loginMessage('startOfficialLogin', { open: false });
  if (run !== loginRun) return;
  if (res.pending) { showOfficialWaiting(res); return; }
  if (res && res.loggedIn) {
    showLoggedIn(res.profile || {}, res);
    return;
  }
  const browser = (res && res.browser) || null;
  let why;
  if (res && res.offline) {
    why = '连不上本地服务。设置里切回「纯插件」再试，或先启动 server。';
  } else if (browser && browser.error) {
    why = '读取浏览器 Cookie 失败：' + browser.error;
  } else if (browser && !browser.hasMusicU) {
    why = (res.message ? res.message + '\n' : '') + '后台没有读到 MUSIC_U（共找到 ' + browser.total + ' 个网易云 Cookie'
      + (browser.names && browser.names.length ? '：' + browser.names.join('、') : '')
      + '）。'
      + (browser.detail && browser.detail.length ? '\n看到的：' + browser.detail.join('；') : '')
      + '\n请确认官网页面和插件在同一浏览器配置中，并允许扩展访问 music.163.com。';
  } else if (browser && browser.hasMusicU) {
    why = res.message || '读到了网页 Cookie，但后台账号请求未验证成功。请保持已登录的网易云官网页面打开，再点检测账号。';
  } else {
    why = (res && res.message) || '没找到登录态。';
  }
  setView([
    h('div', { class: 'status err', text: why }),
    h('div', { class: 'actions' }, [
      h('button', {
        class: 'primary', text: '打开 music.163.com',
        onclick: () => chrome.tabs.create({ url: 'https://music.163.com' }),
      }),
      h('button', { text: '返回', onclick: refresh }),
    ]),
  ]);
}

// 只读本机搜索记录，不触发账号验证或新的搜索请求。
async function showSearchDiagnostic() {
  stopPoll();
  const res = await api('/search/diagnostic');
  const report = JSON.stringify(res?.diagnostic || {}, null, 2);
  setView([
    h('div', { class: 'status', text: res?.summary || res?.message || '未取得搜索诊断，请确认服务已更新。' }),
    h('div', { class: 'detail', text: '以下仅含本机请求计数、时间、端点和状态，不含搜索词、Cookie 或响应正文。' }),
    h('textarea', { id: 'search-report', readonly: '', rows: '12', style: 'width:100%;box-sizing:border-box' }, report),
    h('div', { class: 'actions' }, [
      h('button', { text: '复制诊断', onclick: async event => {
        try { await navigator.clipboard.writeText(report); event.target.textContent = '已复制'; }
        catch (_) { document.getElementById('search-report').select(); event.target.textContent = '请手动复制'; }
      } }),
      h('button', { text: '刷新记录', onclick: showSearchDiagnostic }),
      h('button', { text: '返回', onclick: refresh }),
    ]),
  ]);
}
document.getElementById('search-diagnostic')?.addEventListener('click', showSearchDiagnostic);

/** 逐层自检：网络、请求头改写、Cookie、登录态 */
async function runProbe() {
  stopPoll();
  setView(h('div', { class: 'status' }, [h('span', { class: 'spinner' }), ' 正在自检…']));
  const res = await api('/probe');
  if (!res || res.offline) {
    showOffline(res);
    return;
  }
  const steps = res.steps || [];
  if (!steps.length) {
    setView([
      h('div', { class: 'status err', text: (res && res.message) || '自检没有返回结果' }),
      h('div', { class: 'actions' }, [h('button', { text: '返回', onclick: refresh })]),
    ]);
    return;
  }
  const list = h('div', { class: 'probe' }, steps.map((s) => h('div', { class: 'step' }, [
    h('span', { class: 'mark ' + (s.pass ? 'ok' : 'no'), text: s.pass ? '✓' : '✕' }),
    h('div', {}, [
      h('div', { class: 'txt', text: s.name }),
      s.detail ? h('div', { class: 'detail', text: s.detail }) : null,
    ]),
  ])));
  setView([
    h('div', {
      class: 'status' + (res.pass ? '' : ' err'),
      text: res.pass ? '接口与登录检查通过；客户端播放请在设置里单独测试。' : '有几步没过，看下面哪一步断了。',
    }),
    list,
    h('div', { class: 'actions' }, [
      h('button', { text: '返回', onclick: refresh }),
      h('button', { text: '再测一次', onclick: runProbe }),
    ]),
  ]);
}

// ------------------------------------------------------------------ 设置
async function loadSettings() {
  const s = await chrome.storage.local.get(['bridgeUrl', 'playMode', 'mode', 'androidLinkMode']);
  globalThis.NEPlayback?.setAndroidLinkMode?.(s.androidLinkMode);
  document.querySelectorAll('input[name="androidLinkMode"]').forEach((r) => {
    r.checked = r.value === (s.androidLinkMode || 'scheme');
  });
  bridgeInput.value = s.bridgeUrl || 'http://127.0.0.1:16300';
  const mode = s.mode || 'pure';
  document.querySelectorAll('input[name="mode"]').forEach((r) => {
    r.checked = r.value === mode;
  });
  const play = s.playMode || 'client';
  document.querySelectorAll('input[name="playMode"]').forEach((r) => {
    r.checked = r.value === play;
  });
}

saveBtn.addEventListener('click', async () => {
  const bridgeUrl = bridgeInput.value.trim() || 'http://127.0.0.1:16300';
  const pickedPlay = document.querySelector('input[name="playMode"]:checked');
  const pickedMode = document.querySelector('input[name="mode"]:checked');
  const pickedLink = document.querySelector('input[name="androidLinkMode"]:checked');
  await chrome.storage.local.set({
    bridgeUrl,
    playMode: pickedPlay ? pickedPlay.value : 'client',
    // 安卓包没有本地服务，连接方式固定为纯插件。
    mode: isAndroid ? 'pure' : pickedMode ? pickedMode.value : 'pure',
    androidLinkMode: pickedLink ? pickedLink.value : 'scheme',
  });
  globalThis.NEPlayback?.setAndroidLinkMode?.(pickedLink?.value);
  saveBtn.textContent = '已保存 ✓';
  setTimeout(() => { saveBtn.textContent = '保存设置'; }, 1500);
  refresh();
});

document.getElementById('probe').addEventListener('click', runProbe);

// 与 RYM 页面使用同一套桌面协议；测试只表示发出请求，不代表实际起播。
document.getElementById('testClient').addEventListener('click', () => {
  const hint = document.getElementById('testClientHint');
  try {
    NEPlayback.openSong(document.getElementById('testSongId').value.trim());
    hint.textContent = isAndroid
      ? '已请求在网易云 App 打开测试歌曲。没有响应时请允许浏览器唤起外部应用，或换一种跳转方式；扩展不能确认 App 是否实际播放。'
      : '已发送桌面播放请求，请在客户端确认。若只打开窗口，请先打开客户端再重试，并检查客户端版本及系统协议关联；这不能单独判定为版权问题。';
  } catch (err) {
    hint.textContent = '发送失败：' + (err.message || err);
  }
});

// 版本号从 manifest 读，避免写死后分不清装的是哪个构建
try {
  const verNode = document.getElementById('ver');
  if (verNode) verNode.textContent = 'v' + chrome.runtime.getManifest().version;
} catch (_) { /* 测试环境没有 getManifest */ }

window.addEventListener('unload', stopPoll);

const authorLinks = NEAuthorLinks.mount({ api });
loadSettings().then(refresh);
