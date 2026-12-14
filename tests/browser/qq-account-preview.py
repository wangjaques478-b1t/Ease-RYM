"""Real extension/cookie/DNR/UI integration in a disposable profile; QQ network is fully mocked."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
import json, os, shutil, re

root=Path(__file__).resolve().parents[2]
with TemporaryDirectory(prefix='ease-qq-account-') as temp, sync_playwright() as p:
    ext=Path(temp)/'extension';shutil.copytree(root/'extension',ext)
    m=json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    m['host_permissions']+=['https://u.y.qq.com/*', 'https://y.qq.com/*', 'http://u.y.qq.com/*', 'http://y.qq.com/*', 'https://qq.com/*', 'http://qq.com/*','https://c.y.qq.com/*']
    (ext/'manifest.json').write_text(json.dumps(m),encoding='utf-8')
    executable=Path(os.environ['LOCALAPPDATA'])/'ms-playwright/chromium-1223/chrome-win64/chrome.exe'
    ctx=p.chromium.launch_persistent_context(str(Path(temp)/'profile'),headless=True,executable_path=str(executable),
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'],viewport={'width':1100,'height':950})
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('''async()=>{
      await chrome.storage.local.set({musicProvider:'qq'});
      for(const [name,value] of [['uin','123'],['qm_keyst','fixture-only-never-real'],['euin','encrypted123']])
        await chrome.cookies.set({url:'https://y.qq.com/',domain:'.qq.com',path:'/',name,value,secure:false});
      globalThis.fixture={saved:false,sets:{7:[101],201:[],8:[]},writes:[],searches:[],created:false,following:[],followWrites:0,commentFailure:-1};
      const song=id=>({id,mid:'track'+id,type:0,name:id===101?'First':'Second',index_album:id-100,singer:[{name:'Artist'}],album:{mid:'album01',name:'Test Album'}});
      globalThis.fetch=async(url,init)=>{
        if(!String(url).startsWith('https://u.y.qq.com/')) return new Response('{}',{status:503});
        const payload=JSON.parse(init.body),q=payload.req_0,s=fixture;let data;
        if(q.method==='DoSearchForQQMusicDesktop'){
          if(!String(url).endsWith('?ease_qq_account=1')||payload.comm.uin!=='123'||payload.comm.authst!=='fixture-only-never-real')
            throw Error('Search did not use the connected account');
          s.searches.push(q.param.query);
        }
        if(q.method==='GetLoginUserInfo')data={info:{nick:'QQ Test User'}};
        else if(q.method==='GetFollowSingerList'){
          if(s.followReadFail)return new Response('read failed',{status:500});
          data={Total:s.following.length,List:s.following.slice(q.param.From,q.param.From+q.param.Size).map(MID=>({MID})),HasMore:false,LockFlag:0};
        }
        else if(q.method==='cgi_qry_concern_num')data={map_user_num:{},map_singer_num:Object.fromEntries(q.param.vec_userinfo.map(u=>[u.userid,{user_fansnum:3544,user_follownum:0,singer_follownum:0}]))};
        else if(q.method==='cgi_concern_user_v2'){
          s.followWrites++;const mid=q.param.userinfo.userid;
          if(q.param.opertype===0)s.following=[...new Set([...s.following,mid])];else s.following=s.following.filter(m=>m!==mid);
          if(s.failFollow)throw Error('mock unknown follow');
          data={};
        }
        else if(q.method==='GetPlaylistByUin')data={bFinish:true,v_playlist:[{tid:99,dirId:7,dirName:'RYM Finds',uin:'123',songNum:s.sets[7].length},...(s.created?[{tid:100,dirId:8,dirName:'New QQ List',uin:'123',songNum:0}]:[])]};
        else if(q.method==='CgiGetDiss'){const songs=s.sets[q.param.dirid];data={songlist:songs.map(song),total_song_num:songs.length};}
        else if(q.method==='IsAlbumFan'){if(String(q.param.uin)!=='123'||q.param.v_albumMid[0]!=='album01')throw Error('IsAlbumFan used the wrong account or album');data={m_fan:{album01:s.saved}};}
        else if(q.method==='FavAlbum'||q.method==='CancelFavAlbum'){s.saved=q.method==='FavAlbum';s.writes.push(q);data={result:0,v_failedAlbumId:[]};}
        else if(q.method==='IsSongFanById'){
          if(s.blockVerify)return new Response('',{status:503});
          data={m_fan:Object.fromEntries(q.param.v_songId.map(id=>[id,s.sets[201].includes(id)]))};
        }
        else if(q.method==='AddSonglist'||q.method==='DelSonglist'){
          s.writes.push(q);const target=s.sets[q.param.dirId];
          if(s.heartMode!=='refused')for(const info of q.param.v_songInfo){
            if(q.method==='AddSonglist'&&!target.includes(info.songId))target.push(info.songId);
            else if(q.method==='DelSonglist')target.splice(target.indexOf(info.songId),1);
          }
          if(q.param.dirId===201&&s.heartMode){
            s.blockVerify=s.heartMode==='unknown';
            return Response.json({code:0,req_0:{code:80105}});
          }
          data={retCode:0};
        }
        else if(q.method==='AddPlaylist'){s.writes.push(q);s.created=true;data={retCode:0,result:{tid:100,dirId:8,dirName:'New QQ List'}};}
        else if(q.method==='DoSearchForQQMusicDesktop'){const kind=q.param.search_type===2?'album':q.param.search_type===1?'singer':'song';data={body:{[kind]:{list:kind==='album'?[{albumID:42,albumMID:'album01',albumName:'Test Album',singerName:'Artist'}]:kind==='singer'?[{singerID:5,singerMID:'artist01',singerName:'Los Jaivas'}]:[song(q.param.query.startsWith('First')?101:102)]}}};}
        else if(q.method==='GetHotCommentList'||q.method==='GetNewCommentList'){
          const hot=q.method==='GetHotCommentList',page=q.param.PageNum;
          const comment=id=>({CmId:'comment-'+id,SeqNo:'',Nick:'Listener '+id,Content:id===1?'<img src=x onerror="window.qqCommentInjected=true">':'Comment '+id,PubTime:1700000000,PraiseNum:id,RepliedComments:[{Nick:'Reply',Content:'Reply text'}]});
          data={SubCode:!hot&&s.commentFailure===page?403:0,CommentList:{Total:3,HasMore:!hot&&page===0?1:0,NextOffset:0,Comments:(hot?[9]:page===0?[1,2]:[2,3]).map(comment)}};
        }
        else if(q.method==='GetAlbumDetail')data={basicInfo:{albumID:42,albumName:'Test Album'}};
        else if(q.method==='GetAlbumSongList')data={totalNum:2,songList:[{songInfo:song(102)},{songInfo:song(101)}]};
        else if(q.method==='get_song_detail_yqq')data={track_info:song(102)};
        else throw Error('Unhandled test method '+q.method);
        return new Response(JSON.stringify({code:0,req_0:{code:0,data}}),{headers:{'Content-Type':'application/json'}});
      };
    }''')
    page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    album_url='https://rateyourmusic.com/release/album/los-jaivas/los-jaivas-el-indio/'
    list_url='https://rateyourmusic.com/list/test/music/'
    album_html='''<html><head><title>Los Jaivas (El indio) by Los Jaivas (Album): Rate Your Music</title></head><body><h1 class="album_title">Los Jaivas (El indio)</h1><div class="album_artist"><a href="/artist/los-jaivas/">Los Jaivas</a></div><div class="media_links_btn_list"></div></body></html>'''
    list_html='''<html><head><title>Music - Rate Your Music</title></head><body><h1>Music</h1><table id="user_list"><tr><td><a class="list_artist" href="/artist/artist/">Artist</a><a class="list_song" href="/song/artist/first/">First</a></td></tr><tr><td><a class="list_artist" href="/artist/artist/">Artist</a><a class="list_song" href="/song/artist/second/">Second</a></td></tr></table></body></html>'''
    page.route('https://rateyourmusic.com/**',lambda route:route.fulfill(content_type='text/html',body=list_html if '/list/' in route.request.url else album_html))
    page.goto(album_url,wait_until='networkidle');page.locator('#rym-netease-album-slot').click()
    expect(page.get_by_text('已登录 · QQ Test User')).to_be_visible(timeout=15000)
    row=page.locator('#ease-qq-host article').first
    expect(row).to_be_visible(timeout=15000)
    queries=sw.evaluate('fixture.searches')
    assert queries[0]=='Los Jaivas Los Jaivas',queries
    row.get_by_role('button',name='♡ 收藏',exact=True).click()
    expect(row.get_by_role('button',name='✓ 已收藏',exact=True)).to_be_visible(timeout=15000)
    row.get_by_role('button',name='评论',exact=True).click()
    comments=row.locator('.comments');expect(comments.locator('.comment')).to_have_count(3,timeout=15000)
    expect(comments.get_by_text('<img src=x onerror="window.qqCommentInjected=true">',exact=True)).to_be_visible()
    assert comments.locator('img,script').count()==0 and page.evaluate('window.qqCommentInjected') is None
    sw.evaluate('fixture.commentFailure=1')
    comments.get_by_role('button',name='加载更多评论',exact=True).click()
    expect(comments.locator('.status.error')).to_contain_text('403',timeout=15000)
    expect(comments.locator('.comment')).to_have_count(3)
    sw.evaluate('fixture.commentFailure=-1');comments.get_by_role('button',name='重试',exact=True).click()
    expect(comments.locator('.comment')).to_have_count(4,timeout=15000)
    expect(comments.get_by_text('已加载全部最新评论',exact=True)).to_be_visible()
    sw.evaluate('fixture.commentFailure=0');comments.get_by_role('button',name='刷新',exact=True).click()
    expect(comments.locator('.status.error')).to_contain_text('403',timeout=15000)
    expect(comments.locator('.comment')).to_have_count(4)
    sw.evaluate('fixture.commentFailure=-1');comments.get_by_role('button',name='重试',exact=True).click()
    expect(comments.locator('.comment')).to_have_count(3,timeout=15000)
    page.screenshot(path=str(root/'dist/qq-comments-preview.png'))
    row.get_by_role('button',name='曲目',exact=True).click()
    expect(comments).to_have_count(0)
    expect(row.locator('.track')).to_have_count(2,timeout=15000)
    row.get_by_role('button',name='收起曲目',exact=True).click()
    expect(row.locator('.track')).to_have_count(0)
    row.get_by_role('button',name='＋ 加入歌单',exact=True).click()
    choose=page.get_by_role('radio',name='RYM Finds',exact=True);expect(choose).to_be_visible(timeout=15000);choose.check()
    before=sw.evaluate('fixture.writes.length')
    page.get_by_role('button',name='加入选中歌单',exact=True).click()
    expect(page.get_by_text('已核对录入 1 首，原有 1 首',exact=True)).to_be_visible(timeout=20000)
    assert sw.evaluate('fixture.writes.length')==before+1
    page.get_by_text('新建 QQ 歌单',exact=True).click()
    page.get_by_label('新 QQ 歌单名称').fill('New QQ List')
    page.get_by_label('确认新歌单使用 QQ 默认可见性').check()
    page.get_by_role('button',name='创建新歌单',exact=True).click()
    expect(page.get_by_text('已创建并核对歌单：New QQ List',exact=True)).to_be_visible(timeout=15000)
    page.screenshot(path=str(root/'dist/qq-account-preview.png'))
    page.get_by_role('button',name='← 返回',exact=True).click()
    page.get_by_role('tab',name='单曲',exact=True).click()
    expect(row.locator('.name')).to_have_text('Second')
    empty=row.get_by_role('button',name='♡ 收藏',exact=True)
    saved=row.get_by_role('button',name='✓ 已收藏',exact=True)
    before=sw.evaluate("fixture.heartMode='refused';fixture.writes.length")
    empty.click()
    expect(row.locator('.favourite-error')).to_contain_text('80105',timeout=10000)
    expect(row.locator('.favourite-error')).to_contain_text('当前未收藏')
    expect(empty).to_be_enabled()
    sw.evaluate("fixture.heartMode='applied'")
    empty.click()
    expect(saved).to_be_enabled(timeout=10000)
    expect(row.locator('.favourite-error')).to_have_count(0)
    sw.evaluate("fixture.heartMode='unknown'")
    saved.click()
    check=row.get_by_role('button',name='核对收藏状态',exact=True)
    expect(check).to_be_visible(timeout=10000)
    expect(saved).to_be_disabled()
    check.click()
    expect(check).to_be_enabled(timeout=10000)
    expect(saved).to_be_disabled()
    sw.evaluate("fixture.blockVerify=false;fixture.heartMode=''")
    check.click()
    expect(empty).to_be_enabled(timeout=10000)
    expect(check).to_have_count(0)
    assert sw.evaluate('fixture.writes.length')==before+3
    # RYM list uses the existing parser and matching preview, then the same protected batch writer.
    page.goto(list_url,wait_until='networkidle');page.locator('#rym-netease-list-slot').click()
    page.get_by_role('button',name='生成歌曲清单',exact=True).click()
    expect(page.get_by_label('RYM list 歌曲清单')).to_have_value('First - Artist\nSecond - Artist',timeout=15000)
    page.get_by_role('button',name='批量匹配 QQ 歌曲',exact=True).click()
    expect(page.get_by_text('QQ 匹配完成：2/2',exact=True)).to_be_visible(timeout=15000)
    page.get_by_role('button',name='选择 QQ 歌单并确认录入',exact=True).click()
    page.get_by_role('radio',name='New QQ List',exact=True).check()
    page.get_by_role('button',name='加入选中歌单',exact=True).click()
    expect(page.get_by_text('已核对录入 2 首，原有 0 首',exact=True)).to_be_visible(timeout=20000)
    assert sw.evaluate('fixture.sets[8]')==[101,102]
    page.screenshot(path=str(root/'dist/qq-list-preview.png'))
    page.goto('https://rateyourmusic.com/artist/los-jaivas/',wait_until='networkidle');page.locator('#rym-netease-artist-slot').click()
    artist=page.locator('#ease-qq-host .row').first
    expect(artist.get_by_role('button',name='＋ 关注',exact=True)).to_be_visible(timeout=15000)
    assert sw.evaluate('fixture.followWrites')==0
    sw.evaluate('fixture.followReadFail=true');artist.get_by_role('button',name='＋ 关注',exact=True).click()
    expect(page.locator('.favourite-error')).to_contain_text('读取关注状态失败（HTTP 500）',timeout=15000)
    assert sw.evaluate('fixture.followWrites')==0
    sw.evaluate('fixture.followReadFail=false');page.get_by_role('button',name='核对关注状态',exact=True).click()
    expect(page.locator('.favourite-error')).to_have_count(0,timeout=15000)
    artist.get_by_role('button',name='＋ 关注',exact=True).dispatch_event('click')
    expect(artist.get_by_role('button',name='✓ 已关注',exact=True)).to_be_visible(timeout=20000)
    expect(artist.get_by_role('button',name='✓ 已关注',exact=True)).to_be_enabled(timeout=20000)
    assert sw.evaluate('fixture.followWrites')==1
    artist.get_by_role('button',name='✓ 已关注',exact=True).click()
    expect(artist.get_by_role('button',name='＋ 关注',exact=True)).to_be_visible(timeout=20000)
    expect(artist.get_by_role('button',name='＋ 关注',exact=True)).to_be_enabled(timeout=20000)
    assert sw.evaluate('fixture.followWrites')==2
    sw.evaluate('fixture.failFollow=true');artist.get_by_role('button',name='＋ 关注',exact=True).click()
    expect(page.get_by_role('button',name='核对关注状态',exact=True)).to_be_visible(timeout=20000)
    expect(artist.get_by_role('button',name='＋ 关注',exact=True)).to_be_disabled()
    page.get_by_role('button',name='核对关注状态',exact=True).click()
    expect(artist.get_by_role('button',name='✓ 已关注',exact=True)).to_be_enabled(timeout=15000)
    assert sw.evaluate('fixture.followWrites')==3
    expect(artist.locator('.sub')).to_contain_text('粉丝 3,544',timeout=15000)
    page.screenshot(path=str(root/'dist/qq-follow-preview.png'))
    popup=ctx.new_page();popup.on('pageerror',lambda e:errors.append(str(e)))
    popup.goto('chrome-extension://'+sw.url.split('/')[2]+'/popup.html',wait_until='domcontentloaded')
    expect(popup.locator('#qq-account-status')).to_contain_text('QQ Test User',timeout=10000)
    assert 'fixture-only-never-real' not in popup.locator('body').inner_text()
    assert not errors,errors
    print(json.dumps({'mocked_account_ui':'passed','album_favourite':True,'song_80105_readback_and_lock':True,'playlist_add':True,'playlist_create':True,'rym_list_batch':True,'comments_pagination_retry_refresh_text_safety':True,'follow_unfollow_and_unknown_verification':True,'errors':errors}))
    ctx.close()
