'use strict';
(() => {
  const clean=x=>String(x??'').replace(/\s+/g,' ').trim();
  const norm=x=>clean(x).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const albumNorm=x=>norm(clean(x).replace(/\s*\[White Album\]/i,''));
  function parse(text){
    const rows=[];
    for(let line of String(text).replace(/\\([|*#])/g,'$1').split(/\r?\n/)){
      line=line.trim().replace(/\\$/,'').trim();if(!line)continue;
      const cells=(line.startsWith('|')?line.replace(/^\||\|$/g,'').split('|'):line.split('\t')).map(clean);
      if(cells.length<3||cells.every(x=>/^[-: ]*$/.test(x)))continue;
      if(/^(艺人|artist)$/i.test(cells[0].replace(/\*/g,'')))continue;
      const bold=[...cells[2].matchAll(/\*\*([^*]+)\*\*/g)].map(x=>x[1]);
      const song=clean(bold[0]||cells[2].replace(/\*/g,'').replace(/（[^）]*）\s*$/,''));
      const artist=clean(cells[0].replace(/\*/g,'')),album=clean(cells[1].replace(/\*/g,''));
      if(!artist||!album||!song)throw Error('存在缺少艺人、专辑或首曲的行');
      rows.push({artist,album,song,note:cells.slice(3).join('；')||cells[2],
        uncertain:bold.length>1||/视版本|版本而定|或\s*\*|首曲为|待核对|未确认|不知道/.test(cells.slice(2).join(' '))});
    }
    if(!rows.length)throw Error('未读到表格，请粘贴「艺人 | 专辑 | 第一首歌」表格或三列 TSV');
    if(rows.length>1000)throw Error('一次最多导入 1,000 行');
    return rows;
  }
  function match(rows,entries){
    const identity=e=>JSON.stringify([norm(e.artist),albumNorm(e.title)]);
    const aliases=value=>[norm(value),norm(clean(value).replace(/\s*\[[^\]]+\]/g,'')),...Array.from(clean(value).matchAll(/\[([^\]]+)\]/g),x=>norm(x[1]))];
    return rows.map(row=>{
      const matches=entries.filter(e=>albumNorm(e.title)===albumNorm(row.album)&&aliases(e.artist).some(x=>aliases(row.artist).includes(x)));
      const identities=new Set(matches.map(identity));
      const conflicts=rows.filter(x=>albumNorm(x.album)===albumNorm(row.album)&&norm(x.artist)===norm(row.artist));
      return {...row,matches,error:!matches.length?'未匹配当前列表的专辑和艺人':identities.size>1?'存在多组匹配，需统一名称':new Set(conflicts.map(x=>x.song)).size>1?'同一专辑有冲突首曲':''};
    });
  }
  async function save(rows,storage,check=async()=>{}){
    const values={},albums=new Set(),expires=Date.now()+30*86400000;
    for(const row of rows){
      if(row.error)continue;
      if(!clean(row.song)||row.song.length>500||/\r|\n|\t|\|/.test(row.song)||/^(未确认|不知道|待核对|未知|unknown|n\/a)$/i.test(clean(row.song)))throw Error('请填写单一、已确认的首曲歌名');
      if(row.uncertain&&!row.reviewed)throw Error('含版本或多个候选的行尚未确认');
      for(const entry of row.matches){
        const source=row.networkResult;
        const network=source?.provider==='iTunes'&&/^https:\/\/music\.apple\.com\/us\/album\/[1-9]\d*$/.test(source.url||'');
        const representative=network&&source.selection==='representative';
        const key=(representative?'ne_album_representative_v1:':'ne_album_metadata_v1:')+JSON.stringify([clean(entry.title).toLowerCase(),clean(entry.artist).toLowerCase()]);
        values[key]={expires,result:{title:clean(row.song),artist:clean(row.songArtist||entry.artist),album:entry.title,
          provider:network?'iTunes':'手动核对文本',evidence:network?'用户核对的 iTunes '+(representative?'代表曲':'首曲')+'；'+clean(source.evidence):'用户确认的外部文本；扩展未联网验证',
          ...(network?{url:source.url,catalogVersion:representative?2:1,...(representative?{selection:'representative'}:{})}:{})}};
        albums.add(key);
        try{
          const url=new URL(entry.url);
          if(!representative&&url.protocol==='https:'&&/(^|\.)(rateyourmusic|sonemic)\.com$/.test(url.hostname)&&/^\/release\/[^/]+\/[^/]+\/[^/]+\/?$/.test(url.pathname))
            values['ne_rym_first_track_v1:'+url.origin+url.pathname]=values[key];
        }catch(_){}
      }
    }
    if(!Object.keys(values).length)throw Error('没有可导入的匹配行');
    await check();await storage.set(values);return albums.size;
  }
  function create({getEntries,storage,check=async()=>{},active=()=>true,exportAll=false}){
    const element=document.createElement('details');element.className='migration-excluded';
    const node=(tag,text='')=>{const e=document.createElement(tag);e.textContent=text;return e;};
    element.append(node('summary',exportAll?'整批交给模型查首曲，再导回':'用 DeepSeek / 其他模型批量补首曲'));element.open=exportAll;
    element.append(node('p','先复制待查专辑到模型，再粘贴回答。扩展不调用模型接口。核对后只保存匹配项，不改评分、顺序或歌单；未匹配项继续保留。'));
    const exportBtn=node('button',exportAll?'复制整份打印清单与提示词':'复制待查专辑与提示词'),input=node('textarea'),previewBtn=node('button','解析并预览模型回答'),status=node('p'),preview=node('div');
    input.className='list-input';input.rows=5;input.setAttribute('aria-label','模型首曲回答');
    input.placeholder='粘贴「艺人 | 专辑 | 第一首歌」表格，或三列 TSV';
    element.append(exportBtn,input,previewBtn,status,preview);let busy=false,revision=0;
    input.addEventListener('input',()=>{revision++;preview.textContent='';});
    async function run(fn){if(busy)return;busy=true;exportBtn.disabled=previewBtn.disabled=true;try{await check();await fn();}catch(e){status.textContent=e.message;}finally{busy=false;exportBtn.disabled=previewBtn.disabled=false;}}
    exportBtn.addEventListener('click',()=>run(async()=>{
      const entries=await getEntries();await check();
      const keys=entries.map(e=>'ne_album_metadata_v1:'+JSON.stringify([clean(e.title).toLowerCase(),clean(e.artist).toLowerCase()]));
      const rymKeys=entries.map(e=>'ne_rym_first_track_v1:'+String(e.url||'').split(/[?#]/)[0]);
      const stored=await storage.get([...keys,...rymKeys]),seen=new Set();const pending=entries.filter((e,i)=>{
        if(!exportAll&&(e.song||[keys[i],rymKeys[i]].some(k=>stored?.[k]?.expires>Date.now()&&stored[k].result?.title&&stored[k].result?.artist)))return false;const k=keys[i];if(seen.has(k))return false;seen.add(k);return true;
      });
      if(!pending.length)throw Error('当前没有待查专辑');
      const text='请查询以下专辑的原始曲序第一首，包含前奏，不选热门曲。每行只返回一个确定歌名；不确定请写「未确认」，不要猜。保留艺人和专辑原文。用三列 TSV：艺人、专辑、第一首歌。不要加版本说明到歌名中。\n艺人\t专辑\t第一首歌\n'+pending.map(e=>clean(e.artist)+'\t'+clean(e.title)+'\t').join('\n');
      await navigator.clipboard.writeText(text);status.textContent='已复制 '+pending.length+' 张待查专辑，评分和原顺序仍保留在扩展中';
    }));
    previewBtn.addEventListener('click',()=>run(async()=>{
      const rev=revision,rows=parse(input.value),entries=await getEntries();await check();if(rev!==revision||!active())return;
      const matched=match(rows,entries);preview.textContent='';
      status.textContent='解析 '+rows.length+' 行；匹配 '+matched.filter(x=>!x.error).length+' 行；未匹配或冲突 '+matched.filter(x=>x.error).length+' 行。这里只核对格式和对应关系，未验证模型事实。';
      for(const row of matched){
        const wrap=node('div');wrap.append(node('p',row.artist+' / '+row.album+(row.error?'：'+row.error:'')));
        if(!row.error){
          const song=node('input');song.value=row.song;song.setAttribute('aria-label',row.album+'首曲');song.style.width='100%';song.addEventListener('input',()=>{row.song=song.value;});wrap.append(song);
          if(row.uncertain){const label=node('label',' 此项有多个候选或版本说明，我已核对并确认输入框中的首曲');const cb=node('input');cb.type='checkbox';cb.addEventListener('change',()=>row.reviewed=cb.checked);label.prepend(cb);wrap.append(node('p',row.note),label);}
        }
        preview.append(wrap);
      }
      const label=node('label',' 我已核对首曲，将这些匹配结果保存到本机缓存（不会提交歌单）'),confirm=node('input');confirm.type='checkbox';label.prepend(confirm);
      const apply=node('button','确认保存已核对的首曲');apply.disabled=true;confirm.addEventListener('change',()=>apply.disabled=!confirm.checked);preview.append(label,apply);
      apply.addEventListener('click',()=>run(async()=>{
        if(!confirm.checked||rev!==revision||!active())throw Error('回答已更改，请重新预览');
        apply.disabled=true;try{const count=await save(matched,storage,check);status.textContent='已保存 '+count+' 张首曲。现在点击生成文本或继续读取未完成项，缓存会直接复用。';preview.textContent='';}
        catch(e){apply.disabled=false;throw e;}
      }));
    }));
    return {element};
  }
  const api={parse,match,save,create};if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.NEManualFirstTrack=api;
})();
