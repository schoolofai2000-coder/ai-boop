// AI Boop floating card — injected into every web page.
// Rendered inside a closed Shadow DOM so the host page's CSS can't break it and ours can't leak out.
// It never reads the page: it only displays data the background worker stored in chrome.storage.
(() => {
  if (window.top !== window || window.__aiBoopLoaded) return;
  // Raw XML/SVG/XHTML documents can't host an HTML card: creating one there throws. (Chrome shows XML inside
  // an <html> shell, so look at the document's type, not its root element.)
  if (!(document instanceof HTMLDocument)) return;
  window.__aiBoopLoaded = true;

  // Mirrors CATEGORIES in src/shared/config.js (content scripts can't import ES modules).
  const CATS = {
    launch:     { label: 'Launches' },
    breaking:   { label: 'Breaking' },
    tools:      { label: 'Dev & infra' },
    research:   { label: 'Papers' },
    trending:   { label: 'Trending' },
    opensource: { label: 'Open source' },
    curators:   { label: 'Curators' },
    outage:     { label: 'Outages' },
  };
  const ORDER = Object.keys(CATS);
  // Thin-line icons (same as src/shared/icons.js).
  const P = {
    launch: 'M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z M18.5 3v3.5 M16.75 4.75h3.5',
    breaking: 'M4 5.5h12.5v13.5H6.5A2.5 2.5 0 0 1 4 16.5z M16.5 9H20v7.5a2.5 2.5 0 0 1-2.5 2.5 M7.5 9h5.5 M7.5 12.5h5.5 M7.5 15.5h3.5',
    tools: 'M3.5 5.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z M7.5 9.5l3 2.5-3 2.5 M12.5 15h4',
    research: 'M7 3.5h7l5 5v12H7z M14 3.5v5h5 M10 13h6 M10 16.5h6',
    trending: 'M3.5 17l5.5-5.5 4 4 7.5-7.5 M15 8h5.5v5.5',
    opensource: 'M12 3.8l2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z',
    curators: 'M4.5 19.5l3.8-.9L19 7.9a2.1 2.1 0 0 0-3-3L5.4 15.7z M14.5 6.4l3 3',
    outage: 'M12 4L2.8 19.5h18.4z M12 10v4.2 M12 16.9v.1',
  };
  const ICON = (cat) => P[cat] ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${P[cat]}"/></svg>` : '';
  // Boop's moods (same as src/shared/face.js).
  const FACES = {
    sleepy: '<g class="eyes"><path d="M17 30q5 5 10 0M37 30q5 5 10 0"/></g><path d="M28.5 43h7"/>',
    curious: '<g class="eyes"><circle cx="22.5" cy="28" r="4.6" fill="currentColor" stroke="none"/><circle cx="41.5" cy="28" r="4.6" fill="currentColor" stroke="none"/></g><path d="M25.5 41q6.5 5 13 0"/>',
    excited: '<g class="eyes"><path d="M17 30q5-8 10 0M37 30q5-8 10 0"/></g><path d="M22.5 38h19q-1.5 11-9.5 11t-9.5-11z" fill="currentColor"/>',
  };
  const FACE = (mood) => `<svg class="face" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FACES[mood]}</svg>`;
  // Small line icons for buttons.
  const UI = {
    save: 'M6.5 4h11v16.5L12 16.5l-5.5 4z', listen: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z M15.5 9a4.2 4.2 0 0 1 0 6 M18 6.5a7.8 7.8 0 0 1 0 11',
    stop: 'M7 7h10v10H7z', open: 'M8 16L17 7 M9.5 7H17v7.5', prev: 'M14.5 6l-6 6 6 6', next: 'M9.5 6l6 6-6 6', close: 'M6.5 6.5l11 11 M17.5 6.5l-11 11', tune: 'M4 8h9 M17 8h3 M4 16h3 M11 16h9 M15 5.8v4.4 M9 13.8v4.4',
    refresh: 'M19 12a7 7 0 1 1-2.05-4.95L19 9.1 M19 4.6v4.5h-4.5', more: 'M6 12h.01 M12 12h.01 M18 12h.01', min: 'M6.5 12h11', chat: 'M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7L7.5 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z', spark: 'M12 4l1.9 6.1 6.1 1.9-6.1 1.9L12 20l-1.9-6.1L4 12l6.1-1.9z',
  };
  const I = (k, fill) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${k === 'more' ? 2.6 : 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${UI[k]}"/></svg>`;
  // What you can follow (same as COMPANIES and TOPICS in src/shared/config.js).
  const COMPANIES = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google', meta: 'Meta', microsoft: 'Microsoft', nvidia: 'NVIDIA', mistral: 'Mistral', deepseek: 'DeepSeek', qwen: 'Qwen', xai: 'xAI' };
  const TOPICS = { launch: 'New launches', breaking: 'Breaking news', tools: 'Dev tools', research: 'Research papers', opensource: 'Open source', trending: 'Hot discussions', curators: 'Expert picks' };
  const STORIES = 5;                      // "Catch me up" length
  const HOST = location.hostname.replace(/^www\./, '');
  const KEYS = ['items', 'settings', 'syncStatus', 'lastPoll', 'ui.pos', 'ui.minimized', 'ui.lastSeenAt', 'ui.saved', 'ui.caughtUp', 'feed', 'feedback.hidden', 'feedback.dislikes'];

  const S = {
    items: [], settings: {}, syncStatus: null, lastPoll: 0,
    pos: { right: 20, bottom: 20 }, minimized: false, lastSeenAt: 0,
    feed: null, saved: [], caughtUp: null,
    tab: 'you', picking: false,           // tab: 'you' | 'all' | 'saved'
    tale: null,                           // the running "Catch me up": { items, i, start, secs, talking, turned }
    hidden: [], dislikes: {}, filter: 'all', menuOpen: false, newSince: null, loaded: false,
    animateOpen: true, renderedIds: null, resetScroll: false,
  };

  // ---------- helpers ----------
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };
  const sortKey = (it) => (it.rankTs ? Math.min(it.rankTs, (it.ts || 0) + 86400e3) : it.ts || 0); // same rule as store.js
  const ago = (ts) => {
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'now'; if (m < 60) return `${m}m`;
    const h = Math.round(m / 60); return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
  };
  const store = (obj) => { if (alive()) chrome.storage.local.set(obj).catch(() => {}); };
  /** Read the latest settings before writing, one write at a time, so quick taps never overwrite each other. */
  let settingsQueue = Promise.resolve();
  const patchSettings = (fn) => (settingsQueue = settingsQueue.then(async () => {
    if (!alive()) return;
    const { settings = {} } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: fn(settings) });
  }).catch(() => {}));
  const send = (msg) => alive() ? chrome.runtime.sendMessage(msg).catch(() => {}) : Promise.resolve();
  const isHiddenSite = () => (S.settings.hiddenSites || []).some((h) => HOST === h || HOST.endsWith('.' + h));
  /** Is the card (or bubble) really on screen here? Nothing may be marked seen, beep or toggle when it isn't. */
  const isShown = () => S.loaded && S.settings.enabled !== false && !isHiddenSite() && !document.fullscreenElement;
  const catOn = (c) => (S.settings.categories || {})[c] !== false;

  function visibleItems() {
    const disabled = new Set(S.settings.disabledSources || []);
    const hidden = new Set(S.hidden);
    return S.items
      .filter((it) => catOn(it.category) && !disabled.has(it.sourceId) && !hidden.has(it.id) && (S.settings.showUnconfirmed || !it.unconfirmed))
      .sort((a, b) => (b.status === 'active') - (a.status === 'active') || sortKey(b) - sortKey(a));
  }
  /** News the person hasn't seen. Once they follow things, only news for them counts (same rule as view.js). */
  function unread(since = S.lastSeenAt, all = visibleItems()) {
    const mine = S.feed?.personal ? new Set(S.feed.forYou.map((f) => f.id)) : null;
    return all.filter((it) => !it.seed && it.firstSeen > since && (!mine || mine.has(it.id)));
  }
  const unreadCount = () => unread().length;
  function mood(since) {
    const all = visibleItems(), n = unread(since, all);
    if (trouble(all)) return 'curious';                   // awake and calm; the red mark tells the rest
    return n.some((i) => i.category === 'launch') ? 'excited' : n.length ? 'curious' : 'sleepy';
  }
  const trouble = (all = visibleItems()) => all.some((i) => i.status === 'active');
  const ALERT = '<span class="alert" aria-hidden="true">!</span>';
  /** Turn the worker's ranking ([{ id, why }]) into stories, skipping anything hidden a moment ago. */
  function ranked(key) {
    const all = visibleItems();
    if (!S.feed?.[key]) return all.map((it) => ({ it, why: '' }));
    const byId = new Map(all.map((it) => [it.id, it]));
    return S.feed[key].filter((f) => byId.has(f.id)).map((f) => ({ it: byId.get(f.id), why: f.why }));
  }
  const isSaved = (id) => S.saved.some((x) => x.id === id);
  const follows = () => ({ companies: [], topics: [], ...(S.settings.follows || {}) });
  const followCount = () => follows().companies.length + follows().topics.length;

  /** The next stories to tell: the day's biggest, then (once caught up) only what arrived since. */
  function nextStories() {
    const { at = 0, ids = [] } = S.caughtUp || {};
    const told = new Set(ids);
    const fresh = Date.now() - at < 12 * 3600e3;
    return ranked('top').filter(({ it }) => !told.has(it.id) && (!fresh || it.firstSeen > at)).slice(0, STORIES);
  }

  // ---------- DOM ----------
  const host = document.createElement('ai-boop-widget');
  host.setAttribute('style', 'all:initial;position:fixed;z-index:2147483646;right:20px;bottom:20px;display:block;');
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `<style>${STYLES()}</style><div class="root" part="root"></div><div class="toast" role="status" aria-live="polite"></div>`;
  const rootEl = shadow.querySelector('.root');
  const toastEl = shadow.querySelector('.toast');

  function place() {
    const w = host.offsetWidth || 56, h = host.offsetHeight || 56;
    const right = Math.min(Math.max(8, S.pos.right), Math.max(8, innerWidth - w - 8));
    const bottom = Math.min(Math.max(8, S.pos.bottom), Math.max(8, innerHeight - h - 8));
    host.style.right = right + 'px';
    host.style.bottom = bottom + 'px';
  }

  function render() {
    if (!alive()) { teardown(); return; }
    const show = isShown();
    host.style.display = show ? 'block' : 'none';
    if (!show) return;
    if (S.filter !== 'all' && !catOn(S.filter)) S.filter = 'all';
    look();
    // Keep scroll position and keyboard focus across re-renders; animate only real changes.
    const prevScroll = S.resetScroll ? 0 : shadow.querySelector('.list')?.scrollTop || 0;
    const prevChips = shadow.querySelector('.chips')?.scrollLeft || 0;
    S.resetScroll = false;
    const focusKey = focusSelector(shadow.activeElement);
    rootEl.innerHTML = S.minimized ? bubbleHtml() : S.tale ? taleHtml() : cardHtml();
    if (S.tale) S.tale.turned = false;
    const list = shadow.querySelector('.list');
    if (list) list.scrollTop = prevScroll;
    const chips = shadow.querySelector('.chips');
    if (chips) { chips.scrollLeft = prevChips; fadeChips(chips); }
    if (focusKey) shadow.querySelector(focusKey)?.focus({ preventScroll: true });
    S.animateOpen = false;
    place();
  }

  /** A selector that finds "the same" control again after innerHTML is rebuilt. */
  function focusSelector(el) {
    if (!el || !el.closest) return null;
    const ctl = el.closest('[data-act]');
    if (ctl) {
      const extra = ctl.dataset.key ? `[data-key="${ctl.dataset.key}"]` : ctl.dataset.cat ? `[data-cat="${ctl.dataset.cat}"]` : ctl.dataset.id ? `[data-id="${CSS.escape(ctl.dataset.id)}"]` : '';
      return `[data-act="${ctl.dataset.act}"]${extra}`;
    }
    if (el.matches('.tale h2')) return '.tale h2';       // keeps ← → working while the card redraws
    const row = el.closest('.item');
    return row ? `.item[data-id="${CSS.escape(row.dataset.id)}"] .link` : null;
  }

  // Vertical mouse wheel scrolls the filter row sideways; drop the fade once the last chip is visible.
  shadow.addEventListener('wheel', (e) => {
    const row = e.target.closest?.('.chips');
    if (!row || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    row.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  function fadeChips(row) { row.classList.toggle('end', row.scrollLeft + row.clientWidth >= row.scrollWidth - 4); }
  shadow.addEventListener('scroll', (e) => { if (e.target.classList?.contains('chips')) fadeChips(e.target); }, true);

  /** Cheap update for "Live · updated 1m ago" — no full re-render, so nothing flickers or loses focus. */
  function renderStatus() {
    const st = shadow.querySelector('.status');
    if (st) st.innerHTML = statusLine();
    shadow.querySelector('[data-act="refresh"]')?.classList.toggle('spin', S.syncStatus?.state === 'syncing');
  }

  function bubbleHtml() {
    const n = unreadCount(), m = mood(), bad = trouble();
    const label = bad ? `An AI service has problems${n ? `, ${n} new` : ''}` : { sleepy: 'All quiet', curious: `${n} new for you`, excited: `${n} new, including a launch` }[m];
    return `<button class="bubble ${m}" data-act="expand" aria-label="Open AI Boop. ${label}" title="${label} (drag to move, click to open)">
      ${FACE(m)}
      ${n ? `<span class="count" aria-hidden="true">${n > 99 ? '99+' : n}</span>` : ''}
      ${bad ? ALERT : ''}
    </button>`;
  }

  function statusLine() {
    const st = S.syncStatus?.state;
    if (navigator.onLine === false || st === 'offline') return `<span class="dot off"></span>Offline · showing saved`;
    if (st === 'syncing') return `<span class="dot live"></span>Updating…`;
    if (st === 'error') return `<span class="dot warn"></span>Reconnecting…`;
    if (!S.lastPoll) return `<span class="dot live"></span>Connecting…`;
    return `<span class="dot live"></span>Live · updated ${ago(S.lastPoll)}${ago(S.lastPoll) === 'now' ? '' : ' ago'}`;
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? 'Up late?' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  /** One line that answers "what's going on?" before any headline. */
  function summaryLine(all) {
    const down = all.filter((i) => i.status === 'active').length;
    const n = unread(S.newSince ?? S.lastSeenAt, all).length;
    const news = n ? `${n} new ${S.feed?.personal ? 'for you' : n === 1 ? 'update' : 'updates'}` : S.lastSeenAt ? 'Nothing new since your last look' : 'Here is what matters in AI';
    return news + (down ? ` · <b class="bad">${down} service problem${down > 1 ? 's' : ''} right now</b>` : catOn('outage') ? ' · no outages reported' : '');
  }

  function rowHtml({ it, why }, newSince, entering) {
    const isNew = !it.seed && it.firstSeen > newSince, saved = isSaved(it.id);
    // One tag at most: the most important thing to know.
    const tag = it.status === 'active' ? '<span class="tag live">Live</span>'
      : it.status === 'resolved' ? '<span class="tag ok">Resolved</span>'
      : isNew ? '<span class="tag new" title="New"><span class="sr">New</span></span>'
      : it.hot && it.category !== 'outage' ? '<span class="tag hot">Hot</span>' : '';
    return `<div class="item ${isNew ? 'is-new' : ''} ${entering ? 'enter' : ''}" data-id="${esc(it.id)}">
      <a class="link" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener noreferrer">
        <span class="ic ${it.status === 'active' ? 'bad' : ''}" aria-hidden="true">${ICON(it.category)}</span>
        <span class="txt">
          <span class="title">${esc(it.title)}</span>
          <span class="meta">${sourceHtml(it)}${S.tab !== 'you' && it.meta ? ' · ' + esc(it.meta) : ''}</span>
          ${why ? `<span class="why">${esc(why)}</span>` : ''}
        </span>
        ${tag}
      </a>
      <span class="acts">
        <button class="x ${saved ? 'on' : ''}" data-act="save" data-id="${esc(it.id)}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from Saved' : 'Save for later'}: ${esc(it.title)}" title="${saved ? 'Remove from Saved' : 'Save for later'}">${I('save', saved)}</button>
        ${S.tab === 'saved' ? '' : `<button class="x" data-act="dislike" data-id="${esc(it.id)}" aria-label="Not interested: ${esc(it.title)}" title="Not interested">${I('close')}</button>`}
      </span>
    </div>`;
  }
  function sourceHtml(it) {
    const official = it.trust === 'official' && it.category !== 'outage' ? ' <span class="official" title="From the company or project itself">✓ Official</span>' : '';
    const also = it.alsoOn?.length ? ` · <span class="also" title="Also reported by ${esc(it.alsoOn.join(', '))}">+${it.alsoOn.length} source${it.alsoOn.length > 1 ? 's' : ''}</span>` : '';
    return `${esc(it.source)}${official} · ${ago(sortKey(it))}${also}`;
  }

  /** "What do you care about?" Every tap is saved at once. */
  function pickerHtml() {
    const f = follows();
    const chip = (kind, key, label) => {
      const on = f[kind].includes(key);
      return `<button class="chip ${on ? 'on' : ''}" data-act="follow" data-kind="${kind}" data-key="${key}" aria-pressed="${on}">${label}</button>`;
    };
    return `<div class="list picker">
      <h2>What do you care about?</h2>
      <p>Tap a few. Boop puts that news first.</p>
      <h3>Companies</h3><div class="wrapchips">${Object.entries(COMPANIES).map(([k, l]) => chip('companies', k, l)).join('')}</div>
      <h3>Topics</h3><div class="wrapchips">${Object.entries(TOPICS).map(([k, l]) => chip('topics', k, l)).join('')}</div>
      <button class="ask" role="switch" data-act="notify" aria-checked="${!!S.settings.notifications}"><span>Notify me about big launches and outages</span><i></i></button>
    </div>
    <footer class="foot"><button class="cta wide ${followCount() ? '' : 'ghost'}" data-act="picked">${followCount() ? 'Show my news' : S.settings.onboarded ? 'Show me everything' : 'Skip for now'}</button></footer>`;
  }

  function cardHtml() {
    const all = visibleItems();
    const newSince = S.newSince ?? S.lastSeenAt;
    const picking = S.tab === 'you' && (S.picking || !S.settings.onboarded);
    const rows = (S.tab === 'you' ? ranked('forYou')
      : S.tab === 'saved' ? S.saved.map((it) => ({ it: { ...it, seed: true }, why: '' }))
      : all.filter((i) => S.filter === 'all' || i.category === S.filter).map((it) => ({ it, why: '' }))).slice(0, S.tab === 'saved' ? 100 : 40);

    const prevIds = S.renderedIds;
    S.renderedIds = new Set(rows.map((r) => r.it.id));
    let body;
    if (rows.length) body = rows.map((r) => rowHtml(r, newSince, prevIds && !prevIds.has(r.it.id))).join('');
    else if (S.tab === 'saved') body = `<div class="empty"><div class="big">${I('save')}</div><p>Nothing saved yet.<br>Tap the bookmark on a story to keep it here.</p></div>`;
    else if (!S.lastPoll) body = '<div class="empty"><div class="skel"></div><div class="skel"></div><div class="skel short"></div><p>Gathering the latest from 30 AI sources…</p></div>';
    else body = `<div class="empty"><div class="coin big-face">${FACE('sleepy')}</div><p>All quiet here${S.tab === 'all' && S.filter !== 'all' ? ` in ${esc(CATS[S.filter].label)}` : ''}.<br>New updates appear automatically.</p></div>`;

    const tab = (key, label) => `<button class="tab ${S.tab === key ? 'on' : ''}" role="tab" data-act="tab" data-key="${key}" aria-selected="${S.tab === key}">${label}</button>`;
    const chips = ['all', ...ORDER.filter(catOn)].map((c) =>
      `<button class="chip ${S.filter === c ? 'on' : ''}" data-act="filter" data-cat="${c}" aria-pressed="${S.filter === c}">${c === 'all' ? 'All' : CATS[c].label}</button>`).join('');
    const more = nextStories().length;

    return `<section class="card ${S.animateOpen ? 'opening' : ''}" role="complementary" aria-label="AI Boop, live AI news">
      <header class="head" data-drag>
        <span class="coin ${mood(newSince)}">${FACE(mood(newSince))}${trouble(all) ? ALERT : ''}</span>
        <span class="brand"><b>AI Boop</b><span class="status">${statusLine()}</span></span>
        <button class="ib ${S.syncStatus?.state === 'syncing' ? 'spin' : ''}" data-act="refresh" aria-label="Refresh now" title="Refresh now">${I('refresh')}</button>
        <button class="ib" data-act="menu" aria-label="More options" aria-expanded="${S.menuOpen}" title="More">${I('more')}</button>
        <button class="ib" data-act="minimize" aria-label="Minimize (Alt+Shift+B)" title="Minimize (Alt+Shift+B)">${I('min')}</button>
      </header>
      ${S.menuOpen ? `<div class="menu" role="menu">
        <button role="menuitem" data-act="pick">Choose your interests</button>
        <button role="menuitem" data-act="options">Settings and sources</button>
        <button role="menuitem" data-act="hide-site">Hide on ${esc(HOST)}</button>
        <button role="menuitem" data-act="feedback">Send feedback</button>
      </div>` : ''}
      ${picking ? pickerHtml() : `
      ${S.tab === 'you' ? `<div class="hello"><h2>${greeting()}</h2><p>${summaryLine(all)}</p></div>` : ''}
      <div class="tabs"><div class="seg" role="tablist" aria-label="Which news">
        ${tab('you', 'For you')}${tab('all', 'Everything')}${tab('saved', `Saved${S.saved.length ? ` <i>${S.saved.length}</i>` : ''}`)}</div>
        ${S.tab === 'you' ? `<button class="ib tune" data-act="pick" aria-label="Choose your interests" title="Choose your interests">${I('tune')}</button>` : ''}
      </div>
      ${S.tab === 'all' ? `<nav class="chips" aria-label="Filter by category">${chips}</nav>` : ''}
      <div class="list">${body}</div>
      <footer class="foot">
        <button class="cta wide ${more ? '' : 'ghost'}" data-act="catchup" ${all.length ? '' : 'disabled'}>${more ? `Catch me up <small>${more} ${more === 1 ? 'story' : 'stories'}, ${more * 6} seconds</small>` : 'You’re all caught up <small>play again</small>'}</button>
        <button class="ib brief" data-act="ask" aria-label="Ask Boop a question" title="Ask Boop">${I('chat')}</button>
        <button class="ib brief" data-act="brief" aria-label="Summarize today" title="Summarize today">${I('spark', true)}</button>
      </footer>`}
    </section>`;
  }

  // ---------- "Catch me up": one story at a time ----------
  function taleHtml() {
    const t = S.tale, done = t.i >= t.items.length;
    const bars = t.items.map((_, k) => `<i class="${k < t.i || done ? 'full' : k === t.i ? 'now' : ''}"></i>`).join('');
    const top = `<div class="bars" aria-hidden="true">${bars}</div>`;
    const shut = `<button class="ib" data-act="tale-close" aria-label="Close" title="Close (Esc)">${I('close')}</button>`;
    if (done) {
      return `<section class="card tale ${t.turned ? 'turn' : ''}" role="complementary" aria-label="AI Boop, catch me up">${top}
        <div class="talehead" data-drag><span></span>${shut}</div>
        <div class="finish"><div class="coin hero excited">${FACE('excited')}</div><h2 tabindex="-1">You’re all caught up</h2>
          <p>${t.items.length} ${t.items.length === 1 ? 'story' : 'stories'} in ${t.secs < 90 ? `${t.secs} second${t.secs === 1 ? '' : 's'}` : `${Math.round(t.secs / 60)} minutes`}. Boop will tell you when there is more.</p></div>
        <footer class="foot"><button class="cta ghost" data-act="brief">Full daily brief</button><button class="cta" data-act="tale-close">Done</button></footer></section>`;
    }
    const { it, why } = t.items[t.i], saved = isSaved(it.id);
    const down = it.status === 'active', feels = it.category === 'launch' || it.hot ? 'excited' : 'curious';   // Boop reacts to the story
    return `<section class="card tale ${t.turned ? 'turn' : ''}" role="complementary" aria-label="AI Boop, catch me up">${top}
      <div class="talehead" data-drag><span class="kind">${ICON(it.category)} ${it.status === 'active' ? '<b class="bad">Service problem, live now</b>' : esc({ outage: 'Outage', launch: 'Launch', research: 'Research paper', curators: 'Expert pick', trending: 'Hot discussion', breaking: 'Breaking news', tools: 'Dev tools', opensource: 'Open source' }[it.category] || '')}</span>
        <span class="of">${t.i + 1} of ${t.items.length}</span>${shut}</div>
      <div class="story" aria-live="polite">${down ? `<span class="glyph" aria-hidden="true">${ICON('outage')}</span>` : `<span class="coin teller ${feels}">${FACE(feels)}</span>`}<h2 tabindex="-1">${esc(it.title)}</h2><p class="meta">${sourceHtml(it)}</p>${it.meta ? `<p class="meta">${esc(it.meta)}</p>` : ''}${why ? `<p class="why">${esc(why)}</p>` : ''}
        <a class="read" data-act="tale-read" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener noreferrer">Read the full story ${I('open')}</a></div>
      <footer class="foot">
        <button class="ib lg" data-act="tale-prev" aria-label="Previous story" title="Previous (←)" ${t.i ? '' : 'disabled'}>${I('prev')}</button>
        <button class="ib lg ${saved ? 'on' : ''}" data-act="save" data-id="${esc(it.id)}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from Saved' : 'Save for later'}" title="${saved ? 'Saved' : 'Save for later'}">${I('save', saved)}</button>
        ${canTalk ? `<button class="ib lg ${t.talking ? 'on' : ''}" data-act="tale-listen" aria-pressed="${!!t.talking}" aria-label="${t.talking ? 'Stop reading aloud' : 'Read the stories aloud'}" title="${t.talking ? 'Stop' : 'Listen'}">${I(t.talking ? 'stop' : 'listen')}</button>` : ''}
        <button class="cta next" data-act="tale-next">${t.i === t.items.length - 1 ? 'Finish' : 'Next'} ${I('next')}</button>
      </footer></section>`;
  }

  function startTale() {
    let items = nextStories();
    if (!items.length) items = ranked('top').slice(0, STORIES);      // "play again"
    if (!items.length) return false;
    if (canTalk) speechSynthesis.getVoices();             // Chrome loads the voice list in the background
    S.tale = { items, i: 0, start: Date.now(), secs: 0, talking: false, turned: true };
    S.menuOpen = false;
    hideToast();
    remember();
    render();
    shadow.querySelector('.story h2')?.focus({ preventScroll: true });
    return true;
  }
  /** Note which stories were told, so the next round starts after them. `at` is set only once the round is finished. */
  function remember(finished) {
    const t = S.tale, old = S.caughtUp || {};
    const ids = [...new Set([...(old.ids || []), ...t.items.slice(0, t.i + 1).map((x) => x.it.id)])].slice(-300);
    S.caughtUp = { at: finished ? Date.now() : old.at || 0, ids };
    store({ 'ui.caughtUp': S.caughtUp });
  }
  function turn(step) {
    const t = S.tale;
    if (!t || t.i + step < 0 || t.i >= t.items.length) return;
    t.i += step; t.turned = true;
    const done = t.i >= t.items.length;
    if (done) t.secs = Math.max(1, Math.round((Date.now() - t.start) / 1000));
    remember(done);
    if (done) hush(); else if (t.talking) say();
    render();
    shadow.querySelector('.tale h2')?.focus({ preventScroll: true });
  }
  function endTale() {
    hush();
    S.tale = null; S.renderedIds = null;
    render();
    shadow.querySelector('[data-act="catchup"]')?.focus({ preventScroll: true });
  }

  // Listen: the computer's own voice reads each story, then moves on to the next, like a tiny podcast.
  const canTalk = typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
  let voiceRun = 0, speech = null;       // `speech` keeps the utterance alive: Chrome drops its events otherwise
  function say() {
    const t = S.tale, { it } = t.items[t.i], run = ++voiceRun;
    if (speech) speechSynthesis.cancel();
    const hours = Math.round((Date.now() - sortKey(it)) / 3600e3);
    const when = it.status === 'active' ? 'happening now' : hours < 1 ? 'just now' : hours === 1 ? 'an hour ago' : hours < 24 ? `${hours} hours ago` : hours < 48 ? 'yesterday' : `${Math.round(hours / 24)} days ago`;
    speech = new SpeechSynthesisUtterance(`${it.title}. From ${it.source}, ${when}.`);
    speech.lang = 'en-US';
    // A voice that lives on this computer, so headlines aren't sent to an online voice service.
    const voices = speechSynthesis.getVoices().filter((v) => v.localService && /^en/i.test(v.lang));
    const voice = voices.find((v) => v.default) || voices.find((v) => /^en-US/i.test(v.lang)) || voices[0];
    if (voice) speech.voice = voice;
    speech.onend = () => { if (run === voiceRun && S.tale?.talking) setTimeout(() => { if (run === voiceRun && S.tale?.talking) turn(1); }, 450); };
    speech.onerror = (e) => {
      if (run !== voiceRun || e.error === 'canceled' || e.error === 'interrupted') return;
      hush(); render(); showToast('Listening isn’t available in this browser right now.');
    };
    speechSynthesis.speak(speech);
  }
  function hush() {
    voiceRun++;
    if (S.tale) S.tale.talking = false;
    if (speech) { speechSynthesis.cancel(); speech = null; }     // only ever stops our own voice, not the page's
  }

  /** Boop's eyes follow the mouse a little. */
  let gaze = { x: 0, y: 0 }, gazeFrame = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function look() { host.style.setProperty('--gx', gaze.x.toFixed(2)); host.style.setProperty('--gy', gaze.y.toFixed(2)); }
  addEventListener('pointermove', (e) => {
    if (gazeFrame || calm.matches || !S.loaded) return;
    gazeFrame = requestAnimationFrame(() => {
      gazeFrame = 0;
      const coin = shadow.querySelector('.face')?.getBoundingClientRect();
      if (!coin?.width) return;
      const dx = e.clientX - coin.x - coin.width / 2, dy = e.clientY - coin.y - coin.height / 2, d = Math.hypot(dx, dy) || 1, r = Math.min(1, d / 160);
      gaze = { x: (dx / d) * r, y: (dy / d) * r };
      look();
    });
  }, { passive: true });

  // ---------- interactions ----------
  shadow.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (!t) { if (S.menuOpen && !e.target.closest('.menu')) { S.menuOpen = false; render(); } return; }
    if (dragMoved) { dragMoved = false; return; }
    const act = t.dataset.act;
    if (act === 'expand') { setMinimized(false); return; }
    if (act === 'minimize') { setMinimized(true); return; }
    if (act === 'tab') { S.tab = t.dataset.key; S.picking = false; S.renderedIds = null; S.resetScroll = true; render(); return; }
    if (act === 'pick') { S.tab = 'you'; S.picking = true; S.menuOpen = false; S.resetScroll = true; render(); return; }
    if (act === 'follow') { follow(t.dataset.kind, t.dataset.key); return; }
    if (act === 'notify') {
      const on = !S.settings.notifications;
      S.settings = { ...S.settings, notifications: on };
      patchSettings((s) => ({ ...s, notifications: on }));
      render(); return;
    }
    if (act === 'picked') {
      S.picking = false; S.settings = { ...S.settings, onboarded: true }; S.renderedIds = null; S.resetScroll = true;
      patchSettings((s) => ({ ...s, onboarded: true }));
      render(); return;
    }
    if (act === 'save') { e.preventDefault(); toggleSave(t.dataset.id); return; }
    if (act === 'undo-save') { hideToast(); toggleSave(t.dataset.id); return; }
    if (act === 'catchup') { startTale(); return; }
    if (act === 'tale-next') { turn(1); return; }
    if (act === 'tale-prev') { turn(-1); return; }
    if (act === 'tale-close') { endTale(); return; }
    if (act === 'tale-read') { if (S.tale?.talking) { hush(); setTimeout(render, 0); } return; }
    if (act === 'tale-listen') {
      if (S.tale.talking) hush(); else { S.tale.talking = true; say(); }
      render(); return;
    }
    if (act === 'filter') { S.filter = t.dataset.cat; S.renderedIds = null; S.resetScroll = true; render(); return; }
    if (act === 'refresh') {
      S.syncStatus = { state: 'syncing' };
      render();
      send({ type: 'refresh' }).then(async () => {
        if (!alive()) return;
        apply(await chrome.storage.local.get(['syncStatus', 'lastPoll']));
        renderStatus();
      }).catch(() => {});
      return;
    }
    if (act === 'menu') { S.menuOpen = !S.menuOpen; render(); return; }
    if (act === 'ask') { send({ type: 'openAsk' }); return; }
    if (act === 'brief') { send({ type: 'openBrief' }); return; }
    if (act === 'options') { S.menuOpen = false; render(); send({ type: 'openOptions' }); return; }
    if (act === 'feedback') { S.menuOpen = false; render(); send({ type: 'openOptions', section: 'feedback' }); return; }
    if (act === 'hide-site') {
      S.menuOpen = false;
      patchSettings((s) => ({ ...s, hiddenSites: [...new Set([...(s.hiddenSites || []), HOST])] }));
      return;
    }
    if (act === 'dislike') { e.preventDefault(); dislike(t.dataset.id); return; }
    if (act === 'undo-hide') {
      const src = t.dataset.src, left = (S.dislikes[src] || 0) - 1;
      S.hidden = S.hidden.filter((id) => id !== t.dataset.id);
      S.dislikes = { ...S.dislikes, [src]: left };
      if (left <= 0) delete S.dislikes[src];             // a slip of the finger is not feedback
      store({ 'feedback.hidden': S.hidden, 'feedback.dislikes': S.dislikes });
      hideToast(); render(); return;
    }
    if (act === 'mute-source') {
      const id = t.dataset.src;
      patchSettings((s) => ({ ...s, disabledSources: [...new Set([...(s.disabledSources || []), id])] }));
      showToast(`Muted ${esc(t.dataset.name)}. You can turn it back on in Settings.`);
    }
  });

  function dislike(id) {
    const it = S.items.find((i) => i.id === id);
    if (!it) return;
    S.hidden = [...new Set([...S.hidden, id])].slice(-500);
    S.dislikes = { ...S.dislikes, [it.sourceId]: (S.dislikes[it.sourceId] || 0) + 1 };
    store({ 'feedback.hidden': S.hidden, 'feedback.dislikes': S.dislikes });
    render();
    const undo = `<button data-act="undo-hide" data-id="${esc(id)}" data-src="${esc(it.sourceId)}">Undo</button>`;
    // Learn from feedback: after every 3rd "not interested" on one source, offer to mute it.
    if (S.dislikes[it.sourceId] % 3 === 0) {
      showToast(`Not into ${esc(it.source)}? <button data-act="mute-source" data-src="${esc(it.sourceId)}" data-name="${esc(it.source)}">Mute it</button> ${undo}`, 8000);
    } else {
      showToast(`Hidden. ${undo}`, 5000);
    }
  }

  function follow(kind, key) {
    const flip = (s) => {
      const f = { companies: [], topics: [], ...(s.follows || {}) }, on = !f[kind].includes(key);
      const out = { ...s, follows: { ...f, [kind]: on ? [...f[kind], key] : f[kind].filter((k) => k !== key) } };
      // Following a topic whose category was switched off in Settings switches it back on.
      if (on && kind === 'topics' && s.categories?.[key] === false) out.categories = { ...s.categories, [key]: true };
      return out;
    };
    const want = !follows()[kind].includes(key);
    S.settings = flip(S.settings);                        // show the tap right away, then save it
    patchSettings((s) => ((s.follows?.[kind] || []).includes(key) === want ? s : flip(s)));
    render();
  }

  /** Saved stories are kept as full copies: the news itself is cleaned up after 7 days. */
  let lastRemoved = null;
  async function toggleSave(id) {
    const { 'ui.saved': now = [] } = alive() ? await chrome.storage.local.get('ui.saved').catch(() => ({})) : {};
    const had = now.find((x) => x.id === id);
    const src = S.items.find((x) => x.id === id) || S.tale?.items.find((x) => x.it.id === id)?.it || (lastRemoved?.id === id ? lastRemoved : null);
    if (!had && !src) return;
    if (had) lastRemoved = had;
    const { title, url, source, sourceId, category, trust, ts, rankTs, savedAt } = src || {};
    S.saved = had ? now.filter((x) => x.id !== id) : [{ id, title, url, source, sourceId, category, trust, ts, rankTs, savedAt: savedAt || Date.now() }, ...now].slice(0, 100);
    store({ 'ui.saved': S.saved });
    render();
    if (S.tale) return;                                   // the bookmark fills in; no toast over the story
    showToast(had ? `Removed from Saved. <button data-act="undo-save" data-id="${esc(id)}">Undo</button>` : 'Saved. Find it in the Saved tab.');
  }

  let toastTimer;
  function showToast(html, ms = 4000) {
    toastEl.innerHTML = html;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() { toastEl.classList.remove('show'); }

  function setMinimized(min) {
    const hadFocus = !!shadow.activeElement;
    S.minimized = min;
    S.menuOpen = false;
    if (min) { hush(); S.tale = null; S.picking = false; }
    if (!min) { S.newSince = S.lastSeenAt; S.animateOpen = true; S.renderedIds = null; scheduleSeen(); }
    store({ 'ui.minimized': min });
    render();
    if (hadFocus) shadow.querySelector(min ? '[data-act="expand"]' : '[data-act="minimize"]')?.focus({ preventScroll: true });
  }

  // Mark updates as seen once the open card has been on screen for a moment.
  let seenTimer;
  function scheduleSeen() {
    clearTimeout(seenTimer);
    if (S.minimized || !isShown() || !unreadCount()) return;
    seenTimer = setTimeout(() => {
      if (!S.minimized && isShown() && document.visibilityState === 'visible' && document.hasFocus()) store({ 'ui.lastSeenAt': Date.now() });
    }, 2500);
  }

  shadow.addEventListener('keydown', (e) => {
    if (S.tale && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      if (!(e.key === 'ArrowRight' && S.tale.i >= S.tale.items.length)) turn(e.key === 'ArrowRight' ? 1 : -1);
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (S.tale) { endTale(); return; } if (S.menuOpen) { S.menuOpen = false; render(); } else setMinimized(true); }
  });

  // ---------- dragging (header or bubble) ----------
  let drag = null, dragMoved = false;
  shadow.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('[data-drag], .bubble');
    if (!handle || (e.target.closest('button') && !e.target.closest('.bubble')) || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, right: parseFloat(host.style.right), bottom: parseFloat(host.style.bottom), id: e.pointerId };
    dragMoved = false;
  });
  addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!e.buttons) { endDrag(e); return; }              // the mouse-up happened where we couldn't see it
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!dragMoved && Math.hypot(dx, dy) < 5) return;
    // Capture, so an iframe under the pointer can't swallow the rest of the drag.
    if (!dragMoved) { try { host.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } }
    dragMoved = true;
    S.pos = { right: drag.right - dx, bottom: drag.bottom - dy };
    place();
  }, true);
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    if (dragMoved) {
      S.pos = { right: parseFloat(host.style.right), bottom: parseFloat(host.style.bottom) };
      store({ 'ui.pos': S.pos });
      setTimeout(() => { dragMoved = false; }, 0);
    }
  }
  addEventListener('pointerup', endDrag, true);
  addEventListener('pointercancel', endDrag, true);
  // Clicking anywhere on the page closes the ⋯ menu.
  addEventListener('pointerdown', (e) => { if (S.menuOpen && e.target !== host) { S.menuOpen = false; render(); } }, true);
  addEventListener('resize', place);
  document.addEventListener('fullscreenchange', render);
  addEventListener('online', render);
  addEventListener('offline', render);
  const statusTimer = setInterval(() => { if (!S.minimized && document.visibilityState === 'visible') renderStatus(); }, 30000);

  // Some sites (single-page apps) rebuild <body>/<html> and throw our element away: put it back.
  const watchdog = setInterval(() => {
    if (!alive()) { teardown(); return; }
    if (S.loaded && !host.isConnected) { document.documentElement.appendChild(host); render(); }
  }, 3000);

  /** The extension was updated or removed: this copy is dead, so take the card away instead of leaving dead buttons. */
  function teardown() {
    hush();
    clearInterval(statusTimer); clearInterval(watchdog); clearTimeout(seenTimer);
    host.remove();
  }

  // ---------- the "boop" ----------
  let audioCtx;
  function boop() {
    const b = shadow.querySelector('.bubble, .head .coin');
    if (b && !matchMedia('(prefers-reduced-motion: reduce)').matches) { b.classList.remove('booping'); void b.offsetWidth; b.classList.add('booping'); }
    if (S.settings.sound && document.visibilityState === 'visible' && document.hasFocus()) {
      try {
        audioCtx ||= new AudioContext();
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(880, audioCtx.currentTime);
        o.frequency.exponentialRampToValueAtTime(440, audioCtx.currentTime + 0.18);
        g.gain.setValueAtTime(0.08, audioCtx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.22);
        o.connect(g).connect(audioCtx.destination);
        o.start(); o.stop(audioCtx.currentTime + 0.25);
      } catch { /* audio not allowed until the user interacts with the page — that's fine */ }
    }
  }

  // ---------- data ----------
  function apply(data) {
    if ('items' in data) S.items = data.items || [];
    if ('settings' in data) S.settings = data.settings || {};
    if ('syncStatus' in data) S.syncStatus = data.syncStatus;
    if ('lastPoll' in data) S.lastPoll = data.lastPoll || 0;
    if ('ui.pos' in data && data['ui.pos']) S.pos = data['ui.pos'];
    if ('ui.minimized' in data) S.minimized = !!data['ui.minimized'];
    if ('ui.lastSeenAt' in data) S.lastSeenAt = data['ui.lastSeenAt'] || 0;
    if ('feed' in data) S.feed = data.feed || null;
    if ('ui.saved' in data) S.saved = data['ui.saved'] || [];
    if ('ui.caughtUp' in data) S.caughtUp = data['ui.caughtUp'] || null;
    if ('feedback.hidden' in data) S.hidden = data['feedback.hidden'] || [];
    if ('feedback.dislikes' in data) S.dislikes = data['feedback.dislikes'] || {};
  }

  chrome.storage.local.get(KEYS).then((data) => {
    apply(data);
    if (data['ui.minimized'] === undefined) S.minimized = !!S.settings.startMinimized;
    S.newSince = S.lastSeenAt;
    S.loaded = true;
    document.documentElement.appendChild(host);
    render();
    scheduleSeen();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !alive()) return;
    const before = unreadCount();
    const data = {};
    for (const k of KEYS) if (k in changes) data[k] = changes[k].newValue;
    if (!Object.keys(data).length) return;
    apply(data);
    // Status-only changes (every poll) just refresh the status line.
    if (Object.keys(data).every((k) => k === 'lastPoll' || k === 'syncStatus')) { renderStatus(); return; }
    render();
    // Only news makes it boop, not a filter or an Undo that brings old rows back.
    if (changes.items && isShown() && unreadCount() > before) boop();
    if (!('ui.lastSeenAt' in data)) scheduleSeen();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'whichSite') reply({ host: HOST });  // for the popup's "Show on <site>" switch
    if (msg?.type === 'toggleCard' && isShown()) setMinimized(!S.minimized);
    if (msg?.type === 'catchUp') {                        // from the toolbar popup
      if (!isShown()) { reply({ ok: false }); return; }
      if (S.minimized) setMinimized(false);
      reply({ ok: !!S.tale || startTale() });
    }
  });

  // Back on this tab: what was seen meanwhile is no longer NEW, and what's on screen now counts as seen.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !S.loaded) return;
    S.newSince = S.lastSeenAt;
    render();
    scheduleSeen();
  });
  addEventListener('focus', scheduleSeen);

  // ---------- styles ----------
  function STYLES() {
    return `
    :host { all: initial; }
    @media print { :host { display: none !important; } }
    * { box-sizing: border-box; }
    /* Quiet glass: neutral materials, the system font, one blue accent. Red is only for service problems. */
    .root, .toast {
      --bg: rgba(252, 252, 253, .93); --solid: #fff; --fg: #1d1d1f; --fg2: #636366; --line: rgba(60, 60, 67, .13);
      --fill: rgba(120, 120, 128, .12); --fill2: rgba(120, 120, 128, .2); --knob: #fff;
      --blue: #0071e3; --accent: #0066cc; --red: #c9000f; --green: #1d7a35; --orange: #b04a00;
      --shadow: 0 24px 64px -16px rgba(0, 0, 0, .28), 0 2px 10px rgba(0, 0, 0, .07), 0 0 0 .5px rgba(0, 0, 0, .12);
      --ease: cubic-bezier(.32, .72, 0, 1);
      font: 13px/1.4 -apple-system, system-ui, "Segoe UI", Roboto, sans-serif; color: var(--fg);
      -webkit-font-smoothing: antialiased;
    }
    @media (prefers-color-scheme: dark) {
      .root, .toast { --bg: rgba(28, 28, 30, .95); --solid: #2c2c2e; --fg: #f5f5f7; --fg2: #a1a1a6; --line: rgba(120, 120, 128, .28);
        --fill: rgba(120, 120, 128, .24); --fill2: rgba(120, 120, 128, .36); --knob: #636366;
        --accent: #4da3ff; --red: #ff6961; --green: #30d158; --orange: #ffa94d;
        --shadow: 0 28px 72px -12px rgba(0, 0, 0, .7), 0 0 0 .5px rgba(255, 255, 255, .16); }
    }
    @media (prefers-reduced-transparency: reduce) { .root { --bg: #fff; } }
    @media (prefers-reduced-transparency: reduce) and (prefers-color-scheme: dark) { .root { --bg: #1c1c1e; } }
    button { font: inherit; color: inherit; cursor: pointer; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    h2, h3, p { margin: 0; }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

    /* Boop: a smooth graphite bead */
    .bubble, .coin { color: #fff; background: radial-gradient(circle at 32% 18%, #6b6b70 0%, #38383b 42%, #1c1c1e 100%); box-shadow: inset 0 0 0 .5px rgba(255, 255, 255, .22), inset 0 .5px 1px rgba(255, 255, 255, .3); border-radius: 50%; display: grid; place-items: center; flex: none; }
    .coin { position: relative; width: 36px; height: 36px; }
    .bubble { position: relative; width: 56px; height: 56px; border: 0; padding: 0; touch-action: none; box-shadow: inset 0 0 0 .5px rgba(255, 255, 255, .22), inset 0 .5px 1px rgba(255, 255, 255, .3), var(--shadow); transition: transform .35s var(--ease); }
    .bubble:hover { transform: scale(1.06); }
    .bubble:active { transform: scale(.96); }
    .face { width: 100%; height: 100%; display: block; }
    .eyes { transform: translate(calc(var(--gx, 0) * 3px), calc(var(--gy, 0) * 2.5px)); transition: transform .12s ease-out; }
    .eyes > * { transform-box: fill-box; transform-origin: center; animation: blink-eyes 5.5s infinite; }
    .sleepy .eyes > * { animation: none; } .sleepy .eyes { transform: none; }
    .sleepy .face { animation: breathe 4s ease-in-out infinite; }
    .excited .face { animation: hop 2.4s ease-in-out infinite; }
    @keyframes blink-eyes { 0%, 94%, 100% { transform: scaleY(1); } 97% { transform: scaleY(.1); } }
    @keyframes breathe { 50% { transform: translateY(1px) scale(.97); } }
    @keyframes hop { 0%, 70%, 100% { transform: none; } 80% { transform: translateY(-2px); } 90% { transform: translateY(.5px); } }
    .count { position: absolute; top: -3px; right: -3px; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 10px;
      background: var(--blue); color: #fff; font-size: 11px; font-weight: 600; line-height: 20px; text-align: center; font-variant-numeric: tabular-nums; }
    /* a service problem: a small red mark next to Boop */
    .alert { position: absolute; right: -2px; bottom: -2px; width: 14px; height: 14px; border-radius: 50%; background: #e30013; color: #fff; font-size: 10px; font-weight: 700; line-height: 14px; text-align: center; box-shadow: 0 0 0 2px var(--solid); }
    .bubble .alert { width: 18px; height: 18px; font-size: 12px; line-height: 18px; }
    .booping { animation: boop .6s var(--ease); }
    @keyframes boop { 0%, 100% { transform: scale(1); } 35% { transform: scale(1.16); } 70% { transform: scale(.97); } }

    /* card */
    .card { position: relative; width: 368px; max-width: calc(100vw - 16px); background: var(--bg); border-radius: 22px;
      box-shadow: var(--shadow); overflow: hidden; display: flex; flex-direction: column; height: min(540px, calc(100vh - 16px));
      -webkit-backdrop-filter: blur(40px) saturate(1.8); backdrop-filter: blur(40px) saturate(1.8); }
    .card.opening { animation: pop .38s var(--ease); transform-origin: bottom right; }
    @keyframes pop { from { transform: scale(.92); opacity: 0; } to { transform: none; opacity: 1; } }
    .head { display: flex; align-items: center; gap: 10px; padding: 14px 14px 10px 16px; cursor: grab; user-select: none; touch-action: none; }
    .head .ib + .ib { margin-left: -4px; }
    .head:active { cursor: grabbing; }
    .brand { display: flex; flex-direction: column; flex: 1; min-width: 0; gap: 1px; }
    .brand b { font-size: 15px; font-weight: 600; line-height: 1.2; letter-spacing: -.01em; }
    .status { font-size: 11px; color: var(--fg2); display: flex; align-items: center; gap: 5px; white-space: nowrap; }
    .dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex: none; }
    .dot.live { background: #30b850; } .dot.warn { background: #ff9f0a; } .dot.off { background: #8e8e93; }
    .ib { width: 28px; height: 28px; padding: 0; border: 0; border-radius: 50%; background: var(--fill); color: var(--fg2); flex: none; display: grid; place-items: center; transition: background .2s, color .2s; }
    .ib svg { display: block; width: 15px; height: 15px; }
    .ib:disabled { opacity: .35; cursor: default; }
    .ib.lg { width: 40px; height: 40px; } .ib.lg svg { width: 18px; height: 18px; }
    .ib.on { color: var(--accent); }
    .ib:not(:disabled):hover { background: var(--fill2); color: var(--fg); }
    .ib.spin svg { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    .hello { padding: 6px 16px 14px; }
    .hello h2, .picker h2, .finish h2, .story h2 { font-size: 24px; font-weight: 700; line-height: 1.18; letter-spacing: -.022em; outline: none; }
    .hello p { color: var(--fg2); font-size: 13px; margin-top: 3px; }
    .bad { color: var(--red); font-weight: 500; }
    /* segmented control */
    .tabs { display: flex; align-items: center; gap: 8px; padding: 0 14px 12px 16px; flex: none; }
    .seg { display: flex; flex: 1; padding: 2px; border-radius: 10px; background: var(--fill); }
    .tab { flex: 1; border: 0; background: transparent; border-radius: 8px; height: 28px; padding: 0 6px; font-size: 12.5px; font-weight: 500; color: var(--fg); white-space: nowrap; transition: background .2s; }
    .tab:not(.on):hover { background: var(--fill); }
    .tab.on { font-weight: 600; background: var(--knob); box-shadow: 0 2px 6px rgba(0, 0, 0, .1), 0 0 0 .5px rgba(0, 0, 0, .05); }
    .tab i { font-style: normal; font-weight: 400; color: var(--fg2); margin-left: 2px; } .tab.on i { color: inherit; opacity: .75; }
    .tune { width: 32px; height: 32px; }

    .menu { position: absolute; right: 14px; top: 50px; z-index: 2; background: var(--solid); border-radius: 14px;
      box-shadow: var(--shadow); padding: 5px; display: flex; flex-direction: column; min-width: 220px; transform-origin: top right; animation: pop .22s var(--ease); }
    .menu button { text-align: left; border: 0; background: transparent; padding: 9px 11px; border-radius: 9px; font-size: 13px; }
    .menu button:hover { background: var(--fill); }

    .chips { display: flex; gap: 6px; padding: 0 16px 12px; overflow-x: auto; scrollbar-width: none; flex: none;
      /* fade on the right edge hints that more filters are one scroll away */
      -webkit-mask-image: linear-gradient(to right, #000 82%, transparent); mask-image: linear-gradient(to right, #000 82%, transparent); }
    .chips.end { -webkit-mask-image: none; mask-image: none; }
    .chips::-webkit-scrollbar { display: none; }
    .chip { border: 0; background: var(--fill); border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 500; white-space: nowrap; color: var(--fg); transition: background .2s; }
    .chip:hover { background: var(--fill2); }
    .chip.on { background: var(--blue); color: #fff; }

    .list { overflow-y: auto; flex: 1; border-top: .5px solid var(--line); overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--fill2) transparent; }
    .item { position: relative; }
    .item + .item::before { content: ""; position: absolute; left: 58px; right: 0; top: 0; height: .5px; background: var(--line); }
    .item.enter { animation: slidein .45s var(--ease); }
    @keyframes slidein { from { transform: translateX(16px); opacity: 0; } to { transform: none; opacity: 1; } }
    .link { display: flex; gap: 12px; padding: 12px 16px; color: inherit; text-decoration: none; align-items: flex-start; transition: background .2s; }
    .link:hover { background: var(--fill); }
    .ic { flex: none; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: var(--fg2); background: var(--fill); margin-top: 1px; }
    .ic svg { width: 17px; height: 17px; display: block; }
    .ic.bad, .glyph { color: var(--red); background: color-mix(in srgb, var(--red) 12%, transparent); }
    .txt { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
    .title { font-weight: 600; font-size: 13.5px; line-height: 1.35; letter-spacing: -.006em; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .meta, .why { font-size: 11.5px; color: var(--fg2); }
    .meta { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .official { white-space: nowrap; color: var(--accent); }
    .tag { flex: none; margin-top: 2px; font-size: 11px; font-weight: 600; line-height: 1.4; white-space: nowrap; }
    .tag.new { position: relative; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: var(--blue); }
    .tag.hot { color: var(--orange); } .tag.ok { color: var(--green); } .tag.live { color: var(--red); }
    .acts { position: absolute; top: 8px; right: 10px; display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: var(--solid); box-shadow: 0 2px 10px rgba(0, 0, 0, .14), 0 0 0 .5px var(--line); opacity: 0; transition: opacity .2s; }
    .item:hover .acts, .acts:focus-within { opacity: 1; }
    .x { width: 26px; height: 26px; border: 0; border-radius: 50%; background: transparent; color: var(--fg2); display: grid; place-items: center; padding: 0; }
    .x svg { width: 15px; height: 15px; }
    .x:hover { background: var(--fill); color: var(--fg); } .x.on { color: var(--accent); }

    .picker { padding: 10px 16px 12px; border-top: 0; }
    .picker p { color: var(--fg2); margin-top: 2px; }
    .picker h3 { font-size: 12px; font-weight: 600; line-height: 1; color: var(--fg2); margin: 13px 0 7px; }
    .wrapchips { display: flex; flex-wrap: wrap; gap: 6px; }
    .wrapchips .chip { padding: 6px 12px; font-size: 12.5px; }
    .ask { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; margin-top: 13px; padding: 11px 0 0; border: 0; border-top: .5px solid var(--line); background: transparent; text-align: left; }
    .ask i { position: relative; flex: none; width: 38px; height: 23px; border-radius: 12px; background: var(--fill2); transition: background .25s; }
    .ask i::after { content: ""; position: absolute; top: 2px; left: 2px; width: 19px; height: 19px; border-radius: 50%; background: #fff; box-shadow: 0 2px 5px rgba(0, 0, 0, .2); transition: transform .3s var(--ease); }
    .ask[aria-checked="true"] i { background: #34c759; } .ask[aria-checked="true"] i::after { transform: translateX(15px); }

    .bars { display: flex; gap: 4px; padding: 14px 16px 0; }
    .bars i { flex: 1; height: 3px; border-radius: 2px; background: var(--fill2); overflow: hidden; }
    .bars i.full, .bars i.now { background: var(--fg); }
    .turn .bars i.now { animation: grow .4s var(--ease); transform-origin: left; }
    @keyframes grow { from { transform: scaleX(0); } }
    .talehead { display: flex; align-items: center; gap: 10px; padding: 12px 14px 0 16px; cursor: grab; user-select: none; touch-action: none; }
    .kind { display: flex; align-items: center; gap: 6px; color: var(--fg2); font-size: 13px; font-weight: 500; }
    .of { margin-left: auto; color: var(--fg2); font-size: 12px; font-variant-numeric: tabular-nums; } .talehead > span:empty { flex: 1; }
    .story, .finish { flex: 1; min-height: 0; padding: 18px 20px; overflow-y: auto; }
    .story { display: flex; flex-direction: column; align-items: flex-start; } .story::before, .story::after { content: ""; flex: 1; } .story::after { flex: 1.3; }
    .coin.teller, .glyph { width: 60px; height: 60px; margin-bottom: 20px; flex: none; }
    .glyph { display: grid; place-items: center; border-radius: 15px; } .glyph svg { width: 32px; height: 32px; }
    .story h2 { font-size: 27px; text-wrap: balance; overflow-wrap: anywhere; }
    .story .meta { margin-top: 12px; font-size: 13px; white-space: normal; } .story .meta + .meta { margin-top: 2px; }
    .story .why { margin-top: 2px; font-size: 13px; }
    .read { display: inline-flex; align-items: center; gap: 3px; margin-top: 16px; color: var(--accent); font-size: 14px; font-weight: 500; text-decoration: none; }
    .read:hover { text-decoration: underline; text-underline-offset: 3px; }
    .turn .story, .turn .finish { animation: slidein .4s var(--ease); }
    .tale .foot { border-top: 0; padding: 10px 16px 16px; }
    .tale .next { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; padding: 0 16px 0 22px; }
    .finish { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 8px; }
    .finish p { color: var(--fg2); max-width: 260px; }
    .coin.hero { width: 88px; height: 88px; margin-bottom: 10px; } .coin.big-face { width: 56px; height: 56px; margin: 0 auto 12px; }

    .empty { padding: 36px 18px; text-align: center; color: var(--fg2); }
    .empty .big { margin-bottom: 8px; } .empty .big svg { width: 28px; height: 28px; }
    .skel { height: 12px; border-radius: 6px; margin: 12px 0; background: linear-gradient(90deg, var(--fill), var(--fill2), var(--fill)); background-size: 200% 100%; animation: shimmer 1.6s infinite; }
    .skel.short { width: 60%; }
    @keyframes shimmer { to { background-position: -200% 0; } }

    .foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 14px 14px; border-top: .5px solid var(--line); flex: none; }
    .cta { white-space: nowrap; border: 0; border-radius: 999px; height: 40px; padding: 0 20px; font-weight: 600; font-size: 14px; letter-spacing: -.01em; color: #fff; background: var(--blue); transition: background .2s, transform .25s var(--ease); }
    .cta.wide { flex: 1; min-width: 0; padding: 0 12px; } .cta small { font-size: 12px; font-weight: 400; letter-spacing: 0; margin-left: 5px; }
    .cta:not(:disabled):hover { background: #0077ed; } .cta:not(:disabled):active { transform: scale(.98); }
    .cta.ghost { background: var(--fill); color: var(--fg); } .cta.ghost:not(:disabled):hover { background: var(--fill2); }
    .cta:disabled { opacity: .45; cursor: default; }
    .brief { width: 40px; height: 40px; color: var(--accent); } .ib.brief svg { width: 19px; height: 19px; }

    .toast { position: absolute; right: 0; max-width: 368px; bottom: calc(100% + 10px); background: rgba(44, 44, 46, .94); color: #f5f5f7; padding: 10px 16px; border-radius: 999px;
      font-size: 12.5px; white-space: nowrap; box-shadow: var(--shadow); opacity: 0; transform: translateY(6px) scale(.97); pointer-events: none; transition: opacity .25s, transform .35s var(--ease); }
    .toast.show { opacity: 1; transform: none; pointer-events: auto; }
    .toast button { margin-left: 8px; border: 0; background: transparent; color: #6cb6ff; font-weight: 600; padding: 0; }

    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
    
    `;
  }
})();
