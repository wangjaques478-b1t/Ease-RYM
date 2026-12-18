'use strict';
(() => {
  const {context, tracks} = EaseAOTY;
  const {rowsFor, remember} = EaseAOTYLibrary;
  function mount({buildButton, paint, refresh, dismiss}) {
    let timer, current, saved, anchor, stopped = false;
    const buttons = new Set();
    const observer = new MutationObserver(schedule);
    function clear() {
      dismiss();
      for (const button of buttons) button.remove();
      buttons.clear();
      anchor = current = saved = null;
    }
    function create(ctx, label) {
      const button = buildButton(ctx);
      buttons.add(button);
      button.classList.add('ease-aoty');
      if (label) {
        button.classList.add('ease-aoty-label');
        button.append(document.createTextNode(label));
        button.title = label;
        button.setAttribute('aria-label',label);
      }
      return button;
    }
    function sync() {
      if (stopped) return;
      observer.disconnect();
      try {
        const ctx = context(document,location.href);
        const heading = document.querySelector('.albumHeader h1, h1.artistHeadline, .listHeader h1, h1.headline, h1');
        const firstRow = ctx?.kind && rowsFor(document,ctx)[0];
        if (!ctx || (ctx.kind && !firstRow) || (!heading && !firstRow)) { if (current) clear(); return; }
        const key = JSON.stringify(ctx);
        const media = !ctx.kind && document.querySelector('.albumLinksFlex, .artistLinksFlex');
        const target = media || heading?.closest('a') || heading || firstRow;
        if (key !== current || !anchor?.isConnected) {
          clear();
          current = key;
          const label = ctx.type === 'list' ? '迁移本页清单' : ctx.type === 'rating-print' ? '按本页评分生成歌单' : '';
          anchor = create(ctx,label);
          anchor.id = 'rym-netease-' + (ctx.type === 'rating-print' ? 'print' : ctx.type) + '-slot';
        }
        if (media) {
          if (anchor.parentNode !== media) media.append(anchor);
        } else if (heading) {
          if (target.nextElementSibling !== anchor) target.after(anchor);
        } else if (target.previousElementSibling !== anchor) target.before(anchor);
        for (const btn of buttons) if (!btn.isConnected) buttons.delete(btn);
        if (ctx.type === 'album') {
          refresh(anchor);
          const rows = tracks(document,ctx);
          const cells = new Set(rows.filter(({ctx:song}) => song.title).map(({cell}) => cell));
          for (const btn of buttons) {
            if (btn.classList.contains('ease-aoty-track') && !cells.has(btn.parentElement)) {
              buttons.delete(btn);
              btn.remove();
            }
          }
          const fingerprint = JSON.stringify([rows[0]?.number, rows[0]?.ctx]);
          if (rows[0]?.ctx.title && saved !== fingerprint) {
            saved = fingerprint;
            remember(document,ctx).catch(() => { saved = null; });
          }
          for (const {cell,ctx:song} of rows) {
            if (!cell || !song.title) continue;
            let btn = cell.querySelector('.ease-aoty-track');
            if (!btn || !buttons.has(btn)) {
              btn = create(song);
              btn.classList.add('ease-aoty-track');
              cell.append(btn);
            }
            btn.__ctx = song;
            btn.setAttribute('aria-label','搜索歌曲 ' + song.title);
          }
        }
        paint();
      } finally {
        if (!stopped) observer.observe(document.body,{childList:true,subtree:true,characterData:true});
      }
    }
    function schedule() {
      if (timer || stopped) return;
      timer = setTimeout(() => { timer = null; sync(); },200);
    }
    function hide() {
      clearTimeout(timer); timer = null;
      observer.disconnect(); clear();
    }
    function stop() {
      stopped = true; hide();
      window.removeEventListener('popstate',schedule);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',show);
      chrome.storage.onChanged.removeListener(changed);
    }
    function changed(changes, area) {
      if (area === 'local' && changes.easeAotyEnabled?.newValue === false) stop();
    }
    window.addEventListener('popstate',schedule);
    window.addEventListener('pagehide',hide);
    async function show(event) {
      if (!event.persisted) return;
      try {
        if ((await chrome.storage.local.get('easeAotyEnabled')).easeAotyEnabled) schedule();
        else stop();
      } catch { hide(); }
    }
    window.addEventListener('pageshow',show);
    chrome.storage.onChanged.addListener(changed);
    sync();
  }
  globalThis.EaseAOTYPage = {mount};
})();
