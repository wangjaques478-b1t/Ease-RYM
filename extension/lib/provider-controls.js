'use strict';
(() => {
  const select=document.getElementById('music-provider');if(!select)return;
  const hint=document.getElementById('provider-hint'),accountBox=document.getElementById('qq-account-box'),accountText=document.getElementById('qq-account-status');
  const diagnosticText=document.getElementById('qq-login-diagnostic-text');
  const origins=['https://u.y.qq.com/*', 'https://y.qq.com/*', 'http://u.y.qq.com/*', 'http://y.qq.com/*', 'https://qq.com/*', 'http://qq.com/*'];
  const buttons=['qq-login-open','qq-login-check','qq-login-disconnect','qq-login-diagnostic'].map(id=>document.getElementById(id));
  let busy=false,poll=null,polling=false,until=0;
  function qqCall(path,method='GET'){
    return new Promise(resolve=>{let done=false;const finish=r=>{if(done)return;done=true;clearTimeout(timer);resolve(r);};
      const timer=setTimeout(()=>finish({ok:false,message:'QQ 检测超时，请重新加载扩展后再试'}),20000);
      try{chrome.runtime.sendMessage({type:'qqApi',path,options:{method}},r=>finish(chrome.runtime.lastError?{ok:false,message:'扩展后台无响应，请重新加载扩展'}:r||{ok:false,message:'QQ 后台未返回结果'}));}
      catch(_){finish({ok:false,message:'扩展连接已失效，请刷新此设置页'});}
    });
  }
  function stopPoll(){if(poll)clearInterval(poll);poll=null;}
  function showResult(r){accountText.textContent=r.loggedIn?'已连接：'+r.profile.nickname+'（'+r.profile.userId+'）':r.message||'尚未连接 QQ 账号';}
  async function showDiagnostic(){
    diagnosticText.textContent='正在读取登录诊断…';
    const r=await qqCall('/login/diagnostic'),d=r.diagnostic;
    diagnosticText.textContent=d?'检测完成 '+new Date().toLocaleTimeString()+'；权限：'+(d.permissions?'已允许':'未允许')+'；账号标识：'+(d.hasAccountId?'有':'无')+'；音乐密钥：'+(d.hasMusicKey?'有':'无')+'；凭据字段：'+(d.present.join(', ')||'无')+'；来源：'+(d.domains.join(', ')||'无')+'；读取 '+(d.counts?.seen||0)+' 条 Cookie，识别 '+(d.counts?.known||0)+' 条；其他字段：'+(d.otherNames?.join(', ')||'无'):r.message||'诊断失败';
  }
  async function check(connect=false){const r=await qqCall(connect?'/login/connect':'/login/status',connect?'POST':'GET');showResult(r);if(r.loggedIn)stopPoll();else await showDiagnostic();return r;}
  function paint(){const qq=select.value==='qq';accountBox.hidden=!qq;for(const id of ['view','settings']){const n=document.getElementById(id);if(n)n.hidden=qq;}const follow=document.querySelector('.author-follow');if(follow)follow.hidden=qq;}
  async function action(button,label,fn){
    if(busy)return;busy=true;const before=button.textContent;buttons.forEach(b=>b.disabled=true);button.textContent=label;accountText.textContent=label;
    accountBox.setAttribute('aria-busy','true');
    try{await fn();}catch(error){accountText.textContent=error.message||'操作失败，请重试';}
    finally{busy=false;buttons.forEach(b=>b.disabled=false);button.textContent=before;accountBox.setAttribute('aria-busy','false');}
  }
  const [open,connect,disconnect,diagnose]=buttons;
  open.addEventListener('click',()=>action(open,'正在打开 QQ 登录页面…',async()=>{
    if(!await chrome.permissions.request({origins}))throw Error('未获得 QQ 登录权限');
    const r=await qqCall('/login/open','POST');if(!r.ok)throw Error(r.message||'QQ 登录页打开失败');
    accountText.textContent='已打开 QQ 官网，完成扫码后会自动检测；也可点击「检测 / 连接账号」。';
    stopPoll();until=Date.now()+120000;
    poll=setInterval(async()=>{
      if(busy||polling)return;if(Date.now()>until){stopPoll();accountText.textContent='等待登录已结束，登录完成后请点击检测账号';return;}
      polling=true;try{const result=await qqCall('/login/status');if(result.loggedIn){showResult(result);stopPoll();}}finally{polling=false;}
    },2500);
  }));
  connect.addEventListener('click',()=>action(connect,'正在验证 QQ 账号…',async()=>{
    if(!await chrome.permissions.request({origins}))throw Error('未获得 QQ 访问权限，请允许后重新检测账号');
    return check(true);
  }));
  diagnose.addEventListener('click',()=>action(diagnose,'正在读取登录诊断…',async()=>{await showDiagnostic();accountText.textContent='登录诊断已完成，结果见下方；诊断本身不会执行登录。';}));
  disconnect.addEventListener('click',()=>action(disconnect,'正在断开 QQ 连接…',async()=>{stopPoll();const r=await qqCall('/login/disconnect','POST');accountText.textContent=r.ok?'已断开 QQ 连接':r.message;}));
  chrome.storage.local.get('musicProvider').then(data=>{select.value=data.musicProvider==='qq'?'qq':'netease';paint();if(select.value==='qq')action(connect,'正在验证 QQ 账号…',()=>check());}).catch(()=>{accountText.textContent='设置读取失败，请刷新扩展页面';});
  select.addEventListener('change',async()=>{
    select.disabled=true;try{
      if(select.value==='qq'&&!await chrome.permissions.request({origins}))throw Error('未获得 QQ 音乐访问权限，保留原平台。');
      await chrome.storage.local.set({musicProvider:select.value});paint();
      if(select.value==='qq')await action(connect,'正在验证 QQ 账号…',()=>check());else{stopPoll();if(typeof refresh==='function')refresh();}
      hint.textContent=select.value==='qq'?'已切换 QQ 音乐。连接账号后可收藏和录入歌单。':'已切换网易云。返回 RYM 点击音乐入口。';
    }catch(error){const data=await chrome.storage.local.get('musicProvider');select.value=data.musicProvider==='qq'?'qq':'netease';paint();hint.textContent=error.message;}
    finally{select.disabled=false;}
  });
  window.addEventListener('unload',stopPoll);
})();
