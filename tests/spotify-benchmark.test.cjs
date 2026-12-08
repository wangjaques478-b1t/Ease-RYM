const {test}=require('node:test');const assert=require('node:assert/strict');
const benchmark=require('../extension/lib/spotify-benchmark.js');
test('Spotify benchmark accepts TSV with rating without changing album identity',()=>{
  assert.deepEqual(benchmark.parse('艺人\t专辑\t评分\nBoldy James & The Alchemist\tBo Jackson\t3.5'),[{artist:'Boldy James & The Alchemist',title:'Bo Jackson'}]);
  assert.throws(()=>benchmark.parse('artist only'));assert.throws(()=>benchmark.parse(Array(21).fill('a\tb').join('\n')));
});
test('Spotify benchmark bounds concurrency, preserves order and distinguishes absence from failure',async()=>{
  let active=0,max=0;const result=await benchmark.run({entries:Array.from({length:8},(_,i)=>({title:String(i),artist:'a'})),lookup:async title=>{max=Math.max(max,++active);await new Promise(r=>setTimeout(r,title==='0'?10:1));active--;return title==='2'?null:{title:'first '+title};}});
  assert.equal(max,3);assert.equal(result.found,7);assert.equal(result.noResult,1);assert.equal(result.errors,0);assert.equal(result.attempted,8);assert.deepEqual(result.rows.map(x=>x.title),Array.from({length:8},(_,i)=>String(i)));
});
test('Spotify benchmark halts dispatch on HTTP failures and waits for in-flight work',async()=>{
  const calls=[];const result=await benchmark.run({entries:Array.from({length:20},(_,i)=>({title:String(i),artist:'a'})),lookup:async title=>{calls.push(title);if(title==='0')throw Error('Spotify 查询失败（HTTP 429）');await new Promise(r=>setTimeout(r,2));return {title:'song'};}});
  assert.equal(calls.length,3);assert.equal(result.attempted,3);assert.equal(result.errors,1);assert.equal(result.found,2);assert.equal(result.stopped,true);assert.equal(result.rows[3].state,'未开始');
});
