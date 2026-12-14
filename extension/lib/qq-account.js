'use strict';
(() => {
  const origins = ['https://u.y.qq.com/*', 'https://y.qq.com/*', 'http://u.y.qq.com/*', 'http://y.qq.com/*', 'https://qq.com/*', 'http://qq.com/*'];
  const endpoint = 'https://u.y.qq.com/cgi-bin/musicu.fcg?ease_qq_account=1';
  const musicMid=value=>typeof value==='string'&&/^[A-Za-z0-9]{5,40}$/.test(value);
  const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d{0,19}$/.test(String(value));
  const number = value => id(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  const token = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(value);
  const clean = value => String(value ?? '').replace(/<[^>]*>/g, '').slice(0,200);
  const gtk = value => { let h=5381; for (const c of value) h=((h<<5)+h+c.charCodeAt(0))|0; return h&0x7fffffff; };
  function create({ browser = chrome, request = fetch, metadata, now = Date.now } = {}) {
    const store = browser.storage.local, active = new Map();
    let rpcTail = Promise.resolve(), writes = Promise.resolve(), lastAt = -Infinity, lastWrite = -Infinity;
    const lastMethod = new Map();
    const cookieNames=['uin','qm_keyst','qqmusic_key','wxuin','wxmusickey','login_type','euin','musicid','musickey','qqmusic_uin','p_uin'];
    async function readCookies(){
      const jar={},rank={},domains=new Set(),otherNames=new Set();let errors=0;const counts={seen:0,known:0,expired:0,foreignPartition:0};
      const urls=['https://y.qq.com/','https://u.y.qq.com/','https://y.qq.com/n/ryqq_v2/profile/like/song','https://y.qq.com/n/ryqq/profile','https://u.y.qq.com/cgi-bin/musicu.fcg'];
      const lists=await Promise.allSettled(urls.map(async url=>browser.cookies.getAll({url})));
      for(const [index,url] of urls.entries()){
        if(lists[index].status==='rejected'){errors++;continue;}
        const list=lists[index].value;
        for(const c of list){
          const domain=String(c.domain||'').replace(/^\./,'');
          counts.seen++;
          if(['y.qq.com','u.y.qq.com','qq.com'].includes(domain)&&!cookieNames.includes(c.name)&&/^[A-Za-z_]{2,40}$/.test(c.name))otherNames.add(c.name);
          if(!cookieNames.includes(c.name)||!['y.qq.com','u.y.qq.com','qq.com'].includes(domain)||!c.value)continue;
          counts.known++;
          // Only the QQ website's own top-level partition is eligible; never import third-party partitions.
          if(c.partitionKey&&!['https://qq.com','https://y.qq.com'].includes(c.partitionKey.topLevelSite)){counts.foreignPartition++;continue;}
          if(c.expirationDate&&c.expirationDate<=now()/1000){counts.expired++;continue;}
          const path=c.path||'/';if(!new URL(url).pathname.startsWith(path))continue;
          domains.add(domain);const priority=(domain==='u.y.qq.com'?3:domain==='y.qq.com'?2:1)*100+Math.min(80,(c.path||'/').length);
          if(!jar[c.name]||priority>(rank[c.name]||0)){jar[c.name]=c.value;rank[c.name]=priority;}
        }
      }
      if(errors===urls.length)throw Error('无法读取 QQ 站点 Cookie，请检查扩展的两个 QQ 站点访问权限');
      return {jar,domains:[...domains],counts,otherNames:[...otherNames]};
    }
    function chooseCredential(jar){
      const unified=jar.musicid&&jar.musickey;
      const key=unified?jar.musickey:jar.qm_keyst||jar.qqmusic_key||jar.wxmusickey||'';
      const wx=key.startsWith('W_X')||(!key.startsWith('Q_')&&jar.login_type==='2');
      const uin=String(unified?jar.musicid:wx?jar.wxuin||jar.uin||jar.p_uin||jar.qqmusic_uin||'':jar.uin||jar.p_uin||jar.qqmusic_uin||'').replace(/^o0*/,'');
      return {uin,key,wx};
    }
    async function diagnostic(){
      const permissions=await browser.permissions.contains({origins});
      if(!permissions)return {ok:true,diagnostic:{permissions:false,present:[],domains:[]}};
      const {jar,domains,counts,otherNames}=await readCookies(),picked=chooseCredential(jar);
      return {ok:true,diagnostic:{permissions:true,present:cookieNames.filter(name=>Boolean(jar[name])),domains,counts,otherNames,
        hasAccountId:id(picked.uin),hasMusicKey:Boolean(picked.key),
        disconnected:Boolean((await store.get('qq_disconnected')).qq_disconnected)}};
    }
    async function credential() {
      if (!await browser.permissions.contains({origins})) throw Error('请在扩展弹窗启用 QQ 登录权限');
      if ((await store.get('qq_disconnected')).qq_disconnected) throw Error('QQ 账号已断开，请点击连接账号');
      const {jar}=await readCookies(),{uin,key,wx}=chooseCredential(jar);
      if (!id(uin) || !key || /[\r\n;]/.test(key)) throw Error('尚未取得 QQ 音乐登录态，请在同一浏览器的 QQ 官网完成登录后重新检测');
      return {uin,key,euin:jar.euin||'',loginType:wx?1:2,
        cookie:'uin='+uin+'; qm_keyst='+key+'; qqmusic_key='+key
          +(jar.musicid&&jar.musickey?'; musicid='+uin+'; musickey='+key:'')
          +(wx?'; wxuin='+uin+'; wxmusickey='+key:'')};
    }
    async function rpc(module, method, param, auth, write = false) {
      // Hearts and follows can return an acknowledgement without a data object.
      const heart=write && module==='music.musicasset.PlaylistDetailWrite' && param.dirId===201;
      const ackOnly=heart || module==='Concern.ConcernSystemServer';
      const run = rpcTail.then(async () => {
        // DNR rule 9102 is shared. Stay serial, space repeated calls and leave time
        // for writes to propagate, without charging each distinct read another 650 ms.
        const earliest=Math.max(lastAt+150,lastWrite+650,(lastMethod.get(method)??-Infinity)+650);
        const gap=earliest-now();
        if(gap>0)await new Promise(resolve=>setTimeout(resolve,gap));
        const boundary=await credential();
        if(boundary.uin!==auth.uin||boundary.key!==auth.key)throw Error('QQ 登录态已变化，请重新检测账号后操作');
        const target=endpoint;
        const rule = { id:9102, priority:2, action:{type:'modifyHeaders',requestHeaders:[
          {header:'cookie',operation:'set',value:auth.cookie},
          {header:'referer',operation:'set',value:'https://y.qq.com/'},
          {header:'origin',operation:'set',value:'https://y.qq.com'},
        ]},condition:{urlFilter:'|'+target,initiatorDomains:[browser.runtime.id],resourceTypes:['xmlhttprequest']} };
        try {
          await browser.declarativeNetRequest.updateSessionRules({removeRuleIds:[9102],addRules:[rule]});
          const desktop=method==='DoSearchForQQMusicDesktop';
          const comm = {ct:desktop?19:20,cv:desktop?2201:4747474,uin:auth.uin,authst:auth.key,g_tk:gtk(auth.key),
            g_tk_new_20200303:gtk(auth.key),...(desktop?{}:{platform:'yqq.json'}),format:'json',tmeLoginType:auth.loginType};
          lastAt=now();lastMethod.set(method,lastAt);
          if(write)lastWrite=lastAt;
          const res = await request(target,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000),
            method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({comm,req_0:{module,method,param}})});
          if(!res.ok) {
            const stage=method==='GetFollowSingerList'?'读取关注状态':method==='GetLoginUserInfo'?'验证账号':method==='cgi_concern_user_v2'?(param?.opertype===0?'提交关注':'提交取消关注'):'请求';
            throw Error('QQ '+stage+'失败（HTTP '+res.status+'）');
          }
          const json=await res.json(), part=json.req_0;
          if(desktop&&Number(part?.data?.meta?.is_filter)<0)throw Error('QQ 登录搜索受限（code '+part.code+'，filter '+part.data.meta.is_filter+'），请在 QQ 官网核对');
          const code=json.code||part?.code||part?.data?.code||(heart && part?.data?.retCode);
          if(json.code!==0 || part?.code!==0 || code) {
            const numeric=/^-?[1-9]\d{0,9}$/.test(String(code));
            throw Object.assign(Error('QQ 接口拒绝请求（code '+(numeric?code:'未知')+'）'),{rejected:numeric});
          }
          if(!ackOnly&&(!part.data || typeof part.data!=='object'))throw Error('QQ 接口未返回有效数据');
          return part.data || {};
        } catch(error) {
          // Never include response bodies, request arguments, or cookie values in messages.
          const known=/^(QQ |QQ请求|QQ接口|QQ业务)/.test(error.message||'');
          const message=known?error.message:'QQ 网络请求失败或响应异常';
          throw Object.assign(Error(message+(write?'；结果未确认，请先核对 QQ，勿重复提交':'')),
            {rejected:error.rejected===true,reason:message});
        } finally {
          await browser.declarativeNetRequest.updateSessionRules({removeRuleIds:[9102]}).catch(()=>{});
        }
      });
      rpcTail=run.catch(()=>{}); return run;
    }
    async function account(expected) {
      const auth=await credential();
      if(expected && auth.uin!==String(expected)) throw Error('QQ 账号已变化，请刷新账号后重新操作');
      const data=await rpc('music.UserInfo.userInfoServer','GetLoginUserInfo',{},auth);
      const info=data.info;
      const actual=info?.str_musicid ?? info?.musicid ?? info?.uin ?? info?.musicId;
      if(!info || !clean(info.nick||info.nickname||info.name).trim()
        || (actual!==undefined && (!id(actual)||String(actual)!==auth.uin))) throw Error('QQ 登录验证未通过，请重新在官网登录并检测');
      const fresh=await credential();
      if(fresh.uin!==auth.uin||fresh.key!==auth.key)throw Error('QQ 账号已变化，请重新检测');
      auth.euin=String(info.encryptUin||info.encrypt_uin||info.euin||auth.euin||auth.uin);
      return {auth,profile:{userId:auth.uin,nickname:clean(info.nick||info.nickname||info.name)||'QQ 音乐用户'}};
    }
    async function status() {
      try {const {profile}=await account();return {ok:true,loggedIn:true,profile};}
      catch(error){return {ok:false,loggedIn:false,profile:null,message:error.message};}
    }
    async function searchScope(){try{return (await credential()).uin;}catch(_){return 'anonymous';}}
    async function search(module,method,param){
      if(module!=='music.search.SearchCgiService'||method!=='DoSearchForQQMusicDesktop')throw Error('QQ 登录搜索类型无效');
      let auth;
      try{auth=await credential();}catch(error){
        if(/尚未取得|请在扩展弹窗启用|已断开/.test(error.message))return null;
        throw error;
      }
      return rpc(module,method,param,auth);
    }
    async function playlistsFor(auth) {
      const data=await rpc('music.musicasset.PlaylistBaseRead','GetPlaylistByUin',{uin:auth.uin},auth);
      if(!Array.isArray(data.v_playlist) || data.bFinish===false || data.bFinish===0) throw Error('QQ 歌单列表未完整返回，请重新加载');
      return data.v_playlist.filter(p=>String(p.uin)===auth.uin && number(p.dirId??p.dirid) && number(p.tid??p.id))
        .map(p=>({id:String(p.tid??p.id),dirId:Number(p.dirId??p.dirid),name:clean(p.dirName||p.name||p.title),count:Number(p.songNum||p.songnum||0)}));
    }
    async function playlists() {const {auth,profile}=await account();return {ok:true,profile,playlists:await playlistsFor(auth)};}
    async function owned(auth, dirId, playlistId) {
      const list=await playlistsFor(auth);
      const found=list.find(p=>p.dirId===Number(dirId) && p.id===String(playlistId));
      if(!found) throw Error('未确认当前 QQ 账号拥有这个歌单，请刷新后重新选择');
      return found;
    }
    async function playlistSongs(auth,target) {
      let total=1;const songs=[];
      for(let begin=0;begin<total;begin+=100) {
        const data=await rpc('music.srfDissInfo.DissInfo','CgiGetDiss',{
          disstid:Number(target.id),dirid:target.dirId,song_begin:begin,song_num:100,tag:0,userinfo:1,orderlist:1,onlysonglist:0},auth);
        if(!Array.isArray(data.songlist) || !Number.isSafeInteger(data.total_song_num)||data.total_song_num<0) throw Error('QQ 歌单曲目未完整返回');
        total=data.total_song_num;if(total>20000)throw Error('QQ 歌单超过读取上限，请在官网核对');
        songs.push(...data.songlist);
        if(!data.songlist.length&&songs.length<total)throw Error('QQ 歌单曲目读取中断');
      }
      if(songs.length!==total)throw Error('QQ 歌单曲目数量不一致');
      return songs;
    }
    async function albumFan(auth,albumMid,albumId) {
      // QQ's own album page asks IsAlbumFan for one album instead of paging the whole favourites list.
      const data=await rpc('music.musicasset.AlbumFavRead','IsAlbumFan',{uin:Number(auth.uin),v_albumMid:[albumMid]},auth);
      const fan=data.m_fan||{},raw=fan[albumMid] ?? fan[String(albumId)];
      if(raw!==true&&raw!==false&&raw!==0&&raw!==1)throw Error('QQ 专辑收藏状态未返回');
      return Boolean(raw);
    }
    const validSong = s => number(s.id) && Number.isSafeInteger(s.type) && s.type>=0;
    const writeType = t => [0,1].includes(t)?0:[5,111,112,113].includes(t)?t:1;
    async function resolveItem(item, light = false) {
      if(item?.kind==='batch'){
        if(!Array.isArray(item.mids)||!item.mids.length||item.mids.length>1000)throw Error('批量录入需要 1–1000 首歌曲');
        const songs=[];for(const mid of [...new Set(item.mids)])songs.push(await metadata.detailSong(mid));
        return {songs};
      }
      if(!item || !['album','song'].includes(item.kind))throw Error('请选择专辑或单曲');
      if(item.kind==='album') {
        // Favourites only need the numeric album ID; playlist import needs every track.
        if(light){const album=await metadata.albumBasic(item.mid);if(!number(album.id))throw Error('QQ 专辑 ID 无效');return {albumId:album.id};}
        const album=await metadata.album(item.mid);if(!number(album.id))throw Error('QQ 专辑 ID 无效');return {albumId:album.id,songs:album.songs};
      }
      return {songs:[await metadata.detailSong(item.mid)]};
    }
    async function favouriteTarget(auth,body) {
      if(!['song','album'].includes(body?.kind))throw Error('请选择专辑或单曲');
      const item=await resolveItem(body,true);
      if(body.kind==='album')return {
        read:()=>albumFan(auth,body.mid,item.albumId),
        async write(wanted){
          const data=await rpc('music.musicasset.AlbumFavWrite',wanted?'FavAlbum':'CancelFavAlbum',{v_albumId:[item.albumId]},auth,true);
          if(data.result!==0 || !Array.isArray(data.v_failedAlbumId) || data.v_failedAlbumId.length)throw Error('QQ 未确认专辑收藏操作');
        }
      };
      const song=item.songs[0];
      if(!validSong(song))throw Error('QQ 单曲数据无效');
      const songId=number(song.id);
      return {
        async read(){
          const data=await rpc('music.musicasset.SongFavRead','IsSongFanById',{v_songId:[songId]},auth);
          const saved=data.m_fan?.[songId];
          if(![true,false,0,1].includes(saved))throw Error('QQ 单曲收藏状态未返回');
          return Boolean(saved);
        },
        async write(wanted){
          // Match the web player's heart action. Regular playlist imports have a different payload.
          await rpc('music.musicasset.PlaylistDetailWrite',wanted?'AddSonglist':'DelSonglist',{
            dirId:201,v_songInfo:[{songId,songType:song.type}]},auth,true);
        }
      };
    }
    async function favouriteState(body) {
      // A panel timeout can precede completion of a queued write. Never unlock on a pre-write read.
      await writes;
      const {auth,profile}=await account(body?.userId),target=await favouriteTarget(auth,body);
      return {ok:true,profile,collected:await target.read()};
    }
    async function setFavourite(body,{auth,profile,start}) {
      const wanted=body.collected;
      if(typeof wanted!=='boolean')throw Error('请选择收藏或取消收藏');
      const target=await favouriteTarget(auth,body);
      const success={ok:true,collected:wanted,verified:true,profile};
      if(await target.read()===wanted)return success;
      await start();
      let refusal;
      try{await target.write(wanted);}
      catch(error){
        if(!error.rejected)throw error;
        refusal=error.reason;
      }
      // A nonzero reply (including 80105) alone does not establish the actual state.
      let collected;
      try{collected=await target.read();}
      catch(error){throw Error((refusal||'QQ 收藏已提交')+'，核对失败：'+error.message+'。请先核对收藏状态');}
      if(collected===wanted)return success;
      if(refusal)return {ok:false,uncertain:false,verified:true,collected,profile,requestId:body.requestId,
        message:refusal+'，已核对，当前'+(collected?'仍为已收藏':'未收藏')+'。可在 QQ 网页查看'};
      throw Error('QQ 收藏状态尚未同步，请先核对收藏状态');
    }
    async function followList(auth, targets) {
      const found=new Set();let total,offset=0;
      for(let page=0;page<50;page++){
        const data=await rpc('music.concern.RelationList','GetFollowSingerList',{HostUin:auth.euin,From:offset,Size:100},auth);
        const count=/^\d+$/.test(String(data.Total))?Number(data.Total):NaN,previousSize=found.size;
        if(!Array.isArray(data.List)||!Number.isSafeInteger(count)||count<0||count>5000
          ||![0,1,false,true].includes(data.HasMore)
          ||(data.LockFlag!==undefined&&![0,false,'0'].includes(data.LockFlag)))throw Error('QQ 关注列表不可核对，请在官网查看');
        if(total===undefined)total=count;
        if(count!==total)throw Error('QQ 关注列表已变化，请刷新后重试');
        for(const item of data.List){
          const mid=item.MID;
          if(!musicMid(mid))throw Error('QQ 关注列表条目不完整');
          found.add(mid);
        }
        if(targets.every(mid=>found.has(mid)))return found;
        if(!data.HasMore){if(found.size!==total)throw Error('QQ 关注列表数量不一致');return found;}
        if(found.size>total)throw Error('QQ 关注列表数量不一致');
        if(found.size===previousSize)throw Error('QQ 关注列表分页中断');
        offset+=data.List.length;
      }
      throw Error('QQ 关注列表超过读取上限');
    }
    async function followState(body){
      const mids=body?.mids||[body?.mid];
      if(!Array.isArray(mids)||!mids.length||mids.length>15||mids.some(mid=>!musicMid(mid)))throw Error('QQ 艺人 MID 无效');
      const {auth,profile}=await account(body?.userId),found=await followList(auth,mids);
      return {ok:true,profile,states:Object.fromEntries(mids.map(mid=>[mid,found.has(mid)]))};
    }
    function mutation(body,kind,action) {
      if(!id(body?.userId))return Promise.reject(Error('请先检测 QQ 账号，再执行操作'));
      if(!token(body?.requestId))return Promise.reject(Error('操作标识无效，请重新打开操作面板'));
      const signature=JSON.stringify([kind,body]);
      if(active.has(body.requestId)){
        const pending=active.get(body.requestId);
        if(pending.signature!==signature)return Promise.reject(Error('同一操作标识不能用于不同请求'));
        return pending.run;
      }
      const run=writes.then(async()=>{
        const {auth,profile}=await account(body.userId);
        const key='qq_write_v1:'+body.requestId,spec=JSON.stringify([kind,auth.uin,body]);
        let job=(await store.get(key))[key];
        if(job){if(job.spec!==spec)throw Error('操作标识已用于其他请求');return job.result||{ok:false,uncertain:true,requestId:body.requestId,message:'该操作已提交但结果未确认，请先核对 QQ，不会自动重复写入'};}
        const save=async result=>{job={spec,userId:auth.uin,kind,at:now(),result};await store.set({[key]:job});};
        const start=async()=>save({ok:false,uncertain:true,requestId:body.requestId,message:'请求已提交，结果待核对'});
        try {const result=await action({auth,profile,start,save});if(job)await save(result);return result;}
        catch(error){const result={ok:false,uncertain:Boolean(job),requestId:body.requestId,message:error.message};if(job)await save(result);return result;}
      });
      writes=run.catch(()=>{});active.set(body.requestId,{run,signature});run.finally(()=>active.delete(body.requestId)).catch(()=>{});return run;
    }
    async function addResolved(auth,target,songs,start) {
      if(!songs.length || songs.length>2000 || songs.some(s=>!validSong(s)))throw Error('QQ 曲目数据无效或超过 2000 首');
      const initial=await playlistSongs(auth,target),existing=new Set(initial.map(s=>String(s.id)));
      const unique=[...new Map(songs.map(s=>[String(s.id),s])).values()];
      const remaining=unique.filter(s=>!existing.has(String(s.id)));
      if(!remaining.length)return {ok:true,verified:true,added:0,skipped:unique.length,message:'所选歌曲已全部存在于歌单'};
      await start();
      for(let i=0;i<remaining.length;i+=50){
        await account(auth.uin);
        const data=await rpc('music.musicasset.PlaylistDetailWrite','AddSonglist',{
          dirId:target.dirId,tid:Number(target.id),bFmtUtf8:true,
          v_songInfo:remaining.slice(i,i+50).map(s=>({songId:s.id,songType:writeType(s.type)}))},auth,true);
        if(data.retCode!==0)throw Error('QQ 未确认本批曲目录入，请先在官网核对');
      }
      const after=await playlistSongs(auth,target),ids=new Set(after.map(s=>String(s.id)));
      const found=unique.filter(s=>ids.has(String(s.id))).length;
      if(found!==unique.length)throw Error('QQ 录入后的曲目核对未通过（'+found+'/'+unique.length+'），请先在官网核对');
      return {ok:true,verified:true,added:remaining.length,skipped:unique.length-remaining.length,playlistId:target.id,message:'已核对录入 '+remaining.length+' 首，原有 '+(unique.length-remaining.length)+' 首'};
    }
    async function handle(pathname,options={}) {
      try {
        const path=new URL(pathname,'https://qq.local').pathname,body=options.body||{},post=options.method==='POST';
        if(path==='/login/status' && !post)return status();
        if(path==='/login/diagnostic'&&!post)return diagnostic();
        if(path==='/login/connect'&&post){await store.set({qq_disconnected:false});return status();}
        if(path==='/login/disconnect'&&post){await store.set({qq_disconnected:true});await browser.declarativeNetRequest.updateSessionRules({removeRuleIds:[9102]});return {ok:true,loggedIn:false};}
        if(path==='/login/open'&&post){
          await store.set({qq_disconnected:false});
          const tabs=browser.tabs.query?await browser.tabs.query({url:['https://y.qq.com/*']}):[];
          const tab=tabs.find(t=>{try{return new URL(t.url).origin==='https://y.qq.com'&&Boolean(t.incognito)===Boolean(browser.extension?.inIncognitoContext);}catch(_){return false;}});
          if(tab&&browser.tabs.update)await browser.tabs.update(tab.id,{active:true});
          else await browser.tabs.create({url:'https://y.qq.com/n/ryqq_v2/profile'});
          return {ok:true,message:'已打开 QQ 官网，请完成登录'};
        }
        if(path==='/playlists'&&!post)return await playlists();
        if(path==='/follow/status'&&post)return await followState(body);
        if(path==='/follow/set'&&post)return await mutation(body,'follow',async({auth,profile,start})=>{
          if(!musicMid(body.mid)||typeof body.followed!=='boolean')throw Error('请选择有效艺人和关注操作');
          const before=(await followList(auth,[body.mid])).has(body.mid);
          if(before===body.followed)return {ok:true,verified:true,followed:before,profile};
          await start();
          // QQ's own artist page sends opertype 0 to follow and 1 to unfollow.
          await rpc('Concern.ConcernSystemServer','cgi_concern_user_v2',{
            opertype:body.followed?0:1,source:0,userinfo:{usertype:1,userid:body.mid},encrypt_singerid:1},auth,true);
          let after;
          try{after=(await followList(auth,[body.mid])).has(body.mid);}
          catch(error){throw Error('QQ 关注已提交，核对状态失败：'+error.message+'；请先在官网查看');}
          if(after!==body.followed)throw Error('QQ 关注状态核对未通过，请先在官网查看');
          return {ok:true,verified:true,followed:after,profile};
        });
        if(path==='/favourite/status'&&post)return await favouriteState(body);
        if(path==='/favourite/set'&&post)return await mutation(body,'favourite',context=>setFavourite(body,context));
        if(path==='/playlist/create'&&post)return await mutation(body,'create',async({auth,start})=>{
          const name=String(body.name||'').trim();if(!name||name.length>120)throw Error('歌单名需为 1–120 个字符');
          if(body.confirmVisibility!==true)throw Error('请先确认新歌单使用 QQ 默认可见性');
          await start();const data=await rpc('music.musicasset.PlaylistBaseWrite','AddPlaylist',{dirName:name},auth,true);
          if(data.retCode!==0 || !number(data.result?.tid)||!number(data.result?.dirId))throw Error('QQ 未返回可确认的新歌单');
          const playlist=await owned(auth,data.result.dirId,data.result.tid);
          return {ok:true,verified:true,playlist,message:'已创建并核对歌单：'+playlist.name};
        });
        if(path==='/playlist/add'&&post)return await mutation(body,'add',async({auth,start})=>{
          const target=await owned(auth,body.dirId,body.playlistId),item=await resolveItem(body);
          return addResolved(auth,target,item.songs,start);
        });
        throw Error('QQ 账号操作不支持此请求');
      }catch(error){return {ok:false,message:error.message||'QQ 账号操作失败'};}
    }
    return {handle,status,search,searchScope};
  }
  globalThis.QQAccount=Object.freeze({create,origins});
})();
