const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../extension/lib/qqmusic.js');
const browser={permissions:{contains:async()=>true}};
const wrap=data=>({ok:true,json:async()=>({code:0,req_0:{code:0,data}})});
function fixture(){
  let time=10000;const state={calls:[],invalid:null,subCode:0};
  const client=QQMusic.create({browser,now:()=>time+=1000,request:async(url,init)=>{
    assert.equal(init.credentials,'omit');const q=JSON.parse(init.body).req_0;state.calls.push(q);
    if(q.method==='GetAlbumDetail')return wrap({basicInfo:{albumID:20612,albumName:'Album'}});
    if(q.method==='get_song_detail_yqq')return wrap({track_info:{id:102,mid:'track01',name:'Song'}});
    if(state.invalid)return wrap(state.invalid);
    return wrap({SubCode:state.subCode,CommentList:{Total:3,HasMore:q.param.PageNum===0?1:0,Comments:[{
      CmId:'99999999999999999999-'+q.param.PageNum,SeqNo:'cursor-'+q.param.PageNum,Nick:'<img src=x>',Content:'<script>alert(1)</script>\n中文',
      PubTime:1700000000,PraiseNum:12,RepliedComments:[{Nick:'Reply',Content:'literal <b>text</b>'}]}]}});
  }});
  return {client,state,advance:()=>time+=61000};
}
test('QQ album/song comments use confirmed IDs, proper business type, text fields and cursor pagination',async()=>{
  const {client,state}=fixture();const first=await client.comments('album','album01');
  assert.equal(first.items[0].id,'99999999999999999999-0');assert.equal(first.items[0].content,'<script>alert(1)</script>\n中文');
  assert.equal(first.items[0].time,1700000000000);assert.equal(first.items[0].replies[0].content,'literal <b>text</b>');
  const second=await client.comments('album','album01',{page:first.nextPage,cursor:first.nextCursor});
  assert.equal(second.more,false);assert.equal(state.calls[1].param.BizType,2);assert.equal(state.calls[1].param.BizId,'20612');
  assert.equal(state.calls[2].param.PageNum,1);assert.equal(state.calls[2].param.LastCommentSeqNo,'cursor-0');
  await client.comments('song','track01',{sort:'hot'});
  assert.equal(state.calls.at(-1).param.BizType,1);assert.equal(state.calls.at(-1).param.BizId,'102');
  assert.equal(state.calls.at(-1).method,'GetHotCommentList');assert.equal(state.calls.at(-1).param.HotType,1);
  assert.ok(!state.calls.some(c=>c.method==='GetAlbumSongList'));
});
test('QQ comment cache coalesces requests, expires and supports explicit refresh',async()=>{
  const {client,state,advance}=fixture();
  await Promise.all([client.comments('album','album01'),client.comments('album','album01')]);assert.equal(state.calls.length,2);
  await client.comments('album','album01');assert.equal(state.calls.length,2);
  await client.comments('album','album01',{refresh:true});assert.equal(state.calls.length,3);
  advance();await client.comments('album','album01');assert.equal(state.calls.length,4);
});
test('QQ comment restrictions, malformed data and non-advancing cursors are errors rather than empty success',async()=>{
  for(const invalid of [{SubCode:1000},{SubCode:0},
    {SubCode:0,CommentList:{Total:1,HasMore:1,Comments:[]}},
    {SubCode:0,CommentList:{Total:1,HasMore:0,Comments:[{CmId:'1'}]}}]){
    const {client,state}=fixture();state.invalid=invalid;assert.equal((await client.handle('/comments?kind=album&mid=album01')).ok,false);
  }
  const {client,state}=fixture();state.invalid={SubCode:0,CommentList:{Total:0,HasMore:0,Comments:[]}};
  assert.deepEqual((await client.comments('album','album01')).items,[]);
});
test('QQ invalid comment targets, page and cursor fail before any request',async()=>{
  const {client,state}=fixture();
  for(const [kind,mid,options]of [['artist','artist01',{}],['album','../bad',{}],['album','album01',{page:0}],
    ['album','album01',{page:501}],['song','track01',{cursor:'\nCookie:'}],['song','track01',{sort:'other'}]])
    await assert.rejects(()=>client.comments(kind,mid,options));
  assert.equal(state.calls.length,0);
});

test('QQ album comments can page by PageNum when the live service returns empty SeqNo',async()=>{
  const {client,state}=fixture();state.invalid={SubCode:0,CommentList:{Total:100,HasMore:1,NextOffset:0,Comments:[{CmId:'1',SeqNo:'',Nick:'A',Content:'Text'}]}};
  const first=await client.comments('album','album01');assert.equal(first.nextCursor,'');assert.equal(first.nextPage,2);
  await client.comments('album','album01',{page:first.nextPage,cursor:first.nextCursor});
  assert.equal(state.calls.at(-1).param.PageNum,1);
});
