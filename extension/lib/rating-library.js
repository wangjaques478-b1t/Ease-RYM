'use strict';
// Read-only Collection cache. One same-origin tab owns the crawl; every page is checkpointed.
(() => {
  const PREFIX = 'ease_rym_library_v1:', GAP = 5000, FRESH = 3600000, COOLDOWN = 900000;
  const MAX_PAGES = 500, MAX_ENTRIES = 20000;
  const keyFor = identity => PREFIX + identity.id;
  function validatePage(doc, url, identity) {
    const parsed = globalThis.NERatingSync.collectionPage(url, identity.start);
    if (!parsed) throw Error('只允许读取本人 Collection');
    const title = doc.querySelector('title')?.textContent || '';
    if (/captcha|challenge|just a moment|access denied|verify you|security check/i.test(title)
      || doc.querySelector('iframe[src*="captcha"], [id="challenge-form"], [id="cf-challenge-running"]')) {
      throw Error('RYM 要求验证，请在网页完成后再继续读取');
    }
    const owner = globalThis.NERatingSync.ownIdentity(doc, url);
    if (!owner || owner.id !== identity.id) throw Error('RYM 登录账号已变化或登录已失效，请检查网页');
    // A login/error/changed-layout document must never replace a good cache with an empty one.
    const container = doc.querySelector('[id="collection_list"], [id="collection_table"], [class*="collection_table"], [class*="collection_container"]')
      || doc.querySelector('[class*="or_q_header"]')?.closest?.('table');
    if (!container) {
      throw Error('未识别到 Collection 列表，已保留上次缓存；请打开本人 Collection 检查页面');
    }
    const entries = globalThis.NERatingSync.parseRatings(container, url);
    if (entries.some(e => e.score === null)) throw Error('部分 Collection 评分未识别，已保留上次缓存，请检查评分页布局');
    return entries;
  }
  function create({doc = document, href = () => location.href, storage = chrome.storage.local,
    locks = navigator.locks, fetchPage, now = Date.now, gap = GAP, fresh = FRESH,
    maxPages = MAX_PAGES, maxEntries = MAX_ENTRIES, printMode = false, sourceIdentity, retryLegacy403=async()=>false} = {}) {
    let closed = false, working = false, timer, aborter;
    const listeners = new Set();
    const address=()=>typeof href==='function'?href():href;
    const printed=()=>printMode&&globalThis.NECollectionPrint?.scope(address());
    const identity = () => {
      if(printMode&&sourceIdentity){const who=sourceIdentity();if(!who)return null;NECollectionPrint.urlFor(who);return who;}
      return printed()?.identity||globalThis.NERatingSync.ownIdentity(doc,address());
    };
    let filter=printed()?.filter||'r0.5-5.0',printReading=false,printEpoch=0;
    const printKey=who=>'ease_rym_print_v1:'+who.id+':'+filter;
    const read = async key => (await storage.get(key))[key];
    function emit(value) { for (const f of listeners) f(value); }
    async function get() {
      const who = identity();
      if (!who) return {identity:null, error:'未找到 RYM 顶部的本人账号，请先登录 RYM 并刷新页面。'};
      if(printMode)return {identity:who,...await read(printKey(who)),printMode:true,filter,reading:printReading,
        sourceUrl:NECollectionPrint.urlFor(who,filter)};
      const key = keyFor(who), cache = await read(key) || {}, prefs = await read(key + ':prefs') || {};
      return {identity:who, ...cache, paused:Boolean(prefs.paused)};
    }
    async function publish() { const view = await get(); emit(view); return view; }
    async function selectPrint(value){
      const who=identity();if(!who)throw Error('请先登录 RYM 或打开目标用户的打印清单');
      NECollectionPrint.urlFor(who,value);printEpoch++;aborter?.abort();printReading=false;filter=value;await publish();return get();
    }
    async function readPrint(value=filter,provided){
      if(!provided&&locks?.request)return locks.request('ease-rym-print:'+identity()?.id+':'+value,{ifAvailable:true},lock=>{
        if(!lock)throw Error('另一个标签页正在读取此打印清单，请稍后重试');return readPrintInner(value,provided);
      });
      return readPrintInner(value,provided);
    }
    async function readPrintInner(value,provided){
      if(!printMode)throw Error('当前不是打印清单读取模式');
      const who=identity();if(!who)throw Error('请先登录 RYM 或打开目标用户的打印清单');
      if(value!==filter)await selectPrint(value);
      const key=printKey(who),source=NECollectionPrint.urlFor(who,filter),epoch=++printEpoch;
      const prior=await read(key)||{};
      const background403=prior.errorStatus===403&&prior.errorVia==='background'||!prior.errorStatus&&/^RYM 后台读取失败（HTTP 403）/.test(prior.error||'');
      if(!provided&&prior.nextAllowedAt>now()&&!prior.legacy403Retried&&background403&&await retryLegacy403()){
        prior.legacy403Retried=true;prior.nextAllowedAt=0;
      }
      if(!provided&&prior.nextAllowedAt>now())throw Error('打印页读取冷却中，请稍后重试或导入已保存 HTML');
      printReading=true;await publish();
      let controller;
      try{
        let page=provided;
        if(!page){
          await storage.set({[key]:{...prior,nextAllowedAt:now()+gap}});
          controller=new AbortController();aborter=controller;page=await fetchPage(source,{signal:controller.signal});
        }
        if(closed||identity()?.id!==who.id||epoch!==printEpoch)throw Error('账号、范围或页面已变化，已停止读取');
        const snapshot={...NECollectionPrint.parse(page,source),at:now()};
        await storage.set({[key]:{snapshot,error:'',nextAllowedAt:now()+gap}});
        return snapshot;
      }catch(err){
        if(!closed&&identity()?.id===who.id&&epoch===printEpoch)await storage.set({[key]:{...prior,error:err.message,errorStatus:err.status,errorVia:err.via,nextAllowedAt:err.localSetup?(prior.nextAllowedAt||0):now()+Math.max(COOLDOWN,Number(err.retryAfterMs)||0)}});
        throw err;
      }finally{if(epoch===printEpoch)printReading=false;if(aborter===controller)aborter=null;if(!closed)await publish();}
    }
    async function importPrint(html){
      if(String(html).length>15000000)throw Error('打印 HTML 超过 15 MB');
      const from=NECollectionPrint.savedUrl(html),source=from&&NECollectionPrint.scope(from);
      if(!source)throw Error('HTML 缺少有效的 RYM 打印页保存地址');
      if(source.identity.id!==identity()?.id)throw Error('HTML 用户与当前来源用户不一致');
      return readPrint(source.filter,new DOMParser().parseFromString(html,'text/html'));
    }
    async function crawl(who) {
      const key = keyFor(who);
      let cache = await read(key) || {};
      while (!closed && identity()?.id === who.id) {
        const prefs = await read(key + ':prefs') || {};
        if (prefs.paused) return;
        if (cache.nextAllowedAt > now()) return;
        const reset = (prefs.refreshAt || 0) > (cache.startedAt || 0);
        if (!reset && cache.snapshot && !cache.scan && now() - cache.snapshot.at < fresh) return;
        if (reset || !cache.scan) {
          cache = {...cache, startedAt:Math.max(now(), prefs.refreshAt || 0), error:'',
            scan:{next:who.start, pages:0, entries:[], visited:[]}};
        }
        const scan = cache.scan;
        if (scan.pages >= maxPages || scan.entries.length >= maxEntries) {
          cache.error = 'Collection 超过读取上限（' + maxPages + ' 页 / ' + maxEntries + ' 张），保留上次完整缓存。';
          cache.nextAllowedAt = now() + COOLDOWN;
          await storage.set({[key]:cache, [key + ':prefs']:{...prefs, paused:true}}); await publish(); return;
        }
        const url = scan.next;
        if (!globalThis.NERatingSync.collectionPage(url, who.start) || scan.visited.includes(url)) throw Error('Collection 翻页未前进');
        // Save the request interval before fetching: navigation or a second tab cannot cause bursts.
        cache.nextAllowedAt = now() + gap;
        await storage.set({[key]:cache}); await publish();
        aborter = new AbortController();
        try {
          const page = await fetchPage(url, {signal:aborter.signal});
          if (closed || identity()?.id !== who.id) return;
          const entries = validatePage(page, url, who);
          const next = globalThis.NERatingSync.nextPageUrl(page, url);
          const merged = new Map(scan.entries.map(e => [e.path,e]));
          for (const entry of entries) merged.set(entry.path, entry);
          if (merged.size > maxEntries) throw Error('Collection 条目超过读取上限，已保留上次完整缓存');
          scan.entries = [...merged.values()]; scan.pages++; scan.visited.push(url); scan.next = next;
          cache.error = '';
          if (!next) {
            cache.snapshot = {entries:scan.entries, pages:scan.pages, at:now()};
            cache.scan = null;
          }
          await storage.set({[key]:cache}); await publish();
          if (!next) return;
          // Yield between pages; interval scheduler resumes using the saved checkpoint.
          return;
        } catch (err) {
          if (closed || aborter?.signal.aborted) return;
          cache.error = err.message || '读取 Collection 失败';
          cache.nextAllowedAt = now() + Math.max(COOLDOWN, Number(err.retryAfterMs) || 0);
          await storage.set({[key]:cache}); await publish(); return;
        } finally { aborter = null; }
      }
    }
    async function tick() {
      if(printMode){await publish();return;}
      if (closed || working) return;
      const who = identity();
      if (!who) { await publish(); return; }
      if (!locks?.request) { emit({...await get(),error:'当前浏览器不支持跨标签页协调，请升级浏览器后读取 Collection。'}); return; }
      working = true;
      try {
        await locks.request('ease-rym-collection:' + who.id, {ifAvailable:true}, async lock => { if (lock) await crawl(who); });
      } catch (err) { emit({...await get(),error:err.message || '本机缓存保存失败'}); }
      finally { working = false; }
    }
    async function refresh() {
      const who = identity(); if (!who) return publish();
      const key = keyFor(who), cache = await read(key) || {}, prefs = await read(key + ':prefs') || {};
      // Refresh never skips a server cooldown or discards a resumable partial scan.
      await storage.set({[key + ':prefs']:{...prefs, paused:false,
        refreshAt:cache.scan ? (prefs.refreshAt || 0) : Math.max(now(), (cache.startedAt || 0) + 1)}});
      await publish(); void tick();
    }
    async function pause() {
      const who = identity(); if (!who) return;
      const key = keyFor(who), prefs = await read(key + ':prefs') || {};
      await storage.set({[key + ':prefs']:{...prefs,paused:true}}); await publish();
    }
    const onChange = (changes, area) => {
      if (closed || (area && area !== 'local')) return;
      const key = identity() && (printMode?printKey(identity()):keyFor(identity()));
      if (key && (changes[key] || changes[key + ':prefs'])) void publish().catch(() => {});
    };
    function start() {
      if (timer || closed) return;
      globalThis.chrome?.storage?.onChanged?.addListener(onChange);
      if(printMode){
        if(printed())void readPrint(filter,doc).catch(()=>{});else void publish();
        return;
      }
      void tick(); timer = setInterval(() => { void tick(); }, gap);
    }
    function stop() {
      closed = true; clearInterval(timer); aborter?.abort(); listeners.clear();
      globalThis.chrome?.storage?.onChanged?.removeListener?.(onChange);
    }
    return {get, tick, start, stop, refresh, pause, selectPrint,readPrint,importPrint,subscribe(fn) {listeners.add(fn); return () => listeners.delete(fn);}};
  }
  const api = {create, validatePage, keyFor, GAP, FRESH, COOLDOWN, MAX_PAGES, MAX_ENTRIES};
  globalThis.NERatingLibrary = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
