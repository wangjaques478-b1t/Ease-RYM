'use strict';
(() => {
  const origins=['https://rateyourmusic.com/*'];
  function validTab(tab,browser){
    try{const u=new URL(tab.url);return Number.isInteger(tab.id)&&tab.id>=0&&!tab.discarded&&Boolean(tab.incognito)===Boolean(browser.extension?.inIncognitoContext)
      &&u.origin==='https://rateyourmusic.com'&&!u.username&&!u.password;}catch(_){return false;}
  }
  async function existingTab(browser){
    if(!browser.tabs?.query||!browser.scripting?.executeScript)return null;
    try{return (await browser.tabs.query({url:origins})).filter(t=>validTab(t,browser)).sort((a,b)=>Number(Boolean(b.active))-Number(Boolean(a.active))||(b.lastAccessed||0)-(a.lastAccessed||0))[0]||null;}
    catch(_){return null;}
  }
  async function context({browser}){return {ok:true,available:Boolean(await browser.permissions.contains({origins})&&await existingTab(browser))};}
  // 注入现有普通 RYM 页的主框架；函数不引用后台闭包、不改页面或 Cookie、不新建标签页。
  async function readInPage(value){
    let url;
    try{url=new URL(value);}catch(_){return {unavailable:true};}
    if(location.origin!=='https://rateyourmusic.com'||url.origin!==location.origin||url.username||url.password||url.search||url.hash
      ||!/^\/collection_p\/[^/]+\/r(?:0\.5-5\.0|0\.5|[1-4]\.[05]|5\.0)$/.test(url.pathname))return {unavailable:true};
    const challenge=doc=>/captcha|challenge|just a moment|access denied|verify you/i.test(doc.title||'')||Boolean(doc.querySelector('#challenge-form,#cf-challenge-running,iframe[src*="captcha"]'));
    if(challenge(document))return {ok:false,status:403,needsVerification:true,via:'rym-page',message:'已打开的 RYM 页要求站点验证，请在该普通网页完成验证后重试；无需打开打印页'};
    try{
      const response=await fetch(url.href,{credentials:'include',redirect:'error',signal:AbortSignal.timeout(20000)});
      const retry=response.headers?.get('Retry-After'),retryAfterMs=Math.max(0,Number(retry)*1000||Date.parse(retry)-Date.now()||0);
      if(!response.ok)return {ok:false,status:response.status,retryAfterMs,via:'rym-page',needsVerification:response.status===403,
        message:'RYM 普通页内读取失败（HTTP '+response.status+'）；'+(response.status===403?'请在现有 RYM 页检查站点验证后重试':'请稍后重试')};
      if(Number(response.headers?.get('Content-Length'))>15000000)return {ok:false,via:'rym-page',message:'RYM 打印清单超过 15 MB'};
      const html=await response.text();if(html.length>15000000)return {ok:false,via:'rym-page',message:'RYM 打印清单超过 15 MB'};
      if(challenge(new DOMParser().parseFromString(html,'text/html')))return {ok:false,status:403,needsVerification:true,via:'rym-page',message:'RYM 返回验证页，未将其当作清单；请在现有普通 RYM 页完成验证后重试'};
      return {ok:true,url:url.href,html,via:'rym-page'};
    }catch(_){return {ok:false,via:'rym-page',message:'RYM 页内请求失败或超时；请检查现有 RYM 页后重试'};}
  }
  async function read({url,browser,request=fetch}){
    const source=globalThis.NECollectionPrint.scope(url);
    if(!source||new URL(source.url).hostname!=='rateyourmusic.com')throw Error('只允许读取 rateyourmusic.com 的指定打印清单');
    if(!await browser.permissions.contains({origins}))throw Error('请在评分批处理页面点击「启用后台读取 RYM」并允许访问');
    const tab=await existingTab(browser);
    if(tab){
      try{
        const injected=await browser.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},world:'ISOLATED',func:readInPage,args:[source.url]});
        const result=injected?.find(x=>x.frameId===0)?.result;
        if(result&&!result.unavailable)return result;
      }catch(_){/* 标签页在导航或不再允许注入时，仍可尝试原后台路径。 */}
    }
    let response;
    try{response=await request(source.url,{credentials:'include',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});}
    catch(_){throw Error('RYM 后台读取连接失败或超时；可稍后重试或导入已保存 HTML');}
    if(!response.ok){
      const retry=response.headers?.get('Retry-After');const retryAfterMs=Math.max(0,Number(retry)*1000||Date.parse(retry)-Date.now()||0);
      return {ok:false,status:response.status,retryAfterMs,via:'background',needsPage:response.status===403,
        message:'RYM 后台读取失败（HTTP '+response.status+'）。'+(response.status===403?'当前没有可用的普通 RYM 页上下文；请保留任意正常 RYM 页打开后重试，无需打开打印页。也可导入已保存 HTML':'请稍后重试或导入已保存 HTML')};
    }
    if(Number(response.headers?.get('Content-Length'))>15000000)throw Error('RYM 打印清单超过 15 MB');
    const html=await response.text();if(html.length>15000000)throw Error('RYM 打印清单超过 15 MB');
    return {ok:true,url:source.url,html,via:'background'};
  }
  const api={read,context,readInPage,origins};if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.NEPrintRequest=api;
})();
