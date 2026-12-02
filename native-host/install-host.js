'use strict';
/**
 * 安装 Native Messaging host（一次性）。
 * 运行：node install-host.js
 * 会写一个 manifest 文件，并把它的路径写进注册表，Chrome/Edge 才能拉起 host。
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execSync } = require('node:child_process');

const HOST = 'com.rym.netease';
const dir = __dirname;
const manifestPath = path.join(dir, HOST + '.json');
const runBat = path.join(dir, 'run-host.bat');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(
  '请输入扩展 ID（chrome://extensions 打开「开发者模式」后，每个扩展会显示「ID: xxxxxxxxxxxxxxxx」那串小写字母）:\n> ',
  (answer) => {
    rl.close();
    const id = String(answer || '').trim();
    if (!/^[a-p]{32}$/.test(id)) {
      console.error('\nID 格式不对：应该是 32 位小写字母（a-p）。');
      process.exit(1);
    }

    const manifest = {
      name: HOST,
      description: 'Ease RYM native messaging host',
      path: runBat,
      type: 'stdio',
      allowed_origins: ['chrome-extension://' + id + '/'],
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    const targets = [
      'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\' + HOST,
      'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\' + HOST,
    ];
    for (const key of targets) {
      try {
        execSync('reg add "' + key + '" /ve /t REG_SZ /d "' + manifestPath + '" /f', { stdio: 'ignore' });
      } catch (err) {
        console.error('\n写注册表失败（' + key + '）：', err.message);
        process.exit(1);
      }
    }

    console.log('\n安装完成。');
    console.log('manifest: ' + manifestPath);
    console.log('已注册到 Chrome 和 Edge 的 HKCU 用户级注册表。');
    console.log('\n下一步：在 chrome://extensions 重新加载扩展，然后点扩展图标的「自检」。');
  }
);
