// Minimal fake of the chrome.* APIs the panel uses. The active tab URL comes from ?url=
// Storage persists in the preview page's localStorage so a reload keeps the paper wallet.
(() => {
  const url = new URLSearchParams(location.search).get('url') ?? 'https://trade.padre.gg/trenches';
  const noop = { addListener() {} };
  const changeListeners = [];
  const read = (k) => {
    const raw = localStorage.getItem(`stub:${k}`);
    return raw == null ? undefined : JSON.parse(raw);
  };
  const messageListeners = [];
  window.chrome = {
    // the preview has no content script; call __trenchTick({...}) in the console to fake a live chart tick
    runtime: { onMessage: { addListener: (fn) => messageListeners.push(fn) }, sendMessage: async () => {} },
    windows: { getCurrent: async () => ({ id: 1 }) },
    tabs: {
      query: async () => [{ id: 1, url }],
      get: async () => ({ id: 1, url }),
      update: async ({ url: next }) => (location.search = `?url=${encodeURIComponent(next)}`),
      onActivated: noop,
      onUpdated: noop,
    },
    storage: {
      onChanged: { addListener: (fn) => changeListeners.push(fn) },
      local: {
        get: async (k) => ({ [k]: read(k) }),
        set: async (o) => {
          for (const [k, v] of Object.entries(o)) {
            const oldValue = read(k);
            localStorage.setItem(`stub:${k}`, JSON.stringify(v));
            changeListeners.forEach((fn) => fn({ [k]: { oldValue, newValue: v } }, 'local'));
          }
        },
        remove: async (k) => localStorage.removeItem(`stub:${k}`),
      },
    },
  };
  window.__trenchTick = (tick) => messageListeners.forEach((fn) => fn({ type: 'trench-live-tick', ts: Date.now(), ...tick }, { tab: { id: 1 } }));
})();
