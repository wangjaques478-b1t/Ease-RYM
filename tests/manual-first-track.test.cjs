const {test}=require('node:test'),assert=require('node:assert/strict');
const M=require('../extension/lib/manual-first-track.js');
test('accepts the user escaped Markdown and retains ambiguity instead of guessing',()=>{
 const rows=M.parse('\\### 表格\\\n\\| 艺人 | 发行 / 专辑 | 第一首歌 |\\\n\\|---|---|---|\\\n\\| Aphex Twin | \\*Richard D. James Album\\* | \\*\\*4\\*\\*（或 \\*\\*Cornish Acid\\*\\*，视版本而定） |\\\n\\| Nas | *Illmatic* | **The Genesis** |');
 assert.equal(rows.length,2);assert.equal(rows[0].song,'4');assert.equal(rows[0].uncertain,true);assert.equal(rows[1].song,'The Genesis');
});
test('matches by album and artist aliases, preserves 0, duplicate list positions and ratings',()=>{
 const entries=[{title:'0',artist:'青葉市子 [Ichiko Aoba]',score:5},{title:'0',artist:'青葉市子 [Ichiko Aoba]',score:3},
 {title:'The Beatles',artist:'The Beatles',score:4}];
 const rows=M.match(M.parse('Ichiko Aoba\t0\tいきのこり●ぼくら\nThe Beatles\tThe Beatles [White Album]\tBack In The U.S.S.R.'),entries);
 assert.equal(rows[0].matches.length,2);assert.equal(rows[1].matches.length,1);assert.equal(entries[1].score,3);
});
test('same title from another artist, conflicts and unknown songs are not silently cached',async()=>{
 let writes=0;const store={set:async()=>writes++};const entries=[{title:'Album',artist:'A'}];
 const unmatched=M.match(M.parse('B\tAlbum\tIntro'),entries);await assert.rejects(M.save(unmatched,store),/没有/);
 const conflict=M.match(M.parse('A\tAlbum\tIntro\nA\tAlbum\tOther'),entries);assert.match(conflict[0].error,/冲突/);
 const missing=M.match(M.parse('A\tAlbum\t未确认'),entries);missing[0].reviewed=true;await assert.rejects(M.save(missing,store),/已确认/);assert.equal(writes,0);
});
test('uncertain candidate needs explicit review and save is atomic and guarded by current account',async()=>{
 const row=M.match(M.parse('| A | Album | **First**（或 **Other**，视版本而定） |'),[{artist:'A',title:'Album'}]);let data;
 const store={set:async value=>data=value};await assert.rejects(M.save(row,store),/尚未确认/);assert.equal(data,undefined);
 row[0].reviewed=true;await assert.rejects(M.save(row,store,async()=>{throw Error('账号已变化');}),/账号/);assert.equal(data,undefined);
 assert.equal(await M.save(row,store),1);const cached=Object.values(data)[0];assert.equal(cached.result.provider,'手动核对文本');assert.match(cached.result.evidence,/未联网验证/);
});
test('saved manual result is reused by the original common lookup without network calls',async()=>{
 const data={},storage={get:async k=>({[k]:data[k]}),set:async v=>Object.assign(data,v)};
 await M.save(M.match(M.parse('A\tAlbum\tIntro'),[{artist:'A',title:'Album'}]),storage);
 const R=require('../extension/lib/rym-first-track.js');const lookup=R.create({base:'https://manual.rateyourmusic.com/',storage,fetchPage:()=>{throw Error('No network');},external:()=>{throw Error('No fallback');}});
 const result=await lookup.resolve({artist:'A',title:'Album',url:'https://manual.rateyourmusic.com/release/album/a/album/'});
 assert.equal(result.title,'Intro');assert.equal(result.cached,true);
});
test('an explicitly reviewed correction also replaces the same release cache without double-counting albums',async()=>{
 const url='https://rateyourmusic.com/release/album/a/album/',key='ne_rym_first_track_v1:'+url,data={[key]:{expires:Date.now()+99999,result:{title:'Old',artist:'A'}}};
 const store={set:async value=>Object.assign(data,value)};
 assert.equal(await M.save(M.match(M.parse('A\tAlbum\tCorrected'),[{artist:'A',title:'Album',url}]),store),1);
 assert.equal(data[key].result.title,'Corrected');
});
