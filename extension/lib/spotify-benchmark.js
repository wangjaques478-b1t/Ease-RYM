'use strict';
(() => {
  function parse(text) {
    const lines=String(text||'').trim().split(/\r?\n/).filter(x=>x.trim());
    if (/^(艺人|artist)\t/i.test(lines[0]||'')) lines.shift();
    if(!lines.length||lines.length>20)throw Error('请提供 1–20 张专辑');
    return lines.map(line=>{const [artist,title]=line.split('\t').map(x=>x.trim());if(!artist||!title||artist.length>500||title.length>500)throw Error('每行须有艺人和专辑两个制表符分隔的字段');return {artist,title};});
  }
  async function run({entries,lookup,now=()=>performance.now(),stopped=()=>false,onProgress=()=>{}}) {
    const started=now(),rows=entries.map(x=>({...x,state:'未开始'}));let cursor=0,halt=false;
    async function worker(){
      while(!halt&&!stopped()&&cursor<rows.length){
        const row=rows[cursor++],start=now();row.state='查询中';onProgress(rows);
        try{const result=await lookup(row.title,row.artist);row.result=result;row.state=result?'取得首曲':'无结果';}
        catch(e){row.state='接口失败';row.error=e.message;halt=true;}
        finally{row.ms=Math.round(now()-start);onProgress(rows);}
      }
    }
    await Promise.all(Array.from({length:Math.min(3,rows.length)},worker));
    const attempted=rows.filter(x=>x.ms!==undefined),times=attempted.map(x=>x.ms).sort((a,b)=>a-b),successTimes=rows.filter(x=>x.result).map(x=>x.ms).sort((a,b)=>a-b);
    return {at:new Date().toISOString(),provider:'Spotify Web API',cache:false,concurrency:3,totalMs:Math.round(now()-started),requested:rows.length,attempted:attempted.length,found:rows.filter(x=>x.state==='取得首曲').length,noResult:rows.filter(x=>x.state==='无结果').length,errors:rows.filter(x=>x.error).length,p50AlbumMs:times.length?times[Math.ceil(times.length*.5)-1]:null,p50SuccessAlbumMs:successTimes.length?successTimes[Math.ceil(successTimes.length*.5)-1]:null,stopped:halt||stopped(),rows};
  }
  const api={parse,run};if(typeof module==='object'&&module.exports)module.exports=api;else globalThis.NESpotifyBenchmark=api;
})();
