// Stand-in for Netlify Blobs, used by dev-server.mjs and the tests. Hands out copies and honours conditional writes, like the real one.
export function localStore(data = {}, onChange = () => {}) {
  const etag = (k) => JSON.stringify(data[k]);
  return {
    getWithMetadata: async (k) => (k in data ? { data: structuredClone(data[k]), etag: etag(k), metadata: {} } : null),
    setJSON: async (k, v, { onlyIfMatch, onlyIfNew } = {}) => {
      if ((onlyIfNew && k in data) || (onlyIfMatch && etag(k) !== onlyIfMatch)) return { modified: false };
      data[k] = structuredClone(v);
      onChange();
      return { modified: true };
    },
    delete: async (k) => { delete data[k]; onChange(); },
  };
}
