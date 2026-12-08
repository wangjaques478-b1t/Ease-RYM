'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {groups}=require('../extension/lib/rating-text.js');
test('rating text groups stars, keeps first-song order and repeats, and never exports album titles',()=>{
  const entry=(score,title)=>({score,title:'Album',song:{title,artist:' A\nB '}});
  const result=groups([entry(3,'Third'),entry(4.5,'Intro'),entry(4.5,'Intro'),{score:5,title:'Unresolved'}]);
  assert.deepEqual(result.map(g=>g.name),['RYM · 4.5 星','RYM · 3.0 星']);
  assert.equal(result[0].text,'Intro - A B\nIntro - A B');assert.equal(result[0].count,2);
});
test('large star groups split at migration service limit without dropping or reordering rows',()=>{
  const result=groups(Array.from({length:1001},(_,i)=>({score:5,song:{title:'Song '+i,artist:'Artist'}})));
  assert.deepEqual(result.map(g=>g.count),[1000,1]);assert.equal(result[1].text,'Song 1000 - Artist');
  assert.notEqual(result[0].key,result[1].key);
});
