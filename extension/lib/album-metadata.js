'use strict';
(() => {
  const Deezer = typeof module === 'object' && module.exports ? require('./deezer.js') : globalThis.NEDeezer;
  function create({ request, store, canFallback = async () => true, now, sleep }) {
    const service = Deezer.create({ request, store, allowed: canFallback, now, sleep });
    return { resolve: service.resolve, lookupMany: service.lookupMany };
  }
  const api = { create, origins: Deezer.origins };
  if (typeof module === 'object' && module.exports) module.exports = api; else globalThis.NEAlbumMetadata = api;
})();
