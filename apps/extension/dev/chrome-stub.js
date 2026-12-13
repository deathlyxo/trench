// Minimal fake of the chrome.* APIs the panel uses. The active tab URL comes from ?url=
(() => {
  const url = new URLSearchParams(location.search).get('url') ?? 'https://pump.fun/';
  const store = {};
  const noop = { addListener() {} };
  window.chrome = {
    windows: { getCurrent: async () => ({ id: 1 }) },
    tabs: { query: async () => [{ id: 1, url }], get: async () => ({ id: 1, url }), onActivated: noop, onUpdated: noop },
    storage: {
      local: {
        get: async (k) => ({ [k]: store[k] }),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => delete store[k],
      },
    },
  };
})();
