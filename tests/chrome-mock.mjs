// Minimal in-memory chrome.* for running the service worker in Node.
export function createChromeMock() {
  const listeners = {};
  const on = (name) => ({ addListener: (fn) => (listeners[name] ||= []).push(fn) });
  const fire = (name, ...args) => Promise.all((listeners[name] || []).map((fn) => fn(...args)));
  const area = (areaName) => {
    const data = {};
    return {
      data,
      async get(keys) {
        if (keys == null) return structuredClone(data);
        const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const k of list) if (k in data) out[k] = structuredClone(data[k]);
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: data[k], newValue: structuredClone(v) }; data[k] = structuredClone(v); }
        await fire('storage.onChanged', changes, areaName);
      },
      async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
    };
  };
  const badge = { text: '', color: null, title: '' };
  const notifications = [];
  const tabsCreated = [];
  const chrome = {
    storage: { local: area('local'), session: area('session'), onChanged: on('storage.onChanged') },
    runtime: { id: 'test', onInstalled: on('onInstalled'), onStartup: on('onStartup'), onMessage: on('onMessage'), getURL: (p) => `chrome-extension://test/${p}`, openOptionsPage: async () => tabsCreated.push('options') },
    alarms: { create: async () => {}, get: async () => null, onAlarm: on('onAlarm') },
    tabs: { create: async ({ url }) => tabsCreated.push(url), query: async () => [], sendMessage: async () => {} },
    notifications: { create: (id, opts) => notifications.push({ id, ...opts }), clear: () => {}, onClicked: on('notifications.onClicked') },
    action: {
      setBadgeText: async ({ text }) => { badge.text = text; },
      setBadgeBackgroundColor: async ({ color }) => { badge.color = color; },
      setBadgeTextColor: async () => {},
      setIcon: async ({ path }) => { badge.icon = path[32]; },
      setTitle: async ({ title }) => { badge.title = title; },
    },
    commands: { onCommand: on('onCommand') },
  };
  return { chrome, fire, badge, notifications, tabsCreated };
}
