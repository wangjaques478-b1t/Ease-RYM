'use strict';
(() => {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  function groups(entries, aoty = false, exact = false) {
    const buckets = new Map();
    for (const entry of entries) {
      if (!entry.song || !Number.isFinite(entry.score)) continue;
      if (aoty ? EaseAOTY.score(entry.score) === null : entry.score < .5 || entry.score > 5 || entry.score * 2 % 1) continue;
      const key = aoty && !exact ? EaseAOTY.band(entry.score) : entry.score;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(clean(entry.song.title) + ' - ' + clean(entry.song.artist));
    }
    return [...buckets].sort((a,b) => b[0]-a[0]).flatMap(([score, lines]) => {
      const result = [];
      const label = aoty ? (exact ? score + ' 分' : EaseAOTY.label(score)) : score.toFixed(1) + ' 星';
      for (let i=0;i<lines.length;i+=1000) result.push({ key: (aoty ? label : score) + ':' + i/1000, score,
        name: (aoty ? 'AOTY · ' : 'RYM · ') + label + (lines.length>1000 ? '（' + (i/1000+1) + '）' : ''),
        text: lines.slice(i,i+1000).join('\n'), count: Math.min(1000,lines.length-i), accepted:false });
      return result;
    });
  }
  function createView({library, lookupAlbum, cachedAlbums, call, back, active, storage = chrome.storage.local,
    copy = text => navigator.clipboard.writeText(text)}) {
    const aoty = library.site === 'AOTY';
    let exact = false, min = 0, max = 100;
    const selected = () => state.cache.snapshot.entries.filter(e => !aoty || (e.score >= min && e.score <= max));
    const groupLabel = group => aoty ? group.name : group.score.toFixed(1)+' 星';
    const box = document.createElement('section'); box.className='rating-sync'; box.setAttribute('role','region'); box.setAttribute('aria-label','同步我的评分');
    const state={cache:null,entries:[],groups:[],failures:[],excluded:[],busy:false,progress:0,error:'',message:'',blocked:null};
    let disposed=false, stop, unsubscribe, owner='',songs;
    const alive=()=>!disposed&&active();
    const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
    const button=(text,fn,disabled=false)=>{const b=node('button',text,'chip');b.disabled=disabled;b.addEventListener('click',fn);return b;};
    const jobKey=(group,uid)=>'ease_rating_text_job_v1:'+encodeURIComponent(owner)+':'+uid+':'+(aoty ? [min,max,exact].join('-')+':' : '')+group.key;
    async function current() {
      if (!alive()||stop) throw Error('操作已停止');
      const latest=await library.get();
      if (latest.identity?.id!==owner) throw Error('RYM 账号已变化，请重新打开面板');
      if(state.cache?.printMode&&latest.filter!==state.cache.filter)throw Error('打印清单范围已变化，请重新生成');
    }
    function publish(){ if(!state.failures.length&&!state.blocked&&state.entries.every((e,i)=>e.song||state.excluded.some(x=>x.index===i)))state.groups=groups(state.entries,aoty,exact); }
    async function generate(retry=false,cacheOnly=false) {
      if(typeof lookupAlbum!=='function')cacheOnly=true;
      if(songs?.mode()==='representative')cacheOnly=true;
      if(state.busy||state.groups.some(g=>g.busy))return;
      if(!retry && !state.cache?.snapshot) {state.error='完整读取 Collection 后才能生成清单';render();return;}
      state.busy=true;stop=false;state.error='';state.groups=[];state.blocked=null;
      if(!retry){state.entries=selected().map(e=>({...e}));state.excluded=[];state.failures=[];state.progress=0;}
      let indices=[];
      state.failures=[];render();
      let cursor=0,halted=false,fatal,lastPaint=0;
      state.progress=state.entries.filter(e=>e.song).length;
      const paint=()=>{if(Date.now()-lastPaint>=100){lastPaint=Date.now();render();}};
      async function worker(){
        while(!halted&&!stop&&alive()&&cursor<indices.length){
          let index;
          try{
            await current();if(halted||cursor>=indices.length)return;
            index=indices[cursor++];const entry=state.entries[index];
            const song=await lookupAlbum(entry);await current();
            if(!song?.ok||!song.found||!clean(song.title)||!clean(song.artist))throw Error(song?.message||song?.reason||'RYM 未取得代表曲');
            entry.song=song;state.progress++;
          }catch(e){
            if(e.batchPaused){halted=true;state.blocked ||= {index,url:e.url||state.entries[index]?.url,message:e.message};fatal ||= e;}
            else if(stop||!alive()||index===undefined){halted=true;fatal ||= e;}
            else state.failures.push({index,title:state.entries[index].title,message:e.message});
          }
          paint();
        }
      }
      try{
        if(cachedAlbums||songs?.mode()==='representative'){
          const saved=await (songs?.mode()==='representative'?songs.cachedMany(state.entries):cachedAlbums(state.entries));await current();
          saved.forEach((song,index)=>{if(song?.found&&clean(song.title)&&clean(song.artist))state.entries[index].song=song;});
        }
        state.progress=state.entries.filter(e=>e.song).length;render();
        const skipped=new Map((songs?.skipped()||[]).map(e=>[NEAlbumSongsUI.entryKey(e),e]));
        if(skipped.size)state.entries.forEach((entry,index)=>{if(!entry.song&&skipped.has(NEAlbumSongsUI.entryKey(entry))&&!state.excluded.some(e=>e.index===index))state.excluded.push({index,title:entry.title,message:'Deezer 未匹配，按你的选择跳过'});});
        indices=state.entries.map((e,i)=>!e.song&&!state.excluded.some(x=>x.index===i)?i:-1).filter(i=>i>=0);
        if(cacheOnly)state.failures=indices.map(index=>({index,title:state.entries[index].title,message:songs?.mode()==='representative'?'尚无已核对代表曲，请先用 Deezer 查询并核对保存；尚未查询项不会自动跳过':'尚无已核对代表曲，请补齐模型回答或明确排除；本次未联网查询'}));
        else await Promise.all(Array.from({length:Math.min(3,indices.length)},worker));
        state.failures.sort((a,b)=>a.index-b.index);
        if(fatal)throw fatal;
        await current();publish();
      }catch(e){state.error=e.message;}
      finally{state.busy=false;render();}
    }
    async function account(){
      const result=await call('/login/status');
      if(!result?.loggedIn||!result.profile?.userId)throw Error('请先连接网易云账号；文字复制和下载无需登录');
      return String(result.profile.userId);
    }
    async function query(group){
      if(state.busy||group.busy)return;group.busy=true;group.error='';render();
      try{
        await current();const uid=await account();
        const saved=(await storage.get(jobKey(group,uid)))[jobKey(group,uid)];
        if(!saved?.requestId)throw Error('当前账号没有此组的迁移记录');
        group.requestId=saved.requestId;
        const result=await call('/playlist/migrate/status?requestId='+encodeURIComponent(saved.requestId),{timeout:45000});
        if(!result?.ok||result.requestId!==saved.requestId)throw Error(result?.message||'迁移进度读取失败');
        group.job=result;
      }catch(e){group.error=e.message;}finally{group.busy=false;render();}
    }
    async function submit(group){
      if(state.busy||group.busy||!group.accepted||group.requestId)return;
      group.busy=true;group.error='';render();
      try{
        await current();const uid=await account();await current();
        const key=jobKey(group,uid);
        let requestId;
        if (aoty) {
          const claim=await EaseAOTYLibrary.reserve(key,group.name,storage,null,alive);
          if(claim.existing){group.requestId=claim.requestId;throw Error('已有迁移记录，请查询进度，勿重复创建');}
          requestId=claim.requestId;
        } else {
          const saved=(await storage.get(key))[key];
          if(saved?.requestId){group.requestId=saved.requestId;throw Error('已有迁移记录，请查询进度，勿重复创建');}
          requestId=crypto.randomUUID();
          await storage.set({[key]:{requestId,name:group.name}});
        }
        group.requestId=requestId; // 先持久化意图；超时也不能重发新建。
        await current();
        const result=await call('/playlist/migrate/submit',{method:'POST',timeout:45000,body:{requestId,name:group.name,text:group.text,
          source:state.cache.identity.start,userId:uid,confirmDefaultVisibility:true}});
        if(!result?.ok||result.requestId!==requestId)throw Error((result?.message||'提交结果未确认')+'；请查询进度或先查看网易云，勿重复创建');
        group.job=result;
      }catch(e){group.error=e.message;}finally{group.busy=false;render();}
    }
    function download(group){
      const url=URL.createObjectURL(new Blob([group.text],{type:'text/plain;charset=utf-8'}));
      const a=node('a');a.href=url;a.download=group.name+'.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    function render(){
      if(!alive())return;box.textContent='';
      box.append(button('← 返回',back,state.busy),node('div','按评分迁移专辑歌曲','playlist-title'),
        node('p','每张专辑只用 Deezer 查询一首代表曲，核对后按评分生成文字清单。确认后由网易云批量匹配，新建歌单，可能公开；不会导入原先绑定的歌单。','playlist-help'));
      const cache=state.cache;
      if(aoty && cache?.snapshot) {
        const locked = state.busy || state.groups.some(g=>g.busy);
        const controls=node('div','','rating-field');
        const lower=node('input'), upper=node('input'), mode=node('select');
        for(const [input,value,title] of [[lower,min,'最低分'],[upper,max,'最高分']]) {
          input.type='number';input.min='0';input.max='100';input.value=value;input.disabled=locked;
          input.setAttribute('aria-label',title);input.style.width='60px';
        }
        mode.add(new Option('按分段','band'));mode.add(new Option('按原分数','exact'));
        mode.value=exact?'exact':'band';mode.disabled=locked;
        controls.append(lower,node('span','至'),upper,mode,button('应用范围',()=>{
          const lo=EaseAOTY.score(lower.value),hi=EaseAOTY.score(upper.value);
          if(lo===null||hi===null||lo>hi){state.error='请填写 0 到 100 的有效分数范围';render();return;}
          min=lo;max=hi;exact=mode.value==='exact';songs?.dispose();songs=null;
          Object.assign(state,{entries:[],groups:[],failures:[],excluded:[],progress:0,error:'',message:'',blocked:null});
          render();
        },locked));
        box.append(node('p','AOTY · '+cache.identity.username+' · 仅当前页 · '+min+'–'+max+' 分内 '+selected().length+' 张，未评分 '+cache.skipped+' 张','playlist-help'),controls);
      }
      if(cache?.printMode){
        box.append(node('p','打印清单 → 一次读取艺人、专辑和评分 → Deezer 查询代表曲 → 核对后按原评分生成迁移文本。','playlist-help'));
        const disabled=state.busy||cache.reading||state.groups.some(g=>g.busy),select=node('select');select.setAttribute('aria-label','打印清单评分范围');select.disabled=disabled;
        for(const value of ['r0.5-5.0',...Array.from({length:10},(_,i)=>'r'+((i+1)/2).toFixed(1))]){
          const option=node('option',value==='r0.5-5.0'?'全部评分':value.slice(1)+' 星');option.value=value;select.append(option);
        }
        select.value=cache.filter;select.addEventListener('change',async()=>{try{await library.selectPrint(select.value);}catch(e){state.error=e.message;render();}});box.append(select);
        box.append(button(cache.reading?'正在读取打印清单…':'读取所选打印清单',async()=>{try{await library.readPrint(cache.filter);state.error='';}catch(e){state.error=e.message;}render();},disabled));
        const file=node('input');file.type='file';file.accept='.html,.htm,text/html';file.disabled=disabled;file.setAttribute('aria-label','导入已保存的 RYM 打印页 HTML');
        file.addEventListener('change',async()=>{try{const chosen=file.files?.[0];if(!chosen)return;if(chosen.size>15000000)throw Error('HTML 超过 15 MB');await library.importPrint(await chosen.text());state.error='';}catch(e){state.error=e.message;}render();});
        box.append(node('p','或导入浏览器保存的打印页 HTML（只在本机解析）：','playlist-help'),file);
        const link=node('a','打开所选 RYM 打印页 ↗');link.href=cache.sourceUrl;link.target='_blank';link.rel='noopener noreferrer';box.append(link);
      }
      if(!aoty)box.append(node('p',cache?.snapshot?(cache.printMode?'打印清单：':'Collection：')+cache.identity.username+' · '+cache.snapshot.entries.length+' 张已评分专辑'
        :cache?.printMode?'请选择范围并读取打印清单，或导入已保存 HTML。':'Collection 正在读取，完成后可生成清单。'+(cache?.scan?' 已读取 '+cache.scan.pages+' 页':''),'playlist-help'));
      if(cache?.error)box.append(node('div',cache.error,'status error'));
      if(globalThis.NEAlbumSongsUI&&!state.busy){
        const songsFilter=cache?.filter;
        songs ||= NEAlbumSongsUI.create({storage,active:alive,onModeChange:()=>{state.entries=[];state.groups=[];state.failures=[];state.excluded=[];state.progress=0;state.error='';state.blocked=null;render();},check:async()=>{
          if(!alive()||state.busy||state.cache?.reading||state.groups.some(g=>g.busy))throw Error('请在当前清单读取结束后操作');
          const latest=await library.get();if(latest.identity?.id!==owner||latest.printMode&&latest.filter!==songsFilter)throw Error('清单用户或评分范围已变化，请重新打开面板');
        },getEntries:async()=>{if(!state.cache?.snapshot)throw Error('请先读取打印清单或导入 HTML');if(!selected().length)throw Error('所选范围没有专辑');return selected();}});
        box.append(songs.element);
      }
      if(cache?.printMode||songs?.mode()==='representative')box.append(button(aoty?'用已核对代表曲生成分数清单':'用已核对代表曲生成星级文本',()=>generate(false,true),state.busy||cache?.reading||!cache?.snapshot||aoty&&!selected().length||state.groups.some(g=>g.busy)));
      if(state.busy)box.append(button('暂停读取',()=>{stop=true;state.message='当前请求结束后暂停；可重试未完成项';}));
      if(!state.busy&&state.error&&state.entries.length)box.append(button('继续读取未完成项',()=>generate(true)));
      if(state.blocked)box.append(node('p','查询已暂停，尚未查询项保留；请检查 Deezer 权限、网络或冷却时间。','status'));
      if(state.entries.length)box.append(node('p','已取得 '+state.progress+' / '+state.entries.length+' 张代表曲','playlist-help'));
      if(state.failures.length){
        box.append(node('p',state.failures.length+' 张代表曲失败，完整核对前不会提供迁移清单','status error'),button('重试失败项',()=>generate(true),state.busy));
        if(globalThis.NEAlbumSongsUI)box.append(NEAlbumSongsUI.createUnmatched(state.failures.map(f=>({...state.entries[f.index],reason:f.message})),{label:'查看待处理'}));
        box.append(button('确认排除全部失败项并生成清单',()=>{state.excluded.push(...state.failures);state.failures=[];publish();render();},state.busy));
      }
      if(state.excluded.length)box.append(node('p','已跳过 '+state.excluded.length+' 项；可在 Deezer 查询区域选择查看未匹配专辑。','playlist-help'));
      if(!state.busy&&state.entries.some(e=>e.song)){
        const details=node('details','','migration-excluded');details.append(node('summary','专辑 → 歌曲及来源 · 点击核对'));
        for(const entry of state.entries){
          const song=entry.song;if(!song)continue;
          details.append(node('p',(aoty?entry.score+' 分 · ':'')+entry.title+' — '+entry.artist+' → '+song.title+' — '+song.artist+'（'+(song.provider||'已缓存')+'）','playlist-help'));
          if(song.evidence)details.append(node('p',song.evidence,'playlist-help'));
          if(/^https:\/\/www\.deezer\.com\/album\/[1-9]\d*$/.test(song.url||'')){
            const link=node('a','Deezer 来源 ↗');link.href=song.url;link.target='_blank';link.rel='noopener noreferrer';details.append(link);
          }
        }
        box.append(details);
      }
      for(const group of state.groups){
        const section=node('section','','list-migration');section.append(node('div',group.name+' · '+group.count+' 首','playlist-title'));
        const area=node('textarea');area.className='list-input migration-text';area.readOnly=true;area.rows=5;area.value=group.text;area.setAttribute('aria-label',group.name+'迁移文本');section.append(area);
        section.append(button('复制 '+groupLabel(group)+'文本',async()=>{try{await copy(group.text);state.message='已复制，可到网易云文字迁移粘贴';}catch(_){state.error='复制失败，可手动复制或下载 TXT';}render();}),button('下载 TXT',()=>download(group)));
        const label=node('label','','list-field'),check=node('input');check.type='checkbox';check.checked=Boolean(group.accepted);check.disabled=Boolean(group.busy||group.requestId);
        check.addEventListener('change',()=>{group.accepted=check.checked;render();});label.append(check,document.createTextNode(' 我已核对，确认新建歌单并接受默认可见性（可能公开）'));section.append(label);
        section.append(button('批量迁移 '+groupLabel(group),()=>submit(group),state.busy||group.busy||!group.accepted||Boolean(group.requestId)),
          button('查询已有迁移进度',()=>query(group),state.busy||group.busy));
        if(group.job)section.append(node('p',group.job.message||'已读取任务状态；受理不代表全部匹配成功','playlist-help'));
        if(group.job?.details?.length)section.append(node('p',group.job.details.join('；'),'playlist-help'));
        if(group.job){const link=node('a','到网易云核对迁移歌单 ↗');link.target='_blank';link.rel='noopener noreferrer';
          link.href=/^[1-9]\d*$/.test(String(group.job.playlistId||''))?'https://music.163.com/#/playlist?id='+group.job.playlistId:'https://music.163.com/#/my/m/music/playlist';section.append(link);}
        if(group.requestId&&!group.job)section.append(node('p','提交记录已保存，结果未确认时请查询进度，勿重复创建','playlist-help'));
        if(group.error)section.append(node('p',group.error,'status error'));box.append(section);
      }
      if(state.message)box.append(node('p',state.message,'playlist-help'));if(state.error)box.append(node('p',state.error,'status error'));
    }
    async function load(){
      try{state.cache=await library.get();owner=state.cache.identity?.id||'';
        if(!owner)throw Error('请先登录 RYM 并刷新页面');
        unsubscribe=library.subscribe(value=>{if(!alive())return;if(value.identity?.id!==owner){stop=true;state.error='RYM 账号已变化，请重新打开面板';state.groups=[];}
          else if(!state.busy){
            if(value.printMode&&(state.cache?.filter!==value.filter||state.cache?.snapshot?.at!==value.snapshot?.at)){
              state.entries=[];state.groups=[];state.failures=[];state.excluded=[];state.progress=0;state.blocked=null;songs?.dispose();songs=null;
            }
            state.cache=value;
          }render();});
      }catch(e){state.error=e.message;}render();
    }
    return {element:box,state,load,render,generate,submit,query,dispose(){disposed=true;stop=true;unsubscribe?.();songs?.dispose();}};
  }
  const api={groups,createView};if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.NERatingText=api;
})();
