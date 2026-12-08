'use strict';
(() => {
  const byId=id=>document.getElementById(id),state=byId('state'),run=byId('run'),stop=byId('stop'),download=byId('download'),summary=byId('summary'),tbody=byId('rows');
  let cancelled=false,report,spacing=350,next=0,tail=Promise.resolve(),halted=false;const requests=[];
  const cooldown=async()=>Number((await chrome.storage.session.get('ne_spotify_retry_at')).ne_spotify_retry_at)||0;
  // Reuse the official PKCE client and its session-only storage. Never render or export credentials.
  const service=NESpotify.create({browser:chrome,request:async(url,options)=>{
    const previous=tail;let release;tail=new Promise(resolve=>{release=resolve;});await previous;
    try{
      const wait=next-performance.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));
      if(halted||cancelled)throw Error('本轮已停止后续请求');
      if(await cooldown()>Date.now())throw Error('Spotify 仍在本机冷却，请稍后重试');
      next=performance.now()+spacing;
    }finally{release();}
    const path=new URL(url).pathname,started=performance.now();let status=0,retryAfter=null,reason=null;
    try{const response=await fetch(url,options);status=response.status;if(!response.ok&&status!==401)halted=true;
      if(status===429){retryAfter=response.headers.get('Retry-After');try{const body=await response.clone().json();reason=String(body?.error?.reason||'').slice(0,100)||null;}catch{}}
      return response;
    }catch(e){halted=true;throw e;}
    finally{requests.push({endpoint:path,status,ms:Math.round(performance.now()-started),...(status===429?{retryAfter,reason}:{})});}
  }});
  function render(rows){tbody.textContent='';for(const row of rows){const tr=document.createElement('tr');for(const value of [row.artist+' / '+row.title,row.result?row.result.title+' / '+row.result.album:'—',row.error||row.state,row.ms===undefined?'—':(row.ms/1000).toFixed(2)+' s']){const td=document.createElement('td');td.textContent=value;tr.append(td);}tbody.append(tr);}summary.textContent='已完成 '+rows.filter(x=>x.ms!==undefined).length+' / '+rows.length+' 张';}
  stop.addEventListener('click',()=>{cancelled=true;stop.disabled=true;});
  run.addEventListener('click',async()=>{
    try{
      const entries=NESpotifyBenchmark.parse(byId('albums').value);if(!(await service.status()).connected)throw Error('Spotify 未连接，请在扩展弹窗连接后回到此页');
      const retryAt=await cooldown();if(retryAt>Date.now())throw Error('Spotify 本机冷却至 '+new Date(retryAt).toLocaleTimeString()+'，请等待后重试');
      run.disabled=true;stop.disabled=false;download.disabled=true;byId('albums').disabled=true;byId('spacing').disabled=true;cancelled=false;halted=false;report=null;requests.length=0;spacing=Number(byId('spacing').value);next=0;tail=Promise.resolve();
      report=await NESpotifyBenchmark.run({entries,lookup:(title,artist)=>service.lookup(title,artist),stopped:()=>cancelled,onProgress:render});report.requests=[...requests];report.requestSpacingMs=spacing;report.retryAt=await cooldown();
      const count=requests.filter(x=>x.endpoint.startsWith('/v1/')).length;
      summary.textContent=`真实查询完成：${report.found}/${report.requested} 张取得首曲；尝试 ${report.attempted} 张，接口失败 ${report.errors} 张。\n总耗时 ${(report.totalMs/1000).toFixed(2)} 秒；成功单张耗时中位数 ${report.p50SuccessAlbumMs===null?'—':(report.p50SuccessAlbumMs/1000).toFixed(2)+' 秒'}；元数据 HTTP 请求 ${count} 次。\n未查 ${report.requested-report.attempted} 张；不使用缓存或其他曲库。${report.stopped?'已停止后续查询。':''}`;
      state.textContent='结果为 API 返回的第一张专辑及其第 1 碟第 1 首，请核对实际专辑版本。'+(report.retryAt>Date.now()?' 本机冷却至 '+new Date(report.retryAt).toLocaleTimeString()+'。':'');download.disabled=false;
    }catch(e){state.textContent=e.message;}finally{run.disabled=false;stop.disabled=true;byId('albums').disabled=false;byId('spacing').disabled=false;}
  });
  download.addEventListener('click',()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='ease-spotify-benchmark-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
  service.status().then(async s=>{const retryAt=await cooldown();state.textContent=s.connected?'Spotify 已连接。'+(retryAt>Date.now()?'本机冷却至 '+new Date(retryAt).toLocaleTimeString()+'。':'可以测试。'):'Spotify 未连接，请先在扩展弹窗连接。';run.disabled=!s.connected;}).catch(e=>{state.textContent=e.message;});
})();
