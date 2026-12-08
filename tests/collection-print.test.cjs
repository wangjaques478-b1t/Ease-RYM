const {test}=require('node:test'),assert=require('node:assert/strict');const P=require('../extension/lib/collection-print.js');
test('normalizes full or exact rating scopes and keeps each user/source distinct',()=>{
 for(const [path,filter] of [['r0.5-5.0','r0.5-5.0'],['r3.5','r3.5'],['r3','r3.0']]){
 const s=P.scope('https://rateyourmusic.com/collection_p/FixtureUser/'+path);assert.equal(s.filter,filter);assert.equal(s.identity.id,'https://rateyourmusic.com:fixtureuser');assert.match(s.url,/collection_p/);
 }
 for(const url of ['http://rateyourmusic.com/collection_p/u/r3.5','https://evil.test/collection_p/u/r3.5','https://rateyourmusic.com/collection_p/u/r6','https://rateyourmusic.com/collection_p/u/r0','https://rateyourmusic.com/collection_p/u/r3.5?page=2','https://rateyourmusic.com/collection_p/u%2Fevil/r3.5'])assert.equal(P.scope(url),null);
});
test('saved HTML origin metadata is read as data, without evaluating embedded scripts',()=>{
 const value='<!-- saved from url=(0058)https://rateyourmusic.com/collection_p/FixtureUser/r3.5 -->';
 assert.equal(P.savedUrl(value),'https://rateyourmusic.com/collection_p/FixtureUser/r3.5');assert.equal(P.savedUrl('<script>doSomething()</script>'),null);
});
