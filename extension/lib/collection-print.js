'use strict';
(() => {
  const clean=x=>String(x||'').replace(/\s+/g,' ').trim();
  function scope(value,base){
    try{
      const u=new URL(value,base),m=u.pathname.match(/^\/collection_p\/([^/]+)\/(r0\.5-5\.0|r(?:0\.5|[1-4](?:\.[05])?|5(?:\.0)?))\/?$/i);
      if(u.protocol!=='https:'||!/(^|\.)rateyourmusic\.com$/i.test(u.hostname)||u.username||u.password||u.port||u.search||!m)return null;
      const username=decodeURIComponent(m[1]);if(!username||/[/?#]/.test(username))return null;
      const filter=m[2].toLowerCase()==='r0.5-5.0'?'r0.5-5.0':'r'+Number(m[2].slice(1)).toFixed(1);
      return {username,filter,url:u.origin+'/collection_p/'+encodeURIComponent(username)+'/'+filter,
        identity:{username,id:u.origin+':'+username.toLowerCase(),start:u.origin+'/collection/'+encodeURIComponent(username)+'/r0.5-5.0',source:'print'}};
    }catch(_){return null;}
  }
  function urlFor(identity,filter='r0.5-5.0'){
    const origin=new URL(identity.start).origin;
    const result=scope(origin+'/collection_p/'+encodeURIComponent(identity.username)+'/'+filter);
    if(!result||result.identity.id!==identity.id)throw Error('打印清单用户或评分范围无效');return result.url;
  }
  function parse(doc,url){
    const source=scope(url);if(!source)throw Error('不是有效的 RYM 打印清单地址');
    if(/captcha|challenge|just a moment|access denied|verify you/i.test(doc.title||'')||doc.querySelector('#challenge-form, #cf-challenge-running'))throw Error('RYM 打印页要求验证，请在浏览器完成后重试或导入已保存 HTML');
    const heading=clean(doc.querySelector('h3')?.textContent);
    if(heading.toLowerCase()!==(source.username+"'s music").toLowerCase())throw Error('打印页用户与所选账号不一致，未替换缓存');
    const table=doc.querySelector('table.mbgen');
    if(!table||!['Artist','Release','Rating'].every(t=>Array.from(table.querySelectorAll('th.or_q_header')).some(n=>clean(n.textContent)===t)))throw Error('未识别到完整打印清单表格');
    for(const a of table.querySelectorAll('th.or_q_header a[href]')){
      const header=new URL(a.getAttribute('href'),source.url),m=header.pathname.match(/^\/collection\/([^/]+)\/(r[^/,]+)(?:,ss\.[a-z]+)?\/?$/i);
      if(!m)continue;
      const headerScope=scope(header.origin+'/collection_p/'+m[1]+'/'+m[2]);
      if(!headerScope||headerScope.identity.id!==source.identity.id||headerScope.filter!==source.filter)throw Error('打印表头的用户或范围与请求不一致，未替换缓存');
    }
    if(doc.querySelector('a[rel~="next"], a.navlinknext'))throw Error('打印清单含下一页，尚未完整读取，未替换缓存');
    const entries=[];
    for(const row of table.querySelectorAll('tr')){
      if(row.querySelector('th'))continue;
      const albumCell=row.querySelector('td.or_q_album'),artistCell=row.querySelector('td.or_q_artist'),ratingCell=row.querySelector('td.or_q_rating');
      if(!albumCell&&!artistCell&&!ratingCell){
        if(/^page_catalog_item_\d+$/.test(row.id||''))throw Error('打印清单有损坏的条目行，未发布不完整清单');
        continue;
      }
      const links=Array.from(albumCell?.querySelectorAll('a.album[href]')||[]);
      if(links.length!==1||!artistCell||!ratingCell)throw Error('打印清单存在无法识别的条目，未发布不完整清单');
      const link=links[0],release=new URL(link.getAttribute('href'),source.url),score=Number(clean(ratingCell.textContent));
      const title=clean(link.textContent),artist=clean(artistCell.textContent);
      if(release.origin!==new URL(source.url).origin||!/^\/release\/[^/]+\/[^/]+\/[^/]+\/?$/.test(release.pathname)
        ||!title||!artist||score<.5||score>5||score*2%1||!Number.isFinite(score))throw Error('打印清单缺少专辑、艺人或有效评分，未替换缓存');
      if(source.filter!=='r0.5-5.0'&&score!==Number(source.filter.slice(1)))throw Error('打印页实际评分与所选范围不一致');
      const path=release.pathname.replace(/\/$/,'');
      entries.push({url:release.origin+path,path,title,artist,score});
      if(entries.length>20000)throw Error('打印清单超过 20,000 条，未发布不完整清单');
    }
    return {entries,pages:1,sourceUrl:source.url,filter:source.filter,username:source.username};
  }
  function savedUrl(html){return String(html).match(/<!--\s*saved from url=\(\d+\)(https:\/\/[^\s]+)\s*-->/i)?.[1]||null;}
  const api={scope,urlFor,parse,savedUrl};if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.NECollectionPrint=api;
})();
