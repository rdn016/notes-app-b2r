if (typeof globalThis.__webpack_require__ !== 'function') {
  const modules = {};
  const req = (id) => modules[id] || {};
  req.u = (chunkId) => String(chunkId);
  req.m = modules;
  globalThis.__webpack_require__ = req;
}

if (typeof globalThis.__webpack_chunk_load__ !== 'function') {
  globalThis.__webpack_chunk_load__ = () => Promise.resolve();
}
