const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../extension/lib/qq-account.js');
test('QQ login explicitly requests parent-domain and non-Secure cookie permissions as optional scopes',()=>{
  const manifest=require('../extension/manifest.json');
  for(const scope of ['http://qq.com/*','https://qq.com/*','http://y.qq.com/*','https://y.qq.com/*']){
    assert.ok(QQAccount.origins.includes(scope));assert.ok(manifest.optional_host_permissions.includes(scope));
    assert.ok(!manifest.host_permissions.includes(scope));
  }
});
function fixture(options={}){
  const state={user:'123',key:'test-music-key',saved:false,songs:new Set([101]),followed:new Set(),data:{},calls:[],rules:[],tabs:[],...options};
  const metadata={albumBasic:async()=>{state.albumBasicCalls=(state.albumBasicCalls||0)+1;return {id:42};},
    album:async()=>{state.albumCalls=(state.albumCalls||0)+1;return {id:42,songs:state.albumSongs||[{id:101,type:0},{id:102,type:0}]}},detailSong:async()=>({id:102,type:state.songType??0})};
  const browser={runtime:{id:'fixtureextension'},permissions:{contains:async()=>!state.denied},
    storage:{local:{get:async k=>({[k]:state.data[k]}),set:async v=>Object.assign(state.data,v)}},
    cookies:{getAll:async()=>state.cookies||[{name:'uin',value:state.user,domain:'.y.qq.com',path:'/'},{name:'qm_keyst',value:state.key,domain:'.y.qq.com',path:'/'}]},
    declarativeNetRequest:{updateSessionRules:async r=>state.rules.push(r)},tabs:{create:async v=>state.tabs.push(v)}};
  let time=10000;
  const request=async(url,init)=>{
    const {comm,req_0:req}=JSON.parse(init.body);state.calls.push(req);
    assert.equal(url,'https://u.y.qq.com/cgi-bin/musicu.fcg?ease_qq_account=1');
    assert.equal(init.credentials,'omit');assert.equal(comm.uin,state.user);assert.equal(init.method,'POST');
    let data;
    if(req.method==='GetLoginUserInfo')data=state.badProfile?{info:{}}:{info:{nick:'Fixture User'}};
    else if(req.method==='GetFollowSingerList'){
      assert.equal(req.module,'music.concern.RelationList');assert.equal(req.param.HostUin,state.euin||state.user);
      if(state.followReadHTTP||state.failFollowVerify&&state.calls.some(c=>c.method==='cgi_concern_user_v2'))return {ok:false,status:state.followReadHTTP||500};
      const size=state.followPageSize||100,from=req.param.From,list=[...state.followed].slice(from,from+size);
      data=state.followResponse||{Total:state.badFollowList?1:state.followed.size,List:state.badFollowList?[]:list.map(MID=>({MID})),HasMore:from+list.length<state.followed.size,LockFlag:0};
    }
    else if(req.method==='cgi_concern_user_v2'){
      assert.equal(req.module,'Concern.ConcernSystemServer');assert.equal(req.param.source,0);assert.equal(req.param.encrypt_singerid,1);
      assert.equal(req.param.userinfo.usertype,1);assert.ok([0,1].includes(req.param.opertype));
      if(state.followWriteHTTP)return {ok:false,status:state.followWriteHTTP};
      if(!state.ignoreFollow){if(req.param.opertype===0)state.followed.add(req.param.userinfo.userid);else state.followed.delete(req.param.userinfo.userid);}
      if(state.failFollow)throw Error('private cookie must not leak');
      data={};
    }
    else if(req.method==='DoSearchForQQMusicDesktop'){
      assert.equal(comm.ct,19);assert.equal(comm.cv,2201);assert.equal(comm.authst,state.key);
      data={meta:{is_filter:state.searchFilter||0},body:{album:{list:[]}}};
    }
    else if(req.method==='GetPlaylistByUin')data={bFinish:true,v_playlist:[{tid:99,dirId:7,dirName:'Finds',uin:state.foreign?'999':state.user,songNum:state.songs.size}]};
    else if(req.method==='CgiGetDiss')data={songlist:[...state.songs].slice(req.param.song_begin,req.param.song_begin+req.param.song_num).map(id=>({id})),total_song_num:state.songs.size};
    else if(req.method==='IsAlbumFan'){assert.equal(req.module,'music.musicasset.AlbumFavRead');assert.deepEqual(req.param.v_albumMid,['album01']);assert.equal(String(req.param.uin),'123');data={m_fan:{album01:state.saved}};}
    else if(req.method==='FavAlbum'||req.method==='CancelFavAlbum'){state.saved=req.method==='FavAlbum';if(state.failWrite)throw Error('network secret must not be returned');data={result:0,v_failedAlbumId:[]};}
    else if(req.method==='IsSongFanById'){
      if(state.failHeartVerify&&state.calls.some(c=>c.method==='AddSonglist'))return {ok:false,status:503};
      data={m_fan:{102:state.songs.has(102)}};
    }
    else if(req.method==='AddSonglist'||req.method==='DelSonglist'){
      if(!state.ignoreHeart)for(const s of req.param.v_songInfo){if(req.method==='AddSonglist')state.songs.add(s.songId);else state.songs.delete(s.songId);}
      if(state.heartReply)return {ok:true,json:async()=>state.heartReply};
      if(state.failWrite)throw Error('network secret must not be returned');data={retCode:0};
    }else if(req.method==='AddPlaylist'){if(state.failWrite)throw Error('network');data={retCode:0,result:{tid:99,dirId:7}};}
    else throw Error('Unhandled '+req.method);
    return {ok:true,json:async()=>({code:0,req_0:{code:0,data}})};
  };
  const make=()=>QQAccount.create({browser,metadata,request,now:()=>time+=1000});
  return {state,client:make(),make,browser};
}
const body=(extra={})=>({userId:'123',kind:'album',mid:'album01',requestId:'test-request-00001',...extra});
const post=(client,path,b)=>client.handle(path,{method:'POST',body:b});
test('QQ validates server login, exposes only public account and disconnect survives client restart',async()=>{
  const {client,state,make}=fixture();const r=await client.status();
  assert.equal(r.loggedIn,true);assert.equal(r.profile.userId,'123');assert.ok(!JSON.stringify(r).includes(state.key));
  await post(client,'/login/disconnect',{});assert.equal((await make().status()).loggedIn,false);
  assert.equal((await post(client,'/login/connect',{})).loggedIn,true);
  state.badProfile=true;assert.equal((await client.status()).loggedIn,false);
  for(const rule of state.rules.filter(r=>r.addRules)){
    const cond=rule.addRules[0].condition;assert.ok(cond.urlFilter.endsWith('?ease_qq_account=1'));assert.deepEqual(cond.initiatorDomains,['fixtureextension']);
  }
  assert.ok(!state.rules.at(-1).addRules);
});

test('QQ follows and unfollows artists with remote verification, exact protected scope and no replay',async()=>{
  const {client,state,make}=fixture(),spec={userId:'123',mid:'artist01',followed:true,requestId:'follow-test-00001'};
  const [a,b]=await Promise.all([post(client,'/follow/set',spec),post(client,'/follow/set',spec)]);
  assert.equal(a.ok,true);assert.equal(a.verified,true);assert.deepEqual(a,b);assert.equal(a.followed,true);
  await post(make(),'/follow/set',spec);assert.equal(state.calls.filter(c=>c.method==='cgi_concern_user_v2').length,1);
  const status=await post(client,'/follow/status',{mids:['artist01','artist02'],userId:'123'});
  assert.deepEqual(status.states,{artist01:true,artist02:false});
  const removed=await post(client,'/follow/set',{...spec,followed:false,requestId:'follow-test-00002'});
  assert.equal(removed.ok,true);assert.equal(removed.followed,false);assert.equal(state.followed.size,0);
  const rules=state.rules.filter(r=>r.addRules);
  assert.ok(rules.length);for(const r of rules){const c=r.addRules[0].condition;assert.ok(c.urlFilter.endsWith('?ease_qq_account=1'));assert.deepEqual(c.initiatorDomains,['fixtureextension']);}
  assert.ok(!JSON.stringify(status).includes(state.key));assert.ok(!state.rules.at(-1).addRules);
});

test('QQ follow rejects malformed lists, unverified success, changed account, invalid MID and unknown replay',async()=>{
  for(const options of [{badFollowList:true},{ignoreFollow:true},{failFollow:true}]){
    const {client,state,make}=fixture(options),spec={userId:'123',mid:'artist01',followed:true,requestId:'follow-error-0001'};
    const r=await post(client,'/follow/set',spec);assert.equal(r.ok,false);
    assert.ok(!JSON.stringify(r).includes(state.key));
    await post(make(),'/follow/set',spec);assert.ok(state.calls.filter(c=>c.method==='cgi_concern_user_v2').length<=1);
  }
  const {client,state,browser}=fixture();
  assert.equal((await post(client,'/follow/set',{userId:'999',mid:'artist01',followed:true,requestId:'follow-error-0002'})).ok,false);
  assert.equal((await post(client,'/follow/status',{mid:'../bad'})).ok,false);
  // Follow writes use the musicu endpoint only; the retired c.y.qq.com scope is never required.
  browser.permissions.contains=async({origins})=>!origins.includes('https://c.y.qq.com/*');
  assert.equal((await client.status()).loggedIn,true);
  assert.equal((await post(client,'/follow/status',{mid:'artist01'})).ok,true);
  const followed=await post(client,'/follow/set',{userId:'123',mid:'artist01',followed:true,requestId:'follow-denied-001'});
  assert.equal(followed.ok,true);assert.equal(followed.followed,true);
  assert.equal(state.calls.filter(c=>c.method==='cgi_concern_user_v2').length,1);
});

test('QQ follow state traverses every page before confirming an absent artist',async()=>{
  const {client,state}=fixture({followed:new Set(Array.from({length:101},(_,i)=>'artist'+i))});
  const r=await post(client,'/follow/status',{mids:['artist100','artist404'],userId:'123'});
  assert.equal(r.ok,true);assert.deepEqual(r.states,{artist100:true,artist404:false});
  assert.equal(state.calls.filter(c=>c.method==='GetFollowSingerList').length,2);
});

test('QQ follow read failures never start a write, and errors identify their stage',async()=>{
  const {client,state}=fixture({followReadHTTP:500});
  const r=await post(client,'/follow/set',{userId:'123',mid:'artist01',followed:true,requestId:'follow-read-50001'});
  assert.equal(r.ok,false);assert.equal(r.uncertain,false);assert.match(r.message,/读取关注状态.*HTTP 500/);
  assert.equal(state.calls.filter(c=>c.method==='cgi_concern_user_v2').length,0);assert.equal(state.data['qq_write_v1:follow-read-50001'],undefined);
  const f=fixture({followWriteHTTP:500}),spec={userId:'123',mid:'artist01',followed:true,requestId:'follow-write-5001'};
  const w=await post(f.client,'/follow/set',spec);assert.equal(w.uncertain,true);assert.match(w.message,/提交关注.*HTTP 500/);
  await post(f.make(),'/follow/set',spec);assert.equal(f.state.calls.filter(c=>c.method==='cgi_concern_user_v2').length,1);
  const v=fixture({failFollowVerify:true}),verifySpec={...spec,requestId:'follow-verify-5001'};
  const pending=await post(v.client,'/follow/set',verifySpec);assert.equal(pending.uncertain,true);assert.match(pending.message,/关注已提交，核对状态失败.*读取关注状态.*HTTP 500/);
  await post(v.make(),'/follow/set',verifySpec);assert.equal(v.state.calls.filter(c=>c.method==='cgi_concern_user_v2').length,1);
});

test('QQ modern follow pagination respects actual page sizes, privacy and incomplete results',async()=>{
  const f=fixture({followPageSize:2,followed:new Set(['artist01','artist02','artist03'])});
  const r=await post(f.client,'/follow/status',{mids:['artist03','artist04']});assert.deepEqual(r.states,{artist03:true,artist04:false});
  assert.deepEqual(f.state.calls.filter(c=>c.method==='GetFollowSingerList').map(c=>c.param.From),[0,2]);
  for(const followResponse of [{Total:0,List:[],HasMore:false,LockFlag:1},{Total:2,List:[{MID:'artist01'}],HasMore:false,LockFlag:0},
    {Total:2,List:[],HasMore:true,LockFlag:0}]){
    const g=fixture({followResponse});assert.equal((await post(g.client,'/follow/status',{mid:'artist02'})).ok,false);
  }
});
test('QQ rejects missing permission, expired, sibling and partitioned cookie credentials',async()=>{
  for(const options of [{denied:true},{cookies:[{name:'uin',value:'123',domain:'.qq.com',path:'/'},{name:'qm_keyst',value:'bad',domain:'.other.qq.com',path:'/'}]},
    {cookies:[{name:'uin',value:'123',domain:'.qq.com',path:'/'},{name:'qm_keyst',value:'bad',domain:'.qq.com',path:'/',expirationDate:1}]},
    {cookies:[{name:'uin',value:'123',domain:'.qq.com',path:'/'},{name:'qm_keyst',value:'bad',domain:'.qq.com',path:'/',partitionKey:{}}]}]){
    const {client,state}=fixture(options);assert.equal((await client.status()).loggedIn,false);assert.equal(state.calls.length,0);
  }
});
test('QQ unified musicid/musickey and host-only API credentials are detected without exposing secrets',async()=>{
  const f=fixture();
  f.browser.cookies.getAll=async({url})=>url==='https://u.y.qq.com/'?[
    {name:'musicid',value:'123',domain:'u.y.qq.com',path:'/'},
    {name:'musickey',value:'test-music-key',domain:'u.y.qq.com',path:'/'}]:[];
  assert.equal((await f.client.status()).loggedIn,true);
  const d=await f.client.handle('/login/diagnostic');assert.equal(d.diagnostic.hasMusicKey,true);
  assert.deepEqual(d.diagnostic.present,['musicid','musickey']);assert.ok(!JSON.stringify(d).includes('test-music-key'));
});
test('QQ album favourites verify remote state and repeat operation IDs never write twice',async()=>{
  const {client,state}=fixture();const r=await post(client,'/favourite/set',body({collected:true}));
  assert.equal(r.ok,true);assert.equal(r.collected,true);assert.equal(r.verified,true);
  assert.equal(state.albumBasicCalls,1);assert.equal(state.albumCalls,undefined);
  // The direct per-album query replaces paging the whole favourites list, before and after the write.
  assert.equal(state.calls.filter(c=>c.method==='IsAlbumFan').length,2);
  assert.equal(state.calls.filter(c=>c.method==='CgiGetAlbumFavInfo').length,0);
  await post(client,'/favourite/set',body({collected:true}));assert.equal(state.calls.filter(c=>c.method==='FavAlbum').length,1);
  const removed=await post(client,'/favourite/set',body({collected:false,requestId:'test-request-00002'}));
  assert.equal(removed.ok,true);assert.equal(state.saved,false);
});
test('QQ playlist addition verifies ownership, skips existing songs and checks the final remote contents',async()=>{
  const {client,state}=fixture();const spec=body({playlistId:'99',dirId:7});
  const [a,b]=await Promise.all([post(client,'/playlist/add',spec),post(client,'/playlist/add',spec)]);
  assert.equal(a.ok,true);assert.deepEqual(a,b);assert.equal(a.added,1);assert.equal(a.skipped,1);
  assert.equal(state.calls.filter(c=>c.method==='AddSonglist').length,1);
  const req=state.calls.find(c=>c.method==='AddSonglist');assert.deepEqual(req.param.v_songInfo,[{songId:102,songType:0}]);
  assert.ok(state.data['qq_write_v1:'+spec.requestId]);assert.ok(!JSON.stringify(state.data).includes(state.key));
});
test('QQ foreign playlists and a switched account cannot receive writes',async()=>{
  const f=fixture({foreign:true});let r=await post(f.client,'/playlist/add',body({playlistId:'99',dirId:7}));
  assert.equal(r.ok,false);assert.equal(f.state.calls.filter(c=>c.method==='AddSonglist').length,0);
  f.state.foreign=false;f.state.user='456';r=await post(f.client,'/playlist/add',body({playlistId:'99',dirId:7}));
  assert.equal(r.ok,false);assert.equal(f.state.calls.filter(c=>c.method==='AddSonglist').length,0);
});
test('QQ uncertain writes are persisted before sending and cannot be repeated after worker restart',async()=>{
  const {client,state,make}=fixture({failWrite:true}),spec=body({playlistId:'99',dirId:7});
  const result=await post(client,'/playlist/add',spec);assert.equal(result.ok,false);assert.equal(result.uncertain,true);
  assert.ok(!result.message.includes('secret'));
  const again=await post(make(),'/playlist/add',spec);assert.equal(again.uncertain,true);
  assert.equal(state.calls.filter(c=>c.method==='AddSonglist').length,1);
});
test('QQ single-song heart uses canonical song metadata and verifies its state',async()=>{
  const {client,state}=fixture({songType:1});const r=await post(client,'/favourite/set',body({kind:'song',collected:true}));
  assert.equal(r.ok,true);assert.equal(r.collected,true);
  assert.deepEqual(state.calls.find(c=>c.method==='AddSonglist').param,{dirId:201,v_songInfo:[{songId:102,songType:1}]});
});
test('QQ 80105 reads back once, distinguishes rejected from applied and never replays after restart',async()=>{
  const spec=body({kind:'song',collected:true});
  for(const heartReply of [{code:80105},{code:0,req_0:{code:80105}},{code:0,req_0:{code:0,data:{code:80105}}},
    {code:0,req_0:{code:0,data:{retCode:80105}}}]){
    for(const ignoreHeart of [true,false]){
      const {client,state,make}=fixture({ignoreHeart,heartReply});
      const r=await post(client,'/favourite/set',spec);
      assert.equal(r.verified,true);assert.equal(r.collected,!ignoreHeart);assert.equal(r.ok,!ignoreHeart);
      if(ignoreHeart){assert.equal(r.uncertain,false);assert.match(r.message,/80105.*当前未收藏/);}
      assert.deepEqual(await post(make(),'/favourite/set',spec),r);
      assert.equal(state.calls.filter(c=>c.method==='AddSonglist').length,1);
      assert.equal(state.calls.filter(c=>c.method==='IsSongFanById').length,2);
    }
  }
});
test('QQ hearts with only an acknowledgement require confirmed state',async()=>{
  for(const ignoreHeart of [true,false]){
    const {client}=fixture({ignoreHeart,heartReply:{code:0,req_0:{code:0}}});
    const result=await post(client,'/favourite/set',body({kind:'song',collected:true}));
    assert.equal(result.ok,!ignoreHeart);
    if(ignoreHeart)assert.equal(result.uncertain,true);
  }
});
test('QQ an inconclusive 80105 retains the lock and allows read-only recovery',async()=>{
  const {client,state,make}=fixture({heartReply:{code:0,req_0:{code:80105}},failHeartVerify:true});
  const spec=body({kind:'song',collected:true});
  const r=await post(client,'/favourite/set',spec);
  assert.equal(r.ok,false);assert.equal(r.uncertain,true);assert.match(r.message,/80105.*核对失败.*503/);
  state.failHeartVerify=false;
  assert.deepEqual(await post(make(),'/favourite/set',spec),r);
  assert.equal((await post(client,'/favourite/status',spec)).collected,true);
  assert.equal(state.calls.filter(c=>c.method==='AddSonglist').length,1);
});
test('QQ manual heart verification waits for a queued write, including a lost reply',async()=>{
  const {client,state}=fixture({failWrite:true}),spec=body({kind:'song',collected:true});
  const [write,read]=await Promise.all([post(client,'/favourite/set',spec),post(client,'/favourite/status',spec)]);
  assert.equal(write.uncertain,true);assert.equal(read.collected,true);
  assert.doesNotMatch(write.message,/secret/);
  assert.equal(state.calls.filter(c=>c.method==='AddSonglist').length,1);
});
test('QQ playlist creation requires visibility confirmation and cannot be replayed',async()=>{
  const {client,state}=fixture();let r=await post(client,'/playlist/create',body({name:'New'}));
  assert.equal(r.ok,false);assert.equal(state.calls.filter(c=>c.method==='AddPlaylist').length,0);
  const spec=body({name:'New',confirmVisibility:true,requestId:'test-request-00002'});
  r=await post(client,'/playlist/create',spec);assert.equal(r.ok,true);assert.equal(r.playlist.id,'99');
  await post(client,'/playlist/create',spec);assert.equal(state.calls.filter(c=>c.method==='AddPlaylist').length,1);
});
test('QQ splits full album writes into bounded batches and validates all tracks',async()=>{
  const songs=Array.from({length:111},(_,i)=>({id:i+1,type:0}));
  const {client,state}=fixture({albumSongs:songs,songs:new Set()});
  const r=await post(client,'/playlist/add',body({playlistId:'99',dirId:7}));assert.equal(r.added,111);
  assert.deepEqual(state.calls.filter(c=>c.method==='AddSonglist').map(c=>c.param.v_songInfo.length),[50,50,11]);
});
test('QQ batch imports resolve canonical song metadata and preserve first occurrence order',async()=>{
  const {client,state}=fixture({songs:new Set()});
  const r=await post(client,'/playlist/add',body({kind:'batch',mids:['track102','track102'],playlistId:'99',dirId:7}));
  assert.equal(r.ok,true);assert.equal(r.added,1);
  assert.equal(state.calls.find(c=>c.method==='AddSonglist').param.v_songInfo.length,1);
});
test('QQ concurrent request identifiers cannot be reused for another target',async()=>{
  const {client}=fixture();
  const first=post(client,'/favourite/set',body({collected:true}));
  const second=await post(client,'/favourite/set',body({collected:false}));
  assert.equal(second.ok,false);assert.match(second.message,/同一操作/);assert.equal((await first).ok,true);
});
test('QQ account search sends its verified music credential only to the marked official endpoint',async()=>{
  const {client,state}=fixture();const r=await client.search('music.search.SearchCgiService','DoSearchForQQMusicDesktop',{query:'Los Jaivas',search_type:2});
  assert.ok(Array.isArray(r.body.album.list));assert.equal(state.calls.length,1);
  assert.equal(await client.searchScope(),'123');assert.ok(!JSON.stringify(r).includes(state.key));
  state.searchFilter=-12;await assert.rejects(()=>client.search('music.search.SearchCgiService','DoSearchForQQMusicDesktop',{}),/filter -12/);
});
