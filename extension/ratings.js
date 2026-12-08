'use strict';
(() => {
  const input=document.getElementById('source-user'),load=document.getElementById('source-load'),permission=document.getElementById('print-permission'),status=document.getElementById('source-status'),workspace=document.getElementById('workspace');
  const origins=['https://rateyourmusic.com/*'],LAST='ease_print_source_v1';let library,view,epoch=0,loading=false;
  const send=(message)=>new Promise(resolve=>chrome.runtime.sendMessage(message,result=>resolve(chrome.runtime.lastError?{ok:false,message:'扩展后台无响应，请重新加载扩展'}:result)));
  async function showPermission(){const enabled=await chrome.permissions.contains({origins});permission.hidden=enabled;status.textContent=enabled?'后台读取已启用。选择范围后点击「读取所选打印清单」。':'首次在线读取需点击「启用后台读取 RYM」。已有缓存和本机 HTML 导入可直接使用。';}
  permission.addEventListener('click',async()=>{try{const allowed=await chrome.permissions.request({origins});await showPermission();if(!allowed)status.textContent='未获得访问权限；仍可使用缓存或导入已保存 HTML。';}catch(e){status.textContent=e.message;}});
  async function open(username){
    if(loading)return;loading=true;load.disabled=true;
    try{
      const name=String(username||'').trim();if(!name||name.length>100||/[/?#]/.test(name))throw Error('请填写 RYM 用户名，而不是网页地址');
      const scope=NECollectionPrint.scope('https://rateyourmusic.com/collection_p/'+encodeURIComponent(name)+'/r0.5-5.0');if(!scope)throw Error('RYM 用户名无效');
      const current=++epoch;view?.dispose();library?.stop();workspace.textContent='';
      await chrome.storage.local.set({[LAST]:{username:scope.username}});if(current!==epoch)return;
      library=NERatingLibrary.create({printMode:true,sourceIdentity:()=>current===epoch?scope.identity:null,retryLegacy403:async()=>Boolean((await send({type:'rymPrintContext'}))?.available),
        fetchPage:async url=>{if(!await chrome.permissions.contains({origins}))throw Object.assign(Error('请先点击「启用后台读取 RYM」；授权后可以立即重试'),{localSetup:true});const result=await send({type:'rymPrintFetch',url});if(!result?.ok)throw Object.assign(Error(result?.message||'打印清单读取失败'),{status:result?.status,via:result?.via,retryAfterMs:result?.retryAfterMs});if(current!==epoch)throw Error('来源用户已变化');return new DOMParser().parseFromString(result.html,'text/html');}});
      view=NERatingText.createView({library,cachedAlbums:entries=>NEAlbumSongsUI.cachedMany(chrome.storage.local,entries),active:()=>current===epoch,
        back:()=>input.focus(),call:(path,options={})=>send({type:'api',path,options})});
      workspace.append(view.element);library.start();await view.load();
    }catch(e){status.textContent=e.message;}finally{loading=false;load.disabled=false;}
  }
  load.addEventListener('click',()=>open(input.value));input.addEventListener('keydown',e=>{if(e.key==='Enter')void open(input.value);});
  async function init(){
    await showPermission();let last=(await chrome.storage.local.get(LAST))[LAST];
    if(!last?.username){const stored=await chrome.storage.local.get(null);const snapshots=Object.entries(stored||{}).filter(([k,v])=>k.startsWith('ease_rym_print_v1:')&&v?.snapshot?.username).map(([,v])=>v.snapshot).sort((a,b)=>b.at-a.at);last=snapshots[0];}
    if(last?.username&&!input.value){input.value=last.username;await open(last.username);}
  }
  init().catch(()=>{status.textContent='可以填写 RYM 用户名开始处理';});window.addEventListener('pagehide',()=>{epoch++;view?.dispose();library?.stop();});
})();
