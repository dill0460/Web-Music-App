/* Wavelength – the app: talks to the music-data services, finds songs on YouTube, plays them endlessly. */
(function () {
  'use strict';
  const C = window.RadioCore;
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const enc = encodeURIComponent;
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  const decodeEntities = function (s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };

  // ------------------------------------------------------------------ storage
  const LS = {
    bad: {},   // lists / stations / favs whose last save failed (sync must not treat them as saved)
    get: function (k, d) { try { const v = localStorage.getItem('sr.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) {
      const key = 'sr.' + k, val = JSON.stringify(v); let ok = false;
      try { localStorage.setItem(key, val); ok = true; }
      catch (e) {   // the phone's storage is full: throw away things that can be rebuilt (suggestion caches first), then try again
        freeStorage();
        try { localStorage.setItem(key, val); ok = true; } catch (e2) { console.warn('storage full, could not save', k); }
      }
      if (k === 'lists' || k === 'stations' || k === 'favs') { LS.bad[k] = !ok; if (!ok && !LS.told) { LS.told = 1; toast('This device is out of room, so your latest changes are not saved on it yet. Open Settings, Advanced, and tap “Free up space”.', 12000); } }
      if ((k === 'lists' || k === 'stations' || k === 'favs' || k === 'shows') && !LS.quiet && window.SRSync) window.SRSync.touch(); return ok;
    },
    del: function (k) { try { localStorage.removeItem('sr.' + k); } catch (e) { /* ignore */ } }
  };
  // when the phone says "storage full", throw away things that can be rebuilt (never your playlists, stations or history)
  function freeStorage() {
    let freed = 0;
    [/^sr\.dc_/, /^sr\.artc$/, /^sr\.tracks$/, /^sr\.gscore$/].forEach(function (re) { Object.keys(localStorage).filter(function (k) { return re.test(k); }).forEach(function (k) { freed += (localStorage.getItem(k) || '').length * 2; localStorage.removeItem(k); }); });
    return freed;
  }
  // one-time clean-up of what older versions left behind
  (function slimStorage() {
    try {
      if (localStorage.getItem('sr.slim1') === '1') return;
      localStorage.removeItem('sr.tracks');                                                  // the biggest, and rebuilt on demand
      const h32 = function (s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
      Object.keys(localStorage).filter(function (k) { return /^sr\.dc_/.test(k); }).forEach(function (k) { localStorage.removeItem(k); });
      const sn = localStorage.getItem('sr.syncSnap'); if (sn) { const o = JSON.parse(sn); Object.keys(o).forEach(function (k) { if (String(o[k]).length > 12) o[k] = h32(String(o[k])); }); localStorage.setItem('sr.syncSnap', JSON.stringify(o)); }
      const y = JSON.parse(localStorage.getItem('sr.ytc') || '{}'), ks = Object.keys(y);
      if (ks.length > 3000) { ks.sort(function (a, b) { return (y[b].t || 0) - (y[a].t || 0); }).slice(3000).forEach(function (k) { delete y[k]; }); localStorage.setItem('sr.ytc', JSON.stringify(y)); }
      localStorage.setItem('sr.slim1', '1');
    } catch (e) { /* try again next time */ }
  })();
  const DEFAULTS = { theme: 'system', ytKey: '', lfKey: '', lbAlg: '', variety: 'balanced', wakeLock: true, publicUrl: '' };
  let settings = Object.assign({}, DEFAULTS, LS.get('settings', {}));
  let lastTab = 'home';
  // Back works like a real app: every screen you open adds a browser-history step, so the phone's back button and our Back button agree
  var viewStack = [], navDepth = 0, inPop = false, skipPop = false;
  function pushView(t, k, fn) {
    const top = viewStack[viewStack.length - 1];
    if (!inPop && top && top.t === t && (t === 'player' || top.k === k)) return;   // that screen is already showing
    viewStack.push({ t: t, k: k, fn: fn });
    if (!inPop) { navDepth++; try { history.pushState({ sr: navDepth }, ''); } catch (e) { /* ignore */ } }
  }
  function appBackStep() { viewStack.pop(); const prev = viewStack.pop(); if (prev) prev.fn(); else showHome(); }
  function appBack() { if (navDepth > 0) history.back(); else { inPop = true; try { appBackStep(); } finally { inPop = false; } } }
  function goHomeClean() { if (navDepth > 0) { const n = navDepth; navDepth = 0; skipPop = true; setTimeout(function () { skipPop = false; }, 900); try { history.go(-n); } catch (e) { skipPop = false; } } }
  window.addEventListener('popstate', function () {
    if (skipPop) { skipPop = false; return; }
    if (navDepth > 0) navDepth--;
    inPop = true; try { appBackStep(); } finally { inPop = false; }
  });
  var artHooks = {}, colSort = (function () { try { return JSON.parse(localStorage.getItem('sr.colSort')) || 'recent'; } catch (e) { return 'recent'; } })();
  let hist = LS.get('hist', {});   // {songKey: {a: artist, t: title, n: plays, l: last played}} for this account        // radio-style layout: which tab the "back" button returns to
  const sysDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    const t = settings.theme || 'system', r = t === 'system' ? (sysDark && sysDark.matches ? 'dark' : 'light') : t;
    document.documentElement.dataset.theme = r;
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', r === 'light' ? '#fbf8f6' : '#0b090e');
  }
  if (sysDark && sysDark.addEventListener) sysDark.addEventListener('change', function () { if ((settings.theme || 'system') === 'system') applyTheme(); });
  applyTheme(); document.body.dataset.tab = 'home'; document.body.dataset.filter = 'all';
  const hue = function (s) { let h = 0; String(s).split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) % 360; }); return h; };
  const NOTE = '<svg class="note" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3z"/></svg>';
  const tile = function (name, thumb) { return thumb ? '<span class="tile hasimg"><img class="timg" src="' + esc(thumb) + '" alt="" loading="lazy"></span>' : '<span class="tile" style="--h:' + hue(name) + '"><b class="ico">' + NOTE + '</b></span>'; };

  // "phone setup link": #setup=<base64 json>. Import then wipe it from the address bar.
  (function importSetupLink() {
    const m = /[#&]setup=([^&]+)/.exec(location.hash || '');
    if (!m) return;
    try {
      const o = JSON.parse(atob(decodeURIComponent(m[1])));
      if (o.yt && settings.ytKey && settings.ytKey !== String(o.yt) && !confirm('This link wants to replace the YouTube key saved on this device. Continue?')) throw new Error('declined');
      if (o.yt) settings.ytKey = String(o.yt);
      if (o.lf) settings.lfKey = String(o.lf);
      LS.set('settings', settings);
      setTimeout(function () { toast('Setup imported. Your key is saved on this device.'); }, 300);
    } catch (e) { /* ignore bad link */ }
    history.replaceState(null, '', location.pathname + location.search);
  })();

  // ------------------------------------------------------------------ UI helpers
  let toastTimer = null;
  function toast(msg, ms, act) {   // act: {label, fn} adds one button to the message
    const t = $('#toast'); t.textContent = msg; t.classList.toggle('act', !!act);
    if (act) { const b = document.createElement('button'); b.type = 'button'; b.textContent = act.label; b.onclick = function () { act.fn(); }; t.appendChild(b); }
    try { if (t.showPopover && !t.matches(':popover-open')) t.showPopover(); } catch (e) { /* older browser: it still shows, just under dialogs */ }
    requestAnimationFrame(function () { t.classList.add('show'); });
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); setTimeout(function () { try { if (!t.classList.contains('show') && t.hidePopover) t.hidePopover(); } catch (e) { /* ignore */ } }, 350); }, ms || 4500);
  }
  function idleStatus(msg) { if (typeof playerState === 'undefined' || playerState !== 1) setStatus(msg); }
  function setStatus(msg, isErr) { const s = $('#status'); s.textContent = msg || ''; s.classList.toggle('err', !!isErr); }

  // ------------------------------------------------------------------ network
  // JSONP: loads the answer through a <script> tag. Some phones' browsers refuse the normal request to Apple ("Load failed"), but allow this.
  function jsonp(url, ms) {
    return new Promise(function (resolve, reject) {
      const cb = '__sr' + Math.random().toString(36).slice(2), s = document.createElement('script');
      const done = function () { clearTimeout(t); delete window[cb]; s.remove(); };
      const t = setTimeout(function () { done(); reject(new Error('timed out')); }, ms || 10000);
      window[cb] = function (d) { done(); resolve(d); };
      s.onerror = function () { done(); reject(new Error('blocked')); };
      s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'callback=' + cb; document.head.appendChild(s);
    });
  }
  // Free music services are sometimes refused or throttled on phones. Our own tiny relay (a Supabase function) can fetch them for us.
  const RELAY_HOSTS = ['itunes.apple.com', 'musicbrainz.org', 'api.listenbrainz.org', 'labs.api.listenbrainz.org'];
  const hostOf = function (u) { const m = /^https:\/\/([^\/?#]+)/.exec(u); return m ? m[1] : ''; };
  const relayUrl = function (u) { return window.SR_SYNC && window.SR_SYNC.url && RELAY_HOSTS.indexOf(hostOf(u)) >= 0 ? window.SR_SYNC.url + '/functions/v1/music?u=' + encodeURIComponent(u) : ''; };
  async function fetchJson(url, opt) {
    const ctl = new AbortController(); const timer = setTimeout(function () { ctl.abort(); }, opt.timeout || 10000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; try { e.body = await r.json(); } catch (x) { /* no body */ } throw e; }
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  async function getJson(url, opt) {
    opt = opt || {};
    const host = hostOf(url), relay = relayUrl(url), key = 'relay_' + host;
    if (relay && LS.get(key, false)) { try { return await fetchJson(relay, opt); } catch (e) { /* relay down: try straight */ } }   // this phone cannot reach the service directly
    try { return await fetchJson(url, opt); }
    catch (e) {
      const refused = !e.status;                                  // network-level refusal ("Load failed")
      if (relay && (refused || e.status === 503 || e.status === 429 || e.status === 403)) {
        try { const j = await fetchJson(relay, opt); if (refused) LS.set(key, true); return j; } catch (x) { /* fall through */ }
      }
      if (refused && host === 'itunes.apple.com') return jsonp(url, opt.timeout);
      throw e;
    }
  }

  const MB = 'https://musicbrainz.org/ws/2';
  const LB = 'https://labs.api.listenbrainz.org/similar-artists/json';
  const LB_API = 'https://api.listenbrainz.org/1';
  const ITUNES = 'https://itunes.apple.com/search';
  const YT_SEARCH = 'https://www.googleapis.com/youtube/v3/search';
  const LASTFM = 'https://ws.audioscrobbler.com/2.0/';
  const PIPED_LIST = 'https://piped-instances.kavin.rocks/';

  // MusicBrainz allows 1 request per second – queue them.
  let mbChain = Promise.resolve(), mbLast = 0;
  function mbGet(pathAndQuery) {
    const run = async function () {
      const wait = Math.max(0, mbLast + 1100 - Date.now()); if (wait) await sleep(wait);
      mbLast = Date.now();
      for (let attempt = 0; ; attempt++) {
        try { return await getJson(MB + pathAndQuery + '&fmt=json'); }
        catch (e) { if (e.status !== 503 || attempt >= 3) throw e; await sleep(2000 * (attempt + 1)); mbLast = Date.now(); }   // MusicBrainz says "busy": wait longer each time
      }
    };
    const p = mbChain.then(run, run); mbChain = p.catch(function () { /* keep chain alive */ }); return p;
  }

  async function searchArtists(q) {
    const j = await mbGet('/artist?query=' + enc(q) + '&limit=6');
    return (j.artists || []).map(function (a) {
      return { name: a.name, mbid: a.id, score: a.score || 0, note: [a.disambiguation, a.type, a.country].filter(Boolean).join(' · ') };
    });
  }

  // --- similar artists: ListenBrainz (no key) -> Last.fm (if key) -> MusicBrainz tags (rough backup)
  async function similarArtists(artist) {
    if (artist.mbid) {
      const algs = []; [settings.lbAlg, LS.get('lbAlgOk', '')].concat(C.LB_ALGORITHMS).forEach(function (a) { if (a && algs.indexOf(a) < 0) algs.push(a); });
      for (const alg of algs) {
        try {
          const rows = await getJson(LB + '?artist_mbids=' + enc(artist.mbid) + '&algorithm=' + enc(alg), { timeout: 15000 });
          const list = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.name && Number(r.score) > 0; });
          if (list.length) {
            const top = Math.max.apply(null, list.map(function (r) { return Number(r.score); }));
            LS.set('lbAlgOk', alg);
            return { source: 'ListenBrainz', list: list.slice(0, 80).map(function (r) { return { name: r.name, mbid: r.artist_mbid || '', match: Number(r.score) / top }; }) };
          }
        } catch (e) { /* try next recipe */ }
      }
    }
    if (settings.lfKey) {
      try {
        const j = await getJson(LASTFM + '?method=artist.getsimilar&artist=' + enc(artist.name) + '&autocorrect=1&limit=60&format=json&api_key=' + enc(settings.lfKey), { timeout: 12000 });
        const arr = (j.similarartists && j.similarartists.artist) || [];
        if (arr.length) return { source: 'Last.fm', list: arr.map(function (a) { return { name: a.name, mbid: a.mbid || '', match: Number(a.match) || 0.1 }; }) };
      } catch (e) { /* fall through */ }
    }
    if (artist.mbid) {
      try {
        const info = await mbGet('/artist/' + artist.mbid + '?inc=tags');
        const tags = (info.tags || []).slice().sort(function (a, b) { return b.count - a.count; }).slice(0, 2).map(function (t) { return t.name; });
        const out = [];
        for (const tag of tags) {
          const j = await mbGet('/artist?query=' + enc('tag:"' + tag + '"') + '&limit=40');
          (j.artists || []).forEach(function (a) { if (a.id !== artist.mbid) out.push({ name: a.name, mbid: a.id, match: 0.35 * (a.score || 50) / 100 }); });
        }
        if (out.length) return { source: 'MusicBrainz tags (rough match)', list: out };
      } catch (e) { /* nothing left */ }
    }
    return { source: 'none', list: [] };
  }

  // --- songs by an artist: iTunes Search (no key) -> ListenBrainz top songs (sometimes needs login)
  const trackCache = LS.get('tracks', {});
  function saveTrackCache() {
    const keys = Object.keys(trackCache);
    if (keys.length > 80) keys.sort(function (a, b) { return trackCache[a].t - trackCache[b].t; }).slice(0, keys.length - 80).forEach(function (k) { delete trackCache[k]; });
    LS.set('tracks', trackCache);
  }
  async function tracksFor(artist) {
    const ck = artist.key, hit = trackCache[ck];
    if (hit && hit.v && Date.now() - hit.t < 14 * 864e5 && hit.list.length) return hit.list;   // v: lists saved before years were kept are fetched again
    let list = [];
    try {
      for (let attempt = 0; attempt < 2 && !list.length; attempt++) {
        try {
          const j = await getJson(ITUNES + '?term=' + enc(artist.name) + '&media=music&entity=song&attribute=artistTerm&limit=60', { timeout: 10000 });
          list = C.cleanTrackList(artist.name, (j.results || []).map(function (r) {
            return { title: r.trackName, artist: r.artistName, art: (r.artworkUrl100 || '').replace('100x100', '300x300'), year: (r.releaseDate || '').slice(0, 4), genre: r.primaryGenreName };
          }));
          break;
        } catch (e) { if (e.status === 429 || e.status === 403) await sleep(2500); else break; }
      }
    } catch (e) { /* ignore */ }
    if (list.length < 3 && artist.mbid) {
      try {
        const j = await getJson(LB_API + '/popularity/top-recordings-for-artist/' + artist.mbid, { timeout: 8000 });
        const more = C.cleanTrackList(artist.name, (Array.isArray(j) ? j : []).map(function (r) { return { title: r.recording_name, artist: r.artist_name || artist.name, art: '' }; }));
        const have = new Set(list.map(function (t) { return t.key; }));
        more.forEach(function (t) { if (!have.has(t.key)) list.push(t); });
      } catch (e) { /* needs a login token these days – fine */ }
    }
    if (!list.length && hit && hit.list.length) return hit.list;   // Apple did not answer: an older list beats none
    if (list.length) { trackCache[ck] = { t: Date.now(), v: 2, list: list.slice(0, 45).map(function (x) { return { title: x.title, key: x.key, y: x.y, o: x.o }; }) }; saveTrackCache(); }   // no cover URLs: they made this cache huge
    return list;
  }

  // --- YouTube: find the video for "artist + title"
  const ptDate = function () { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); };
  function usage() { const u = LS.get('ytUsage', null); return (u && u.date === ptDate()) ? u : { date: ptDate(), n: 0, out: false }; }
  // why: 'pick' = a song you chose, 'station' = a radio station picked it, 'night' = the late-night top-up, 'pod' = a podcast look-up (1 quota unit, not a 100-unit search)
  function bumpUsage(why) {
    why = why || 'pick'; const u = usage(); if (why !== 'pod') u.n++;
    u.by = u.by || { pick: 0, station: 0, night: 0, pod: 0 }; u.by[why] = (u.by[why] || 0) + 1; LS.set('ytUsage', u); renderUsage();
    if (window.SRSync && SRSync.usagePush) SRSync.usagePush(u.date, u.by);   // the daily log, shared so the report can show everyone
  }
  function setQuotaOut() { const u = usage(); u.out = true; LS.set('ytUsage', u); renderUsage(); }
  function renderUsage() { const el = $('#usage'); if (!el) return; const u = usage(); el.textContent = 'YouTube look-ups used today: ' + u.n + ' of about 100' + (u.out ? ' (limit reached; resets at midnight Pacific time)' : '') + '.'; }

  const warned = {};
  function warnOnce(key, msg) { if (!warned[key]) { warned[key] = 1; toast(msg, 8000); } }

  async function searchYouTubeApi(q, why) {
    const url = YT_SEARCH + '?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&maxResults=6&q=' + enc(q) + '&key=' + enc(settings.ytKey);
    bumpUsage(why);
    const j = await getJson(url, { timeout: 10000 });
    return (j.items || []).filter(function (i) { return i.id && i.id.videoId; }).map(function (i) {
      return { id: i.id.videoId, title: decodeEntities(i.snippet.title), channel: decodeEntities(i.snippet.channelTitle) };
    });
  }

  let pipedList = null;
  async function pipedInstances() {
    if (pipedList) return pipedList;
    const cached = LS.get('piped', null);
    if (cached && Date.now() - cached.t < 6 * 3600e3 && cached.list.length) { pipedList = cached.list; return pipedList; }
    let list = [];
    try {
      const j = await getJson(PIPED_LIST, { timeout: 6000 });
      list = (Array.isArray(j) ? j : []).filter(function (i) { return i && i.api_url; })
        .sort(function (a, b) { return (b.uptime_24h || 0) - (a.uptime_24h || 0); }).slice(0, 5).map(function (i) { return i.api_url.replace(/\/$/, ''); });
    } catch (e) { /* use default below */ }
    if (!list.length) list = ['https://pipedapi.kavin.rocks'];
    pipedList = list; LS.set('piped', { t: Date.now(), list: list }); return list;
  }
  async function searchPiped(q) {
    for (const api of await pipedInstances()) {
      try {
        const j = await getJson(api + '/search?q=' + enc(q) + '&filter=music_songs', { timeout: 7000 });
        const out = (j.items || []).map(function (i) {
          const m = /[?&]v=([\w-]{11})/.exec(i.url || ''); return m ? { id: m[1], title: i.title || '', channel: i.uploaderName || '' } : null;
        }).filter(Boolean);
        if (out.length) return out;
      } catch (e) { /* next instance */ }
    }
    return [];
  }

  async function searchVideo(q, why) {
    if (settings.ytKey && !usage().out) {
      try { return await searchYouTubeApi(q, why); }
      catch (e) {
        const reason = (e.body && e.body.error && e.body.error.errors && e.body.error.errors[0] && e.body.error.errors[0].reason) || '';
        const msg = (e.body && e.body.error && e.body.error.message) || '';
        if (/quota|rateLimit|dailyLimit/i.test(reason + msg)) { setQuotaOut(); warnOnce('quota', 'Daily YouTube look-up limit reached. Songs you have already heard still play; I will try a backup source for new ones.'); }
        else if (e.status === 400 || e.status === 403) warnOnce('key', 'YouTube rejected your key (' + (reason || e.status) + '). Open Settings, then Test connections.');
        else warnOnce('net', 'Could not reach YouTube search just now.');
      }
    }
    const p = await searchPiped(q); if (!p.length) p.failed = true;   // the search itself got no answer (limit reached, offline): that is not proof the song has no video
    return p;
  }

  const ytCache = LS.get('ytc', {});
  const badIds = LS.get('badIds', {});
  function saveYtCache() {
    const keys = Object.keys(ytCache);
    if (keys.length > 3000) keys.sort(function (a, b) { return ytCache[a].t - ytCache[b].t; }).slice(0, keys.length - 3000).forEach(function (k) { delete ytCache[k]; });
    LS.set('ytc', ytCache); LS.set('badIds', badIds);
  }
  async function resolveVideo(artist, title, why) {
    const key = C.trackKey(artist, title);
    const hit = ytCache[key];
    if (hit && !badIds[hit.id]) return { id: hit.id, alts: (hit.alts || []).filter(function (i) { return !badIds[i]; }) };
    if (window.SRSync && SRSync.cacheGet) {      // someone on this account may have found it already (free)
      const c = await SRSync.cacheGet(key);
      if (c && c.id && !badIds[c.id]) { ytCache[key] = { id: c.id, alts: c.alts || [], t: Date.now() }; saveYtCache(); return { id: c.id, alts: (c.alts || []).filter(function (i) { return !badIds[i]; }) }; }
    }
    const cands = await searchVideo(artist + ' ' + title, why);
    const ranked = C.rankCandidates(cands, { artist: artist, title: title }, badIds);
    if (!ranked.length) return cands.failed ? null : false;   // false = looked and nothing fits; null = could not look
    ytCache[key] = { id: ranked[0].id, alts: ranked.slice(1, 3).map(function (c) { return c.id; }), t: Date.now() };
    saveYtCache();
    if (window.SRSync && SRSync.cachePut) SRSync.cachePut(key, ytCache[key].id, ytCache[key].alts);
    return { id: ranked[0].id, alts: ytCache[key].alts };
  }

  // ------------------------------------------------------------------ station engine
  let stations = LS.get('stations', []);
  let st = null;               // the station that is playing (station mode only)
  let mode = null;             // null | {kind:'station'} | {kind:'list',...}
  let epoch = 0;               // bumps every time we switch what is playing, so stale look-ups are thrown away
  let queue = [], current = null, historyList = [];
  let consecutiveErrors = 0;
  const variety = function () { return settings.variety || 'balanced'; };
  function vary() { return C.lean(variety(), mode ? mode.lean : 0); }   // your setting, moved by how this session is going (mode.lean: skips pull it in, listening through lets it out)
  let saveTimer = null;
  // starting a radio that has the same name as a saved one reuses the saved one (no more piles of identical stations)
  function adopt(s) {
    const k = s.name.trim().toLowerCase(), ex = stations.find(function (x) { return x.name.trim().toLowerCase() === k; });
    if (ex) return ex;
    stations.unshift(s); LS.set('stations', stations); return s;
  }
  // one-time tidy of older stations that had grown huge (e.g. Dropkick Murphys on Phish radio): keep the starting artists, the 15 closest, and any you thumbed up
  function pruneOldStations() {
    let changed = false;
    stations.forEach(function (s) {
      if (s.pool || s.pruned || !s.artists) return; s.pruned = 1;
      const rest = Object.values(s.artists).filter(function (a) { return !a.seed; });
      if (rest.length <= 15) return;
      const keep = {}; rest.sort(function (a, b) { return b.weight - a.weight; }).slice(0, 15).forEach(function (a) { keep[a.key] = 1; });
      rest.forEach(function (a) { if (!keep[a.key] && !(a.ups > 0)) delete s.artists[a.key]; });
      changed = true;
    });
    if (changed) { LS.set('stations', stations); try { renderStations(); } catch (e) { /* not drawn yet */ } }
  }
  function saveStations() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (st && !st.temp) { const i = stations.findIndex(function (s) { return s.id === st.id; }); if (i >= 0) stations[i] = st; else stations.unshift(st); }
      LS.set('stations', stations);
    }, 200);
  }

  async function expand(artist) {
    const res = await similarArtists(artist);
    const n = C.addSimilar(st, artist.key, res.list, artist.weight);
    saveStations();
    return { n: n, source: res.source };
  }

  async function growStation() {
    const cand = C.pickExpansionCandidate(st);
    if (cand) { await expand(cand); return true; }
    return false;
  }

  // playlist mode: walk the saved list (in order or shuffled), look each song up on YouTube
  async function buildListTrack() {
    const m = mode; let misses = 0;
    while (misses < 6) {
      if (m.pos >= m.order.length) {
        if (!m.loop) return null;
        m.order = m.shuffle ? shuffled(m.list.tracks.length) : m.list.tracks.map(function (_, i) { return i; }); m.pos = 0;
        if (!m.order.length) return null;
      }
      const t = m.list.tracks[m.order[m.pos++]];
      idleStatus('Loading…');
      const v = t.vid ? { id: t.vid, alts: [] } : await resolveVideo(t.artist, t.title);
      if (!v) { misses++; continue; }
      return { key: C.trackKey(t.artist, t.title), artistKey: '', artist: t.artist, title: t.title, art: t.vid ? (t.art || '') : '', videoId: v.id, alts: v.alts || [], q: t.artist + ' ' + t.title, idx: m.pos };
    }
    const e = new Error('resolve'); e.noVideo = true; throw e;
  }
  function shuffled(n) { const a = []; for (let i = 0; i < n; i++) a.push(i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const x = a[i]; a[i] = a[j]; a[j] = x; } return a; }

  async function buildNextTrack() {
    if (mode && mode.kind === 'list') return buildListTrack();
    return buildStationTrack();
  }
  async function buildStationTrack() {
    let misses = 0;
    while (mode && mode.plan && mode.plan.length && misses < 3) {   // the songs shown in "Up next" are the ones that play, in that order
      const p = mode.plan.shift(), a = st.artists[p.artistKey]; if (!a) continue;
      idleStatus('Loading…');
      const v = await resolveVideo(a.name, p.title, 'station');
      if (!v) { if (v === false) st.banned.push(p.key); misses++; continue; }
      C.markPlayed(st, a, { key: p.key }); saveStations();
      return { key: p.key, artistKey: a.key, artist: a.name, title: p.title, art: p.art, videoId: v.id, alts: v.alts || [], q: a.name + ' ' + p.title };
    }
    for (let attempt = 0; attempt < 14 && misses < 4; attempt++) {
      let a = C.pickNextArtist(st, Math.random, vary(), C.taste(stations, st.id));
      if (!a) { if (await growStation()) continue; const seed = Object.values(st.artists).filter(function (x) { return x.seed; })[0]; if (seed && !seed.expanded) { await expand(seed); continue; } return null; }
      if (!a.expanded && a.seed) { idleStatus('Finding artists like ' + a.name + '…'); await expand(a); }
      const tracks = await tracksFor(a);
      const t = C.pickTrack(st, tracks, Math.random, vary(), a);
      if (!t) { a.exhausted = true; continue; }
      idleStatus('Loading…');
      const v = await resolveVideo(a.name, t.title, 'station');
      if (!v) { if (v === false) st.banned.push(t.key); misses++; continue; }
      C.markPlayed(st, a, t);
      saveStations();
      return { key: t.key, artistKey: a.key, artist: a.name, title: t.title, art: t.art, videoId: v.id, alts: v.alts || [], q: a.name + ' ' + t.title };
    }
    if (misses >= 4) { const e = new Error('resolve'); e.noVideo = true; throw e; }
    return null;
  }

  // Plan the next 10 songs of a station WITHOUT any YouTube look-up: only the artist/song lists (Apple's free search, remembered for 14 days).
  let planning = false;
  async function planAhead() {
    if (planning || !mode || mode.kind !== 'station' || !st) return;
    const m = mode, ep = epoch; m.plan = m.plan || []; if (m.plan.length >= 10) return;
    planning = true;
    try {
      const sim = JSON.parse(JSON.stringify(st)), tm = C.taste(stations, st.id); let fetches = 0;
      m.plan.forEach(function (p) { const a = sim.artists[p.artistKey]; if (a) C.markPlayed(sim, a, { key: p.key }); });   // what is already planned counts as played
      for (let k = 0; k < 40 && m.plan.length < 10; k++) {
        const a = C.pickNextArtist(sim, Math.random, vary(), tm); if (!a) break;
        const hit = trackCache[a.key]; let tracks = hit && hit.v && hit.list && hit.list.length && Date.now() - hit.t < 14 * 864e5 ? hit.list : null;
        if (!tracks) { if (fetches >= 4) continue; fetches++; tracks = await tracksFor(a); if (ep !== epoch || mode !== m) return; }
        C.learnSeed(st.artists[a.key], tracks);   // the real station learns its years too (this loop works on a copy)
        const t = tracks.length ? C.pickTrack(sim, tracks, Math.random, vary(), a) : null; if (!t) { a.exhausted = true; continue; }
        C.markPlayed(sim, a, t); m.plan.push({ key: t.key, artistKey: a.key, artist: a.name, title: t.title, art: t.art || '' });
      }
      if (ep === epoch && mode === m) renderNextUp();
    } catch (e) { /* the plan is a bonus; playing still works without it */ } finally { planning = false; }
  }

  let filling = null;
  function fillQueue(min) {
    if (filling && filling.ep === epoch) return filling.p;
    const ep = epoch, rec = { ep: ep };
    rec.p = (async function () {
      await null;                       // lets "filling" be set before anything below can finish
      try {
        while (queue.length < min) {
          const t = await buildNextTrack();
          if (ep !== epoch) return;     // we switched stations/playlists meanwhile: drop this result
          if (!t) break;
          queue.push(t); renderNextUp();
        }
        if (ep === epoch) setStatus(playerState === 1 ? '' : $('#status').textContent);
      } catch (e) {
        if (ep !== epoch) return;
        if (e.noVideo) setStatus(settings.ytKey ? 'I could not find those songs on YouTube. Open Settings, then Test connections.' : 'To find songs I need a free YouTube key. Open Settings (the gear), and see the setup guide.', true);
        else setStatus('Something went wrong finding the next song (' + (e.message || e) + '). Tap Skip to retry.', true);
        if (!e.noVideo) console.error(e);
      } finally { if (filling === rec) filling = null; }
    })();
    filling = rec;
    return rec.p;
  }

  // ------------------------------------------------------------------ player (YouTube IFrame API)
  let player = null, playerReady = false, playerState = -1, pendingVideo = null, userPaused = false, watchdog = null, altIdx = 0;
  var intr = { on: false, resume: false, t: 0 }, lastPlayingAt = 0, lastUserPauseAt = 0, silentOwnAt = 0;
  const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

  function loadYouTubeApi() {
    return new Promise(function (resolve, reject) {
      if (window.YT && window.YT.Player) return resolve();
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () { if (prev) prev(); resolve(); };
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.async = true;
      s.onerror = function () { reject(new Error('Could not load the YouTube player. A content blocker may be stopping it.')); };
      document.head.appendChild(s);
      setTimeout(function () { reject(new Error('YouTube player took too long to load.')); }, 15000);
    });
  }

  let playerP = null;   // one shared promise: a second caller waits for the same player instead of using it half-built or making another
  function ensurePlayer() { if (!playerP) playerP = makePlayer().catch(function (e) { playerP = null; throw e; }); return playerP; }
  async function makePlayer() {
    if (player) return;
    await loadYouTubeApi();
    await new Promise(function (resolve) {
      player = new YT.Player('ytPlayer', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1, controls: 1, origin: location.origin },
        events: {
          onReady: function () { player = SRVimeo.wrap(player, document.querySelector('.playerWrap'), onPlayerState, onPlayerError); playerReady = true; resolve(); },
          onStateChange: onPlayerState,
          onError: onPlayerError
        }
      });
    });
  }

  function svgShow(el, on) { if (on) el.removeAttribute('hidden'); else el.setAttribute('hidden', ''); }   // SVG elements have no .hidden property
  // the small player tucks away after 30 s of nothing playing; playing or picking a song brings it back
  let napT = 0;
  function miniNap(playing, wake) {
    if (playing || wake) { clearTimeout(napT); napT = 0; $('#miniBar').classList.remove('nap'); }
    if (!playing && !napT) napT = setTimeout(function () { $('#miniBar').classList.add('nap'); }, 30000);
  }
  function setPlayIcon(playing) { miniNap(playing); svgShow($('#icoPlay'), !playing); svgShow($('#icoPause'), playing); $('#btnPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play'); $('#miniIco').innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">' + $(playing ? '#icoPause' : '#icoPlay').innerHTML + '</svg>'; document.body.classList.toggle('playing', playing); }
  // the song in the small bottom player, and its cover as the glow behind the whole app
  const noPart = function (s) { return String(s).replace(/ \(part \d+ of \d+\)$/, ''); };
  function paintSong(title, artist, art) {
    title = noPart(title);
    $('#miniTitle').textContent = title; $('#miniArtist').textContent = artist; $('#miniBar').classList.add('on'); miniNap(document.body.classList.contains('playing'), true);
    [$('#miniArt'), $('#auraImg')].forEach(function (i) { if (art) i.src = art; else i.removeAttribute('src'); });
  }

  // A silent sound played by the page itself, so the phone's lock screen shows OUR next/previous buttons instead of YouTube's 10-second skips.
  var APP_VER = 202, silentEl = null;
  function silentAudio() {
    if (silentEl) return silentEl;
    try {
      var n = 480000, b = new Uint8Array(44 + n), dv = new DataView(b.buffer), w = function (o, s) { for (var i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
      w(0, 'RIFF'); dv.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, 'data'); dv.setUint32(40, n, true);
      for (var i = 44; i < b.length; i++) b[i] = 128;
      var bin = ''; for (var j = 0; j < b.length; j += 8192) bin += String.fromCharCode.apply(null, b.subarray(j, j + 8192));
      silentEl = new Audio('data:audio/wav;base64,' + btoa(bin)); silentEl.loop = true;
      var op = silentEl.pause.bind(silentEl), opl = silentEl.play.bind(silentEl);
      silentEl.pause = function () { silentOwnAt = Date.now(); return op(); }; silentEl.play = function () { silentOwnAt = Date.now(); return opl(); };
      silentEl.addEventListener('pause', function () { if (Date.now() - silentOwnAt > 1000 && (playerState === YT_STATE.PLAYING || playerState === 3)) interruptStart(); });   // the phone paused our sound: a call or another app took over
      silentEl.addEventListener('play', function () { if (Date.now() - silentOwnAt > 1000 && intr.on) interruptEnd(); });                                       // the phone started it again: the interruption is over
    } catch (e) { silentEl = { play: function () { return Promise.resolve(); }, pause: function () {} }; }
    return silentEl;
  }
  // the first tap only "unlocks" the silent sound (play, then stop at once unless a song is playing); it runs only while a song plays
  var silentUnlocked = false;
  document.addEventListener('click', function () {
    if (silentUnlocked) return; silentUnlocked = true;
    try { var el = silentAudio(), p = el.play(); if (p && p.then) p.then(function () { if (playerState !== YT_STATE.PLAYING) el.pause(); }, function () { silentUnlocked = false; }); } catch (e) { silentUnlocked = false; }
  }, true);

  // iPhone ignores lock-screen handlers set before sound is playing, so set them again whenever playback starts and every few seconds
  setInterval(function () { if (current && playerState === YT_STATE.PLAYING) setMediaSession(current); }, 5000);
  // tell the lock screen the REAL song length and position (the silent sound is only a 60 s stand-in)
  function updatePosition() {
    try {
      if (!current || !player || !player.getDuration || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
      var d = player.getDuration(), p = player.getCurrentTime();
      if (d > 0 && isFinite(d)) navigator.mediaSession.setPositionState({ duration: d, playbackRate: 1, position: Math.min(Math.max(p || 0, 0), d) });
    } catch (e) { /* not supported */ }
  }
  setInterval(function () { if (playerState === YT_STATE.PLAYING) updatePosition(); }, 1000);
  function onPlayerState(e) {
    playerState = e.data;
    if (e.data === YT_STATE.PLAYING && current) { current.began = 1; setMediaSession(current); }
    if (e.data === YT_STATE.PLAYING) applyPlayerPrefs();
    try { if (e.data === YT_STATE.PLAYING) { var sp = silentAudio().play(); if (sp && sp.catch) sp.catch(function () {}); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; } else if (e.data === YT_STATE.PAUSED || e.data === YT_STATE.ENDED) { if (e.data === YT_STATE.ENDED) setTimeout(function () { if (playerState === YT_STATE.ENDED) silentAudio().pause(); }, 4000); else silentAudio().pause(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; } } catch (er) { /* ignore */ }
    if (e.data === YT_STATE.PLAYING) {
      // a backup video is the one that plays: remember it as this song's video
      if (current && altIdx > 0 && ytCache[current.key] && ytCache[current.key].id !== current.videoId) { ytCache[current.key] = { id: current.videoId, alts: current.alts.slice(altIdx), t: Date.now() }; saveYtCache(); if (window.SRSync && SRSync.cachePut) SRSync.cachePut(current.key, current.videoId, ytCache[current.key].alts); }
      consecutiveErrors = 0; clearTimeout(watchdog); setPlayIcon(true); userPaused = false; setStatus(''); requestWake(); lastPlayingAt = Date.now(); dropBigResume(); intr.on = false;
    } else if (e.data === YT_STATE.PAUSED) { setPlayIcon(false); if (!intr.on) userPaused = true; if (concertNow() && window.SRSync && SRSync.touch) SRSync.touch(); }   // a pause from the phone's lock screen or another app must always win (an interruption we are handling is not a pause by you)
    else if (e.data === YT_STATE.ENDED) { settle(true); trackShow(true); advance(); }
  }

  function onPlayerError(e) {
    if (!current) return;
    badIds[current.videoId] = 1;   // the one that just failed, so it is not tried first again next time
    const alt = current.alts[altIdx++];
    if (alt) { saveYtCache(); current.videoId = alt; player.loadVideoById(alt); return; }
    saveYtCache();
    toast('Skipped “' + current.title + '” (YouTube would not play it here).');
    if (++consecutiveErrors >= 5) { setStatus('Several songs in a row would not play. Check your connection and key, then tap Skip.', true); return; }
    advance();
  }

  function startWatchdog() {
    clearTimeout(watchdog);
    watchdog = setTimeout(function () {
      if (playerState !== YT_STATE.PLAYING && !userPaused) setStatus('Tap the ▶ button to start playback (your browser blocked auto-play).');
    }, 12000);
  }

  // look up the next song only after this one has played for 20 s, so skipping through songs doesn't spend YouTube look-ups on songs you never reach
  let aheadTimer = null;
  function lookAhead() { planAhead(); clearTimeout(aheadTimer); const t = current, ep = epoch; aheadTimer = setTimeout(function () { if (ep === epoch && current === t) fillQueue(1); }, 20000); }
  let advancing = false;
  async function advance() {
    if (advancing || !mode) return;
    advancing = true;
    const ep = epoch;
    try {
      let t = queue.shift();
      if (!t) { setStatus('Finding the next song…'); await fillQueue(1); if (ep !== epoch) return; t = queue.shift(); }
      if (!t) {
        if (mode.kind === 'list') { if (!$('#status').classList.contains('err')) setStatus('That was the end of the playlist.'); return; }
        if (!$('#status').classList.contains('err')) setStatus('I could not find another song. Tap Edit station to add an artist.', true); return;
      }
      await playTrack(t);
    } finally { advancing = false; }
    lookAhead();
  }

  // A song counts as heard unless you skipped it early. n = times started, s = times skipped early (both only ever go up, so two devices merge cleanly).
  function heard(h) { return Math.max(0, (h.n || 1) - (h.s || 0)); }
  // How the song that is ending went: heard to the end (80%+), skipped early (under 30 s and under half), or in between (teaches nothing).
  function settle(ended) {
    const t = current; if (!t || t.settled || podListNow()) return; t.settled = 1;
    let p = 0, d = 0; try { if (t.began) { p = player.getCurrentTime(); d = player.getDuration(); } } catch (e) { /* never started: 0 seconds */ }
    const kind = ended || (d > 0 && p / d >= 0.8) ? 'finish' : (p < 30 && (!d || p / d < 0.5) ? 'skip' : '');
    if (kind === 'skip' && hist[t.key]) { hist[t.key].s = (hist[t.key].s || 0) + 1; LS.set('hist', hist); if (window.SRSync && SRSync.historyChanged) SRSync.historyChanged(); }
    if (kind && st && mode && mode.kind === 'station' && t.artistKey && !t.down) { C.feedback(st, t.artistKey, kind, t.key); saveStations(); }   // a thumbs-down already said it
    if (kind && mode && mode.kind === 'station') { mode.lean = C.nudge(mode.lean, kind); if (kind === 'skip' && mode.plan) { mode.plan = []; planAhead(); } }   // a skip re-plans "Up next" closer to home
  }

  async function playTrack(t) {
    current = t; altIdx = 0; userPaused = false; t.settled = 0; t.began = 0;
    if (podListNow()) podRecord(t); else { const h = hist[t.key] || { a: t.artist, t: t.title, n: 0, l: 0 }; h.n++; h.l = Date.now(); hist[t.key] = h; { const hk = Object.keys(hist); if (hk.length > 3000) hk.sort(function (a, b) { return (hist[a].l || 0) - (hist[b].l || 0); }).slice(0, hk.length - 3000).forEach(function (k) { delete hist[k]; }); } LS.set('hist', hist); if (window.SRSync && SRSync.historyChanged) SRSync.historyChanged(); }
    historyList.unshift(t); historyList = historyList.slice(0, 40);
    renderNow(t); renderHistory(); renderNextUp(); saveResume(); loadSongInfo(t);
    try { await ensurePlayer(); } catch (e) { setStatus(e.message, true); return; }
    $('#barFill').style.width = '0'; $('#tCur').textContent = '0:00'; $('#tDur').textContent = '0:00';
    const start = pendingResume && pendingResume.key === t.key ? pendingResume.t : 0; if (pendingResume && pendingResume.key === t.key) pendingResume = null;
    player.loadVideoById(start > 0 ? { videoId: t.videoId, startSeconds: start } : t.videoId);
    startWatchdog(); setMediaSession(t);
  }

  function podListNow() { return !!(mode && mode.kind === 'list' && mode.list && (mode.list.pod || mode.list.show || String(mode.list.id || '').indexOf('tmp_pod_') === 0)); }
  function podShowNow() {   // the show being played, when this is a podcast episode (a show page or one of your podcast playlists)
    if (!podListNow() || !pods) return null; const l = mode.list; let id = '';
    if (!l.pod && !l.show) id = l.id.slice(8);
    else if (current) { const tr = l.tracks.find(function (x) { return x.vid === current.videoId; }); id = (tr && tr.sid) || ''; }
    return id ? pods.shows.find(function (x) { return x.id === id; }) || null : null;
  }
  // ------------------------------------------------------------------ player controls: volume (music and podcasts), podcast speed, captions and chapters
  const rateText = function (r) { return (Math.round(r * 100) / 100) + '×'; };
  function applyPlayerPrefs() {      // YouTube resets these for every new video, so set them again whenever one starts playing
    if (!player || !playerReady) return;
    try {
      const v = LS.get('vol', 100); player.setVolume(v); if (v > 0 && player.isMuted && player.isMuted()) player.unMute();
      const pod = podListNow() && !concertNow(), want = pod ? (LS.get('podRate', 1)) : 1;
      if (player.getPlaybackRate && player.getPlaybackRate() !== want) player.setPlaybackRate(want);
      if (LS.get('podCC', false)) { player.loadModule('captions'); player.loadModule('cc'); } else { player.unloadModule('captions'); player.unloadModule('cc'); }
    } catch (e) { /* a control the player refuses is not worth an error */ }
  }
  const fillPill = function (el) { el.parentElement.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%'); };
  const volSlider = $('#volSlider'), spdSlider = $('#spdSlider'), ccBtn = $('#ccBtn'), chBtn = $('#chBtn'), chList = $('#chList');
  volSlider.value = LS.get('vol', 100); $('#volOut').textContent = volSlider.value; fillPill(volSlider);
  volSlider.addEventListener('input', function () { const v = Number(volSlider.value); LS.set('vol', v); $('#volOut').textContent = v; fillPill(volSlider); try { if (player && playerReady) { player.setVolume(v); if (v > 0) player.unMute(); } } catch (e) { /* ignore */ } });
  var spdDrag = false;     // dragging with the mouse or a finger snaps to the quarter steps (1.00, 1.25 ...); the − and + buttons and the arrow keys move by 0.05
  function setRate(r) {
    r = Math.min(2, Math.max(0.5, Math.round(r * 20) / 20)); LS.set('podRate', r); spdSlider.value = r; $('#spdOut').textContent = rateText(r); fillPill(spdSlider);
    try { if (player && playerReady) player.setPlaybackRate(r); } catch (e) { /* ignore */ }
  }
  spdSlider.value = LS.get('podRate', 1); $('#spdOut').textContent = rateText(Number(spdSlider.value)); fillPill(spdSlider);
  spdSlider.addEventListener('pointerdown', function () { spdDrag = true; });
  window.addEventListener('pointerup', function () { spdDrag = false; });
  spdSlider.addEventListener('input', function () { let v = Number(spdSlider.value); if (spdDrag) { const q = Math.round(v * 4) / 4; if (Math.abs(v - q) <= 0.0501) v = q; } setRate(v); });
  $('#spdDn').addEventListener('click', function () { setRate(Number(spdSlider.value) - 0.05); });
  $('#spdUp').addEventListener('click', function () { setRate(Number(spdSlider.value) + 0.05); });
  function ccLabel() { const on = LS.get('podCC', false); ccBtn.textContent = on ? 'CC on' : 'CC off'; ccBtn.classList.toggle('on', on); ccBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  ccLabel(); ccBtn.addEventListener('click', function () { LS.set('podCC', !LS.get('podCC', false)); ccLabel(); applyPlayerPrefs(); });
  // Chapters: the creator's own timestamps in the episode description ("12:30 Topic"). Read once (1 quota unit), remembered.
  function parseChapters(text) {
    const out = []; String(text || '').split(/\r?\n/).forEach(function (line) {
      const m = /^\s*[\(\[]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\)\]]?\s*[-–—:.|]?\s*(.+?)\s*$/.exec(line); if (!m) return;
      const p = m[1].split(':').map(Number), t = p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
      if (!out.length || t > out[out.length - 1].t) out.push({ t: t, title: m[2].replace(/^[-–—:.|\s]+/, '') });
    });
    return out.length >= 3 ? out : [];
  }
  async function podChapters(vid) {      // YouTube's own chapter list via your Supabase "chapters" function; else timestamps the creator wrote in the description
    const hit = await idb.get('ch_' + vid); if (hit && hit.v === 2) return hit.ch;
    let ch = null, sure = false;
    if (window.SR_SYNC && SR_SYNC.url) {
      try { const j = await getJson(SR_SYNC.url + '/functions/v1/chapters?v=' + enc(vid), { timeout: 12000 }); if (j && Array.isArray(j.chapters)) { ch = j.chapters.filter(function (c) { return c && c.title && c.t >= 0; }); sure = true; } } catch (e) { /* the function may not be set up; fall back */ }
    }
    if ((!ch || !ch.length) && settings.ytKey) {
      bumpUsage('pod');
      const j = await getJson(YT_API + 'videos?part=snippet&id=' + enc(vid) + '&key=' + enc(settings.ytKey), { timeout: 12000 });
      ch = parseChapters(j.items && j.items[0] && j.items[0].snippet && j.items[0].snippet.description); sure = true;
    }
    ch = ch || []; if (sure) idb.set('ch_' + vid, { ch: ch, v: 2 }); return ch;
  }
  var chNow = [], chShown = LS.get('chOpen', false);
  const chTime = function (t) { return Math.floor(t / 3600) ? Math.floor(t / 3600) + ':' + String(Math.floor(t % 3600 / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0') : Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  var chState = '';
  function chView() {
    const pod = !$('#podOnly').hidden;
    if (!pod || !chNow.length) { chBtn.hidden = true; chBtn.setAttribute('aria-expanded', 'false'); chList.hidden = true; chList.innerHTML = ''; return; }   // no chapters: nothing to show
    chBtn.hidden = false;
    chBtn.disabled = false; chList.hidden = !chShown;
    chBtn.textContent = (chShown ? 'Hide chapters ▴' : 'Chapters (' + chNow.length + ') ▾'); chBtn.setAttribute('aria-expanded', chShown ? 'true' : 'false');
    chList.innerHTML = chNow.map(function (c, i) { return '<li><button type="button" class="chrow" data-t="' + c.t + '"><b>' + chTime(c.t) + '</b><span>' + esc(c.title) + '</span></button></li>'; }).join('');
  }
  chBtn.addEventListener('click', function () { chShown = !chShown; LS.set('chOpen', chShown); chView(); });
  chList.addEventListener('click', function (e) { const b = e.target.closest('.chrow'); if (!b || !player || !playerReady) return; try { player.seekTo(Number(b.dataset.t), true); if (playerState !== YT_STATE.PLAYING) player.playVideo(); } catch (er) { /* ignore */ } });
  setInterval(function () {   // highlight the chapter that is playing
    if (!chNow.length || chList.hidden || !player || !playerReady) return;
    try { const c = player.getCurrentTime(); let at = 0; chNow.forEach(function (x, i) { if (c >= x.t) at = i; }); [].forEach.call(chList.querySelectorAll('.chrow'), function (b, i) { b.classList.toggle('on', i === at); }); } catch (e) { /* ignore */ }
  }, 1000);
  function seekBy(d) { try { const c = player.getCurrentTime(), t = player.getDuration(); player.seekTo(Math.max(0, Math.min((t || 1e9) - 1, c + d)), true); } catch (e) { /* ignore */ } }
  $('#btnBack15').addEventListener('click', function () { seekBy(-15); });
  $('#btnFwd30').addEventListener('click', function () { seekBy(30); });
  // drag or tap the bar. The bar and time follow the finger; the video jumps when you let go (also while paused).
  let seekAt = null;
  const seekFrac = function (e) { const r = $('#seekBar').getBoundingClientRect(); return r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0; };
  function seekPaint(f) {
    let d = 0; try { d = player.getDuration(); } catch (e) { /* ignore */ }
    if (!(d > 0)) return 0;
    $('#barFill').style.width = f * 100 + '%'; $('#miniBar').style.setProperty('--p', f * 100 + '%'); $('#tCur').textContent = chTime(Math.floor(d * f));
    return d;
  }
  $('#seekBar').addEventListener('pointerdown', function (e) { if (!player || !playerReady || !e.isPrimary) return; seekAt = seekFrac(e); try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } seekPaint(seekAt); });
  $('#seekBar').addEventListener('pointermove', function (e) { if (seekAt !== null) seekPaint(seekAt = seekFrac(e)); });
  $('#seekBar').addEventListener('pointercancel', function () { seekAt = null; });
  $('#seekBar').addEventListener('pointerup', function (e) { if (seekAt === null) return; const f = seekFrac(e), d = seekPaint(f); seekAt = null; if (d) try { player.seekTo(d * f, true); } catch (er) { /* ignore */ } });
  function podToolsUi(t, pod) {
    $('#podOnly').hidden = !pod; $('#spdCol').hidden = !pod || concertNow(); chNow = []; chState = 'Looking for chapters…'; chView();
    if (!pod || !t || !t.videoId) return;
    if (SRVimeo.isVimeo(t.videoId)) { chState = 'No setlist chapters on this video'; chView(); return; }
    const vid = t.videoId; podChapters(vid).then(function (ch) { if (current && current.videoId === vid) { chNow = ch; chState = ch.length ? '' : concertNow() ? 'No setlist chapters on this video' : 'No chapters in this episode'; chView(); } }, function () { if (current && current.videoId === vid) { chState = 'Chapters unavailable right now'; chView(); } });
  }
  function podFollowed(id) { return LS.get('podFollow', []).indexOf(id) >= 0; }
  function togglePodFollow(sh) {
    let f = LS.get('podFollow', []); const on = f.indexOf(sh.id) >= 0;
    f = on ? f.filter(function (x) { return x !== sh.id; }) : [sh.id].concat(f); LS.set('podFollow', f);
    toast(on ? 'Unfollowed ' + sh.n + '.' : 'Following ' + sh.n + '. It is in Your shows on the Podcasts tab.'); updateFavBtn(); renderPodRows();
  }
  function podNowUi(t) {     // a podcast has a show, not an artist or an album
    paintSaveShow(t);
    const sh = podShowNow(), pod = podListNow();
    $('#btnBand').textContent = concertNow() ? 'More shows' : pod ? 'Go to show' : 'Go to artist'; $('#btnAlbum').hidden = pod; $('#btnLike').hidden = pod; updateFavBtn();
    if (pod) { const al = $('#npAlbum'), part = /\(part (\d+ of \d+)\)$/.exec(t.title); if (al) al.textContent = concertNow() ? 'Full concert' + (part ? ' · part ' + part[1] : '') : 'Podcast'; }
    $('#btnBack15').hidden = $('#btnFwd30').hidden = !pod || concertNow(); $('#ccBtn').hidden = concertNow();
    podAbout(t, pod ? sh : null); podToolsUi(t, pod); concertAbout(t);
  }
  $('#podAbout').addEventListener('click', function (e) { const b = e.target.closest('.abmore'); if (!b) return; const p = b.previousElementSibling; p.classList.toggle('open'); b.textContent = p.classList.contains('open') ? 'Less' : 'More'; });
  async function podShowText(sh, box) {   // the show's full description from its YouTube channel (1 quota unit, remembered)
    if (!settings.ytKey) return;
    let d = await idb.get('chd_' + sh.id); d = d && d.d;
    if (d === undefined || d === null) { try { bumpUsage('pod'); const j = await getJson(YT_API + 'channels?part=snippet&id=' + enc(sh.id) + '&key=' + enc(settings.ytKey), { timeout: 12000 }); d = String((j.items && j.items[0] && j.items[0].snippet && j.items[0].snippet.description) || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 1500); idb.set('chd_' + sh.id, { d: d }); } catch (e) { return; } }
    const el = box.querySelector('.abshow'); if (el && d && d.length > (sh.d || '').length) el.innerHTML = '<b>About the show</b> ' + esc(d);
  }
  async function podAbout(t, sh) {   // near the top for episodes: when it came out, how long, what it is about, and the show
    const box = $('#podAbout'); if (!box) return;
    if (!sh || !t) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false; let ep = null;
    for (const k of ['pod_', 'podl_']) { const c = await idb.get(k + sh.id); ep = c && c.eps && c.eps.find(function (x) { return x.id === t.videoId; }); if (ep) break; }
    if (!current || current.videoId !== t.videoId) return;
    const d = ep && ep.date ? new Date(ep.date).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '', meta = [d, ep && ep.sec ? podDur(ep.sec) : ''].filter(Boolean).join(' · ');
    const full = ep && ep.desc ? ep.desc + (ep.desc.length >= 1200 ? '…' : '') : '';
    box.innerHTML = '<details class="infosec" data-k="about"' + (npOpen('about', true) ? ' open' : '') + '><summary>About this episode' + (meta ? ' <span class="abmeta">' + esc(meta) + '</span>' : '') + '</summary>' + (full ? '<p class="abdesc">' + esc(full) + '</p>' + (full.length > 260 ? '<button type="button" class="abmore">More</button>' : '') : '') + (sh.d ? '<div class="abshow"><b>About the show</b> ' + esc(sh.d) + '</div><button type="button" class="abmore">More</button>' : '') + '</details>';
    podShowText(sh, box);
  }
  function renderNow(t) {
    $('#npTitle').textContent = noPart(t.title); $('#npArtist').textContent = t.artist; updateFavBtn(); updateLikeBtn(t); concertBtn(t); { const al = $('#npAlbum'); if (al) al.textContent = t.album || ''; } podNowUi(t);
    paintSong(t.title, t.artist, t.art || ytThumb(t.videoId)); { const rc = $('#dcResume'); if (rc) rc.innerHTML = ''; }
    $('#npStation').textContent = modeName();
    const img = $('#art'), a0 = t.art || ytThumb(t.videoId); if (a0) img.src = a0; else img.removeAttribute('src');
    document.title = t.title + ' – ' + t.artist;
  }
  function modeName() { return !mode ? '' : mode.kind === 'station' ? (st ? st.name : '') : mode.list.name; }
  var podDescMap = { id: '', m: {} };
  async function podDescs(sh) {     // episode descriptions already fetched for this show (no new YouTube calls)
    if (podDescMap.id === sh.id) return;
    const m = {}; for (const k of ['pod_', 'podl_']) { const c = await idb.get(k + sh.id); ((c && c.eps) || []).forEach(function (e) { if (!m[e.id]) m[e.id] = e.desc; }); }
    podDescMap = { id: sh.id, m: m };
  }
  function upCards(rows, pod) {      // Up next as cards: art, title, and a second line (a podcast's short description, or the artist), 2 lines max
    $('#nextUp').innerHTML = rows.map(function (r) {
      const t = r.t || {}, vid = t.vid || t.videoId || '', title = t.title || r.s;
      const img = t.art || (vid ? ytThumb(vid) : '') || (!pod && t.artist ? artCache[t.artist] || thumbForArtist(t.artist) : ''), sub = pod ? (function (d) { return d.length > 110 ? d.slice(0, 110).replace(/\s+\S*$/, '') + '…' : d; })(podDescMap.m[vid] || '') : (t.artist || '');
      const attr = (pod || !t.artist ? '' : 'data-art-for="' + esc(t.artist) + '" ') + (r.q !== undefined ? 'data-q="' + r.q + '"' : r.p !== undefined ? 'data-p="' + r.p + '"' : r.sp !== undefined ? 'data-sp="' + r.sp + '"' : '');
      const inner = (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : dface(title)) + '<span><b>' + esc(title) + '</b>' + (sub ? '<em>' + esc(sub) + '</em>' : '') + '</span>';
      return '<li>' + (r.q !== undefined || r.p !== undefined || r.sp !== undefined ? '<button type="button" class="uprow upcard" ' + attr + '>' + inner + '</button>' : '<div class="upcard" ' + attr + '>' + inner + '</div>') + '</li>';
    }).join(''); lazyArt($('#nextUp'));
  }
  function renderNextUp() {
    const rows = queue.map(function (t, i) { return { s: t.title + ' – ' + t.artist, q: i, t: t }; });
    const m = mode;   // songs not looked up yet cost nothing to show
    if (m && m.kind === 'station' && m.plan) m.plan.forEach(function (x, i) { if (rows.length < 10) rows.push({ s: x.title + ' – ' + x.artist, sp: i, t: x }); });
    else if (m && m.kind === 'list') for (let i = m.pos; i < m.order.length && rows.length < 10; i++) { const t = m.list.tracks[m.order[i]]; rows.push({ s: t.title + ' – ' + t.artist, p: i, t: t }); }
    const psh = podShowNow(); $('#nextUp').classList.add('cards');
    upCards(rows.slice(0, 10), !!psh);
    if (psh) podDescs(psh).then(function () { if (podShowNow() === psh) upCards(rows.slice(0, 10), true); });
  }
  // tap a song in "Up next" to play it now; the songs after it keep their order
  $('#nextUp').addEventListener('click', function (e) {
    const b = e.target.closest('.uprow'); if (!b || !mode) return;
    if (b.dataset.q !== undefined) queue.splice(0, Number(b.dataset.q));
    else if (mode.kind === 'list' && b.dataset.p !== undefined) { epoch++; filling = null; queue = []; mode.pos = Number(b.dataset.p); }
    else if (mode.kind === 'station' && b.dataset.sp !== undefined) { epoch++; filling = null; queue = []; mode.plan.splice(0, Number(b.dataset.sp)); }
    else return;
    advancing = false; advance();
  });
  function renderHistory() {
    $('#history').innerHTML = historyList.slice(1).map(function (t) {
      return '<li><a href="' + esc(SRVimeo.isVimeo(t.videoId) ? SRVimeo.url(t.videoId) : 'https://www.youtube.com/watch?v=' + t.videoId) + '" target="_blank" rel="noopener">' + esc(t.title) + '</a> – ' + esc(t.artist) + '</li>';
    }).join('');
  }

  // the car / headphones / Siri "play" button: start again, and try once more if the first try did not take
  function remotePlay() {
    intr.on = false; intr.resume = false; userPaused = false;
    try { const sp = silentAudio().play(); if (sp && sp.catch) sp.catch(function () {}); } catch (e) { /* ignore */ }
    if (player && playerReady && current) {
      player.playVideo();
      setTimeout(function () { if (playerState !== YT_STATE.PLAYING && !userPaused) { try { player.playVideo(); } catch (e) { /* ignore */ } } }, 1500);
    } else if (getResume()) doResume();   // the page was reloaded while you were away: pick up where you left off
  }
  // lock-screen / headset controls
  function setMediaSession(t) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: modeName() || 'Wavelength', artwork: t.art ? [{ src: t.art, sizes: '300x300', type: 'image/jpeg' }] : [] });
      navigator.mediaSession.setActionHandler('play', remotePlay);   // car, headphones, Siri "play"
      navigator.mediaSession.setActionHandler('stop', function () { userPauseNote(); userPaused = true; player && player.pauseVideo(); });
      navigator.mediaSession.setActionHandler('pause', function () { userPauseNote(); userPaused = true; player && player.pauseVideo(); });
      navigator.mediaSession.setActionHandler('nexttrack', skip);
      navigator.mediaSession.setActionHandler('previoustrack', prev);
      navigator.mediaSession.setActionHandler('seekto', function (d) { try { if (player && d && d.seekTime >= 0) { player.seekTo(d.seekTime, true); updatePosition(); } } catch (e) { /* ignore */ } });
      navigator.mediaSession.setActionHandler('seekbackward', null);   // iPhone hides next/previous if these exist
      navigator.mediaSession.setActionHandler('seekforward', null);
    } catch (e) { /* not supported */ }
  }

  // ---- other audio on the phone (a call, Siri, another app) and speaker / headphone changes
  // Web pages cannot see phone calls directly. The platform pauses audio by itself when it can, and tells the page through
  // navigator.audioSession (iPhone Safari-based browsers, "interrupted" / back to "active") and through our own silent sound being paused.
  // These listeners make sure the YouTube player really pauses too, and carries on by itself when the interruption is over.
  function userPauseNote() { lastUserPauseAt = Date.now(); intr.resume = false; }
  function playingNow() { return playerState === YT_STATE.PLAYING || (playerState === 3 && !userPaused); }
  function interruptStart() {
    if (intr.on || !current || !player || !playerReady) return;
    const now = Date.now();
    intr.on = true; intr.t = now;
    intr.resume = (playingNow() || now - lastPlayingAt < 3500) && now - lastUserPauseAt > 3500;   // you had not paused it yourself
    if (intr.resume) { userPaused = false; try { player.pauseVideo(); } catch (e) { /* ignore */ } setPlayIcon(false); setStatus('Paused while your phone is busy. It will pick up again when that is over.'); }
  }
  function interruptEnd() {
    if (!intr.on) return;
    intr.on = false; const go = intr.resume; intr.resume = false;
    if (!go || userPaused || !player || !playerReady || !current) { if (go) setStatus(''); return; }
    const kick = function (n) {
      if (playerState === YT_STATE.PLAYING || userPaused || intr.on) return;
      try { silentAudio().play().catch(function () {}); } catch (e) { /* ignore */ }
      try { player.playVideo(); } catch (e) { /* ignore */ }
      if (n < 3) setTimeout(function () { kick(n + 1); }, 1500 * (n + 1)); else setStatus('Tap the ▶ button to continue.');
    };
    setTimeout(function () { kick(0); }, 600);
  }
  try {
    if (navigator.audioSession) {
      navigator.audioSession.type = 'playback';   // music: ends other apps' audio and is interrupted properly by calls, even with the silent switch on
      navigator.audioSession.addEventListener('statechange', function () { if (navigator.audioSession.state === 'interrupted') interruptStart(); else interruptEnd(); });
    }
  } catch (e) { /* older browsers: the silent-sound sensor below covers it */ }
  document.addEventListener('visibilitychange', function () {   // back in the app after the call: carry on, but only if the phone says the interruption is over
    if (document.visibilityState !== 'visible' || !intr.on || !navigator.audioSession) return;
    setTimeout(function () { if (navigator.audioSession.state !== 'interrupted') interruptEnd(); }, 800);
  });
  setInterval(function () { if (intr.on && navigator.audioSession && navigator.audioSession.state !== 'interrupted' && Date.now() - intr.t > 1500) interruptEnd(); }, 2000);
  // speakers or headphones taken away (unplugged, Bluetooth off) while playing: pause, and wait for you to press play
  (function watchOutputs() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices || !navigator.mediaDevices.addEventListener) return;
    const count = function () { return navigator.mediaDevices.enumerateDevices().then(function (d) { return d.filter(function (x) { return x.kind === 'audiooutput'; }).length; }).catch(function () { return -1; }); };
    let outs = -1; count().then(function (n) { outs = n; });
    navigator.mediaDevices.addEventListener('devicechange', async function () {
      const n = await count();
      if (outs >= 0 && n >= 0 && n < outs && playingNow() && player) { userPauseNote(); userPaused = true; try { player.pauseVideo(); } catch (e) { /* ignore */ } setPlayIcon(false); setStatus('Paused because your speakers or headphones changed. Press play when you are ready.'); }
      outs = n;
    });
  })();
  function dropBigResume() { const b = document.getElementById('bigResume'); if (b) b.remove(); }

  // keep the screen on (some phones stop the music when the screen locks)
  let wake = null;
  async function requestWake() {
    if (!settings.wakeLock || !('wakeLock' in navigator) || wake) return;
    try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', function () { wake = null; }); } catch (e) { wake = null; }
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && playerState === YT_STATE.PLAYING) requestWake(); });

  setInterval(function () {
    if (!player || !playerReady || playerState !== YT_STATE.PLAYING || seekAt !== null) return;
    try { const d = player.getDuration(), c = player.getCurrentTime(); if (d > 0) { const w = Math.min(100, (c / d) * 100) + '%'; $('#barFill').style.width = w; $('#miniBar').style.setProperty('--p', w); $('#tCur').textContent = chTime(Math.floor(c)); $('#tDur').textContent = chTime(Math.floor(d)); } } catch (e) { /* ignore */ }
  }, 500);

  // ad guard (best effort): if YouTube slips an ad in, the player reports a different video than the one we asked for. Mute until our song is back.
  let adMuted = false, adStrikes = 0;
  // keep the play/pause button honest: it always shows what the player is really doing right now
  setInterval(function () {
    if (!player || !playerReady) return;
    try { const st = player.getPlayerState(); playerState = st; setPlayIcon(st === YT_STATE.PLAYING || (st === 3 && !userPaused)); if (st === YT_STATE.PLAYING) { lastPlayingAt = Date.now(); dropBigResume(); } } catch (e) { /* player not ready yet */ }
  }, 400);
  setInterval(function () {
    if (!player || !playerReady || !current) return;
    let id = ''; try { id = ((player.getVideoData && player.getVideoData()) || {}).video_id || ''; } catch (e) { return; }
    if (!id) return;
    if (id !== current.videoId && playerState === YT_STATE.PLAYING) {
      if (++adStrikes >= 2 && !adMuted) { adMuted = true; try { player.mute(); } catch (e) { /* ignore */ } setStatus('An ad slipped in, so I muted it. Your song starts when it ends.'); }
    } else if (id === current.videoId) {
      adStrikes = 0;
      if (adMuted) { adMuted = false; try { player.unMute(); } catch (e) { /* ignore */ } setStatus(''); }
    }
  }, 500);

  // ------------------------------------------------------------------ controls
  function skip() { if (!mode) return; clearTimeout(watchdog); settle(false); advance(); }
  // Back: restart the song if it has played a few seconds, otherwise return to the previous one
  function prev() {
    if (!mode || !current || advancing || !player || !playerReady) return;
    let pos = 0; try { pos = player.getCurrentTime(); } catch (e) { /* ignore */ }
    if (pos > 4 || historyList.length < 2) { player.seekTo(0, true); return; }
    clearTimeout(watchdog);
    const back = historyList[1];
    queue.unshift(current); historyList = historyList.slice(2);
    playTrack(back);
  }
  function playPause() {
    if (!player || !playerReady) return;
    let st = playerState; try { st = player.getPlayerState(); } catch (e) { /* use the last known state */ }
    if (st === YT_STATE.PLAYING || (st === 3 && !userPaused)) { userPauseNote(); userPaused = true; player.pauseVideo(); setPlayIcon(false); } else { intr.on = false; intr.resume = false; userPaused = false; player.playVideo(); setPlayIcon(true); }
  }
  function thumbs(kind, quiet) {
    if (!mode || mode.kind !== 'station' || !st || !current) return;
    C.feedback(st, current.artistKey, kind, current.key); saveStations();
    if (mode && mode.plan) { mode.plan = []; planAhead(); }   // your thumbs change what comes next, so re-plan
    if (kind === 'down') {
      const a = st.artists[current.artistKey], s0 = st, offer = a && !a.seed && a.downs >= 2; current.down = 1;
      // a thumbs-down only removes the song; after two for the same artist, offer to drop the artist from this station
      toast('Got it, I will not play that one again.', offer ? 9000 : 0, offer ? { label: 'Stop playing ' + a.name, fn: function () {
        C.feedback(s0, a.key, 'ban'); saveStations();
        if (st === s0) { queue = queue.filter(function (q) { return q.artistKey !== a.key; }); if (mode && mode.plan) { mode.plan = []; planAhead(); } renderNextUp(); }
        toast('Done. No more ' + a.name + ' on this station.');
      } } : null);
      skip();
    }
    else { if (!quiet) toast('Nice. More like ' + current.artist + ' coming up.'); const a = st.artists[current.artistKey]; if (a && !a.expanded) expand(a); }
  }

  // ------------------------------------------------------------------ Full Concerts tab: band, then year, then shows in date order
  // concerts.json is built on the PC (nightly/concerts), so browsing costs no YouTube look-ups. A show is [date, venue, source, [video ids], seconds].
  let concerts = null, coBand = '', coYear = '';
  var vimeoArt = {};
  let shows = LS.get('shows', []);
  shows.forEach(function (s) { const n = s.b === 'nugs.net' && SRTime.nugsShow(s.v || ''); if (n) s.b = n.band; });   // plays saved from the old nugs row
  const concertNow = function () { return !!(mode && mode.kind === 'list' && mode.list && (mode.list.show || String(mode.list.id || '').indexOf('tmp_pod_c_') === 0)); };
  const coDates = {}, coFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const coDate = function (d) { if (d.length < 10) return d; return coDates[d] || (coDates[d] = coFmt.format(new Date(d + 'T12:00:00'))); };
  const coKey = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); };
  function homeTab() { const t = LS.get('homeTab', 'music'); return t === 'pod' || t === 'concerts' ? t : 'music'; }
  function setHomeTab(t) {
    LS.set('homeTab', t); document.body.dataset.ht = t;
    const m = $('#homeMusic'), p = $('#homePod'); if (m) m.hidden = t !== 'music'; if (p) p.hidden = t !== 'pod';
    document.querySelectorAll('.hometabs button').forEach(function (x) { const on = x.dataset.t === t; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
    if (t === 'concerts') { renderConcerts(); findMyConcerts(); loadNugs(); }
  }
  let concertsP = null, coAll = null, coSl = {}, coPics = {}, coKeep = new Set(), coSize = new Map();
  // which show types are on (any mix). Fan cam = video that isn't pro shot; audio-only is show[6].
  const coKind = { pro: true, fan: true, audio: true };   // every visit starts with all three on
  const kindOf = function (s) { return s[6] ? 'audio' : s[5] ? 'pro' : 'fan'; };
  const ofKind = function (s) { return coKind[kindOf(s)]; };
  const KINDS = [['pro', '★ Pro shot'], ['fan', '📹 Fan cam'], ['audio', '🎧 Audio only']];
  let coFilt = false;
  $('#coBody').addEventListener('toggle', function (e) { if (e.target.className === 'cofilt') coFilt = e.target.open; }, true);
  // one bubble of switches; a type this artist doesn't have is greyed out
  const kindBar = function (has) {
    const n = KINDS.filter(function (k) { return coKind[k[0]]; }).length;
    return '<details class="cofilt"' + (coFilt ? ' open' : '') + '><summary>Filter' + (n < KINDS.length ? ' · ' + n + ' of ' + KINDS.length : '') + '</summary><div class="coseg" role="group" aria-label="Show types">' + KINDS.map(function (k) { return '<button type="button" data-kind="' + k[0] + '" aria-pressed="' + coKind[k[0]] + '"' + (has && !has[k[0]] ? ' disabled' : '') + '>' + k[1] + '</button>'; }).join('') + '</div></details>';
  };
  function pickKind() {
    concerts = coAll.map(function (b) { return [b[0], b[1].filter(ofKind), b[2]]; }).filter(function (b) { return b[1].length; });
    bandIdx = null; mergeFound();
  }
  function loadConcerts() {
    if (!concertsP) concertsP = fetch('concerts.json?v=202').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (j) { coAll = j.bands; coSl = j.sl || {}; coPics = j.pics || {}; coKeep = new Set(j.keep || []); coSize = new Map(coAll.map(function (b) { return [b[0], b[1].length]; })); vimeoArt = j.art || {}; pickKind(); return concerts; }).catch(function (e) { concertsP = null; throw e; });
    return concertsP;
  }
  // the name a band is filed under: "The Disco Biscuits" sits under D
  const coName = function (n) { return coKey(String(n).replace(/&/g, 'and').replace(/^the /i, '')); };
  const coLetter = function (n) { const c = coName(n).charAt(0).toUpperCase(); return c >= 'A' && c <= 'Z' ? c : '#'; };
  // Now Playing: a button to this artist's full shows, when we have any
  function concertBtn(t) {
    const btn = $('#btnLive'); btn.hidden = true;
    if (!t || !t.artist || podListNow()) return;
    loadConcerts().then(function () {
      if (current !== t) return;
      const names = [t.artist, t.artist.split(/\s*(?:,|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b)\s*/i)[0]];
      let band = null;
      for (let i = 0; i < names.length && !band; i++) { const k = coName(names[i]); if (k) band = concerts.find(function (b) { return coName(b[0]) === k; }); }
      if (!band) return;
      btn.dataset.band = band[0]; btn.textContent = 'Live concerts (' + band[1].length + ')'; btn.hidden = false;
    }).catch(function () { /* no list, no button */ });
  }
  // where you are on the Concerts page: home (maybe one genre), the A–Z list, or one artist
  let coGenre = '', coAz = false, coSort = 'new', coFind = '', coTime = '';
  const CO_GENRES = ['Jam', 'Bluegrass', 'Rock', 'Hard Rock', 'Metal', 'Punk', 'Alternative', 'Pop', 'Electronic', 'Hip Hop', 'R&B', 'Funk', 'Jazz', 'Blues', 'Country', 'Folk', 'Reggae', 'Latin', 'World'];
  // Festivals isn't a genre: it picks shows by the festival named in them, whoever played
  let coFest = '';
  const festOf = function (b, s) { if (s.f === undefined) s.f = SRFest(s[1] + ' ' + b[0]); return s.f; };
  const inG = function (b, s) { if (coGenre !== 'Festivals') return !coGenre || b[2] === coGenre; return s ? !!festOf(b, s) : b[1].some(function (x) { return festOf(b, x); }); };
  function openConcerts(band, o) {
    if (band !== undefined) { if (band !== coBand) { coYear = ''; coFind = ''; } coBand = band; }
    if (o) { coGenre = o.genre !== undefined ? o.genre : coGenre; coAz = !!o.az; coTime = o.time || ''; coFest = o.fest || ''; coYear = ''; }
    const b = coBand, g = coGenre, z = coAz, t = coTime, f = coFest;
    if (b || g || z || t) pushView('concerts', 'c|' + b + '|' + g + '|' + z + '|' + t + '|' + f, function () { coGenre = g; coAz = z; coTime = t; coFest = f; openConcerts(b); });
    lastTab = 'home'; document.body.dataset.tab = 'home';
    $('#viewArtist').hidden = true; $('#viewBrowse').hidden = true; $('#viewPlayer').hidden = true; $('#viewHome').hidden = false;
    setHomeTab('concerts');
  }
  const coThumb = function (band) { if (coPics[band[0]]) return coPics[band[0]]; const s = band[1]; for (let i = s.length - 1; i >= 0; i--) { const u = ytThumb(s[i][3][0]); if (u) return u; } return ''; };
  const artistCard = function (b) {
    const img = coThumb(b);
    return '<button type="button" class="tb coartist" data-band="' + esc(b[0]) + '">' + (img ? '<img class="dimg" src="' + esc(img) + '" alt="" loading="lazy">' : dface(b[0])) + '<b>' + esc(b[0]) + '</b><small>' + b[1].length + (b[1].length === 1 ? ' show' : ' shows') + '</small></button>';
  };
  const artistRow = function (title, bands, genre) {
    if (!bands.length) return '';
    const head = genre ? '<button type="button" class="rowgo" data-genre="' + esc(genre) + '">' + esc(title) + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>' : esc(title);
    return '<h2>' + head + '</h2><div class="rowscroll">' + bands.map(artistCard).join('') + '</div>';
  };
  const inGenre = function (rec) { if (!coGenre) return true; const b = concerts && findBand(rec.b); return !!b && b[2] === coGenre; };
  // minor artists: one or two shows in all, not ticked to keep, not one you follow or play. Left out of A-Z, ranked last elsewhere.
  let coMine = new Set();
  const isMinor = function (b) { const n = coSize.get(b[0]); return n !== undefined && n < 3 && !coKeep.has(b[0]) && !coMine.has(coName(b[0])); };
  const findMine = function () { coMine = new Set(myArtists().concat(favs.map(function (f) { return f.name; })).map(coName)); };
  const popular = function (bands, n) { return bands.slice().sort(function (x, y) { return isMinor(x) - isMinor(y) || y[1].length - x[1].length; }).slice(0, n); };
  function renderConcerts() {
    if (!concerts) {
      $('#coBody').innerHTML = '<p class="hint">Loading the shows…</p>';
      loadConcerts().then(renderConcerts).catch(function () { $('#coBody').innerHTML = '<p class="hint">Could not load the show list. Check your connection, then tap Concerts again.</p>'; });
      return;
    }
    const band = concerts.find(function (x) { return x[0] === coBand; });
    if (!band) coBand = '';
    $('#coBack').hidden = !(band || coGenre || coAz || coTime);
    $('#coTitle').textContent = band ? '' : coTime ? 'Timeline' : coAz ? (coGenre || 'All artists') : coFest; $('#coTitle').hidden = !$('#coTitle').textContent;
    if (band) renderCoArtist(band); else renderCoHome();
  }
  // picks by hand (well-loved nights), shown only where that date is in the library
  const CO_START = {
    'Grateful Dead': ['1977-05-08', '1972-08-27', '1970-02-13', '1969-02-27', '1977-05-09', '1990-03-29', '1989-07-07', '1978-12-31'],
    'Phish': ['1997-11-22', '1997-11-17', '1995-12-31', '1994-10-31', '1999-12-31', '2013-10-31', '1998-04-02', '2023-12-31', '2024-04-20'],
    'Billy Strings': ['2022-12-31', '2023-12-31', '2021-10-31', '2022-10-31', '2023-02-25'],
    'Goose': ['2022-06-25', '2023-06-23', '2021-12-31', '2022-11-12'],
    'Widespread Panic': ['1998-04-18', '2000-04-20', '1999-10-31'],
    'Dead & Company': ['2023-07-16', '2023-07-15', '2017-07-02', '2019-12-31'],
    "Umphrey's McGee": ['2009-12-31', '2007-12-31', '2016-12-31']
  };
  const startHere = function (band) {
    const out = [];
    (CO_START[band[0]] || []).forEach(function (d) {
      const night = band[1].filter(function (s) { return s[0] === d; }).sort(function (a, b) { return (b[5] - a[5]) || (b[4] - a[4]); })[0];
      if (night) out.push(showRec(band[0], night));
    });
    return out;
  };
  function renderCoArtist(band) {
    const years = []; band[1].forEach(function (s) { const y = s[0].slice(0, 4); if (years.indexOf(y) < 0) years.push(y); });
    years.reverse();
    if (coYear !== 'all' && years.indexOf(coYear) < 0) coYear = band[1].length <= 30 ? 'all' : years[0];
    const img = coThumb(band), dated = years.filter(function (y) { return y !== '0000'; }), span = dated.length > 1 ? dated[dated.length - 1] + '–' + dated[0] : dated[0] || '';
    $('#coBody').innerHTML = '<div class="cohero">' + (img ? '<img src="' + esc(img) + '" alt="">' : dface(band[0])) + '<div><h2 class="brtitle">' + esc(band[0]) + '</h2><p class="hint">' + esc([band[2] === 'Uncategorized' ? '' : band[2], band[1].length + (band[1].length === 1 ? ' show' : ' shows'), span].filter(Boolean).join(' · ')) + '</p></div></div>' +
      '<div class="btnrow"><button type="button" class="primary" data-co="play">▶ Play</button><button type="button" data-co="time">🕰 Timeline</button><button type="button" data-co="follow" aria-pressed="' + isFav(band[0]) + '">' + (isFav(band[0]) ? '♥ Following' : '♡ Follow') + '</button><a class="plain" href="https://fullsets.fm/search?q=' + enc(band[0]) + '" target="_blank" rel="noopener">More on fullsets.fm ↗</a></div>' +
      showTiles('Start here', startHere(band)) +
      (years.length > 1 ? '<div class="rowscroll coyears">' + ['all'].concat(years).map(function (y) { return '<button type="button" data-year="' + y + '"' + (y === coYear ? ' class="on"' : '') + '>' + (y === 'all' ? 'All years' : y === '0000' ? 'Undated' : y) + '</button>'; }).join('') + '</div>' : '') +
      (band[1].length > 8 ? '<div class="cofilter"><input id="coFind" type="text" placeholder="Find a venue or city" aria-label="Find a venue or city" autocomplete="off" value="' + esc(coFind) + '"><button type="button" data-co="sort">' + (coSort === 'new' ? 'Newest first' : 'Oldest first') + '</button></div>' : '') +
      '<div id="coShows" class="slist"></div>';
    const has = {}; (coAll.find(function (x) { return x[0] === band[0]; }) || band)[1].forEach(function (s) { has[kindOf(s)] = 1; });
    $('#coShows').insertAdjacentHTML('beforebegin', kindBar(has));
    renderCoShows(band);
  }
  function renderCoShows(band) {
    const q = coKey(coFind);
    let list = band[1].filter(function (s) { return q ? coKey(s[1] + ' ' + coDate(s[0])).indexOf(q) >= 0 : coYear === 'all' || s[0].slice(0, 4) === coYear; });
    if (coSort === 'new') list = list.slice().reverse();
    $('#coShows').innerHTML = list.slice(0, 250).map(function (s) { return showRow(showRec(band[0], s), false); }).join('') +
      (list.length > 250 ? '<p class="hint">Showing 250 of ' + list.length + '. Pick a year or search to narrow it.</p>' : '') || '<p class="hint">No shows match.</p>';
  }
  const isPro = function (rec) { if (rec.pro !== undefined) return !!rec.pro; const b = concerts && findBand(rec.b), s = b && b[1].find(function (x) { return x[3][0] === rec.ids[0]; }); return !!(s && s[5]); };
  // sound only, no video
  const isAud = function (rec) { const b = concerts && findBand(rec.b), s = b && b[1].find(function (x) { return x[3][0] === rec.ids[0]; }); return !!(s && s[6]); };
  // the genres you play, follow, save and like come first; the rest keep their usual order
  function byTaste(genres) {
    const score = {};
    const add = function (name, w) { const b = name && findBand(name); if (b && b[2]) score[b[2]] = (score[b[2]] || 0) + w; };
    Object.keys(hist).forEach(function (k) { add(hist[k].a, hist[k].n || 1); });
    favs.forEach(function (f) { add(f.name, 10); });
    savedShows().forEach(function (r) { add(r.b, 5); });
    lists.forEach(function (l) { if (l.liked) l.tracks.forEach(function (t) { add(t.artist, 3); }); });
    return genres.slice().sort(function (a, b) { return (score[b] || 0) - (score[a] || 0); });
  }
  function renderCoHome() {
    findMine();
    const pool = concerts.filter(function (b) { return inG(b); });
    const only = function (recs) { return coKind.pro && !coKind.fan && !coKind.audio ? recs.filter(isPro) : recs; };
    const have = byTaste(CO_GENRES.filter(function (g) { return concerts.some(function (b) { return b[2] === g; }); }));
    const genres = '<div class="rowscroll cochips"><button type="button" data-genre=""' + (coGenre ? '' : ' class="on"') + '>All</button><button type="button" data-genre="Festivals"' + (coGenre === 'Festivals' ? ' class="on"' : '') + '>🎪 Festivals</button>' + have.map(function (g) { return '<button type="button" data-genre="' + esc(g) + '"' + (g === coGenre ? ' class="on"' : '') + '>' + esc(g) + '</button>'; }).join('') + '</div>';
    const chips = kindBar() + genres;
    if (coTime) { renderTimeline(chips); return; }
    if (coAz) { $('#coBody').innerHTML = chips + azList(pool); return; }
    if (coGenre === 'Festivals') { $('#coBody').innerHTML = '<div class="cotop"><button type="button" data-co="az">A–Z artists</button><button type="button" data-co="time">🕰 Timeline</button>' + kindBar() + '</div>' + genres + festView(); return; }
    const mine = [], seen = {};
    myArtists().forEach(function (n) { const b = findBand(n); if (b && !seen[b[0]] && (!coGenre || b[2] === coGenre) && mine.length < 20) { seen[b[0]] = 1; mine.push(b); } });
    const pls = coGenre ? [] : lists.filter(function (l) { return l.show; });
    $('#coBody').innerHTML = '<div class="cotop"><button type="button" data-co="az">A–Z artists</button><button type="button" data-co="time">🕰 Timeline</button>' + kindBar() + '</div>' + genres +
      showTiles('Continue listening', only(continuing().filter(inGenre))) +
      showTiles('Full concerts for you', only(forYou().filter(inGenre))) +
      showTiles('Saved shows', only(savedShows().filter(inGenre)).slice(0, 30)) +
      artistRow('Your artists', mine) +
      showTiles('On this day', only(onThisDay().filter(inGenre))) +
      rowHtml('Your concert playlists', pls.map(function (l) { return tileBtn('data-showpl="' + esc(l.id) + '"', l.name, l.tracks.length + ' parts', (l.tracks[0] || {}).art || ''); }).join('')) +
      artistRow('Popular artists', coGenre ? popular(pool, 30) : popular([].concat.apply([], have.map(function (g) { return popular(pool.filter(function (b) { return b[2] === g; }), 2); })), 22)) +
      (coGenre ? '' : have.map(function (g) { return artistRow(g, popular(pool.filter(function (b) { return b[2] === g; }), 14), g); }).join(''));
  }
  // one card per festival, or one festival's shows, newest first
  function festView() {
    const all = {};
    concerts.forEach(function (b) { b[1].forEach(function (s) { const f = festOf(b, s); if (f) (all[f] || (all[f] = [])).push([b[0], s]); }); });
    if (!coFest) return '<div class="cogrid">' + Object.keys(all).sort(function (x, y) { return all[y].length - all[x].length; }).map(function (f) {
      const x = all[f].find(function (p) { return ytThumb(p[1][3][0]); }), img = x && ytThumb(x[1][3][0]);
      return '<button type="button" class="tb coartist" data-fest="' + esc(f) + '">' + (img ? '<img class="dimg" src="' + esc(img) + '" alt="" loading="lazy">' : dface(f)) + '<b>' + esc(f) + '</b><small>' + all[f].length + (all[f].length === 1 ? ' show' : ' shows') + '</small></button>';
    }).join('') + '</div>';
    const list = (all[coFest] || []).sort(function (x, y) { return y[1][0].localeCompare(x[1][0]) || x[0].localeCompare(y[0]); });
    const years = Array.from(new Set(list.map(function (x) { return x[1][0].slice(0, 4); }))).filter(function (y) { return y !== '0000'; });
    const shown = list.filter(function (x) { return !coYear || coYear === 'all' || x[1][0].slice(0, 4) === coYear; });
    return (years.length > 1 ? '<div class="rowscroll coyears">' + ['all'].concat(years).map(function (y) { return '<button type="button" data-year="' + y + '"' + (y === (coYear || 'all') ? ' class="on"' : '') + '>' + (y === 'all' ? 'All years' : y) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="slist">' + shown.slice(0, 250).map(function (x) { return showRow(showRec(x[0], x[1]), true); }).join('') + '</div>' +
      (shown.length > 250 ? '<p class="hint">Showing 250 of ' + shown.length + '. Pick a year to narrow it.</p>' : shown.length ? '' : '<p class="hint">No shows match.</p>');
  }
  // every artist in one list, show count on the right, with an alphabet down the side to slide through
  function azList(all) {
    const pool = all.filter(function (b) { return !isMinor(b); }), minor = coGenre ? all.filter(isMinor) : [];   // a genre's list keeps them, at the bottom
    const sorted = pool.slice().sort(function (x, y) { const a = coName(x[0]), b = coName(y[0]); return (coLetter(x[0]) === '#' ? 0 : 1) - (coLetter(y[0]) === '#' ? 0 : 1) || a.localeCompare(b); });
    const letters = [], id = function (l) { return l === '#' ? 'num' : l; };
    const rows = sorted.map(function (b) {
      const l = coLetter(b[0]), first = letters.indexOf(l) < 0; if (first) letters.push(l);
      return '<button type="button" class="srow corow"' + (first ? ' id="co-' + id(l) + '"' : '') + ' data-band="' + esc(b[0]) + '"><span><b>' + esc(b[0]) + '</b></span><small aria-label="' + b[1].length + ' shows">' + b[1].length + '</small></button>';
    }).join('');
    return '<nav class="coaz" aria-label="Jump to a letter">' + letters.map(function (l) { return '<button type="button" data-jump="' + id(l) + '">' + l + '</button>'; }).join('') + '</nav><div class="slist coall">' + rows +
      (minor.length ? '<h2>More ' + esc(coGenre) + '</h2>' + minor.sort(function (x, y) { return coName(x[0]).localeCompare(coName(y[0])); }).map(function (b) { return '<button type="button" class="srow corow" data-band="' + esc(b[0]) + '"><span><b>' + esc(b[0]) + '</b></span><small aria-label="' + b[1].length + ' shows">' + b[1].length + '</small></button>'; }).join('') : '') + '</div>';
  }
  const coJump = function (l) { const h = document.getElementById('co-' + l); if (h) h.scrollIntoView({ block: 'start' }); };
  // slide a finger (or the mouse, button held) along the letters
  const coSlide = function (e) {
    if (!e.target.closest('.coaz') || (e.type === 'pointermove' && !e.buttons)) return;
    const at = document.elementFromPoint(e.clientX, e.clientY), b = at && at.closest('.coaz [data-jump]');
    if (b) coJump(b.dataset.jump);
  };
  $('#coBody').addEventListener('pointerdown', function (e) { const n = e.target.closest('.coaz'); if (n && e.target.releasePointerCapture) { try { e.target.releasePointerCapture(e.pointerId); } catch (er) { /* not captured */ } } coSlide(e); });
  $('#coBody').addEventListener('pointermove', coSlide);
  // ---- Timeline: years > months > days > shows. Only one screenful of tiles is ever drawn, so 17,000 shows stay quick.
  const CT_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let ctBand = '', ctPick = new Set(), ctFav = false, ctCap = 100, ctAnim = '', ctAt = null, ctSwiped = false;
  const ctTitle = function (t) {
    if (t === 'all') return 'All years';
    if (t === '0000') return 'No date';
    const y = t.slice(0, 4), m = CT_MON[+t.slice(5, 7) - 1];
    if (t.length === 4) return y;
    if (t.slice(-1) === 'u') return t.length === 6 ? y + ', month unknown' : m + ' ' + y + ', day unknown';
    return t.length === 7 ? m + ' ' + y : coDate(t);
  };
  // every show that passes the genre, pro, band and favorites filters
  function ctShows() {
    const key = coKey(ctBand), exact = key && concerts.find(function (b) { return coKey(b[0]) === key; });
    let mine = null, saved = null;
    if (ctFav) {
      mine = new Set(myArtists().concat(favs.map(function (f) { return f.name; })).map(findBand));
      saved = new Set(savedShows().map(function (r) { return r.ids[0]; }));
    }
    const out = [];
    concerts.forEach(function (b) {
      if (ctPick.size ? !ctPick.has(b[0]) : key && (exact ? b !== exact : coKey(b[0]).indexOf(key) < 0)) return;   // ticked names win over typed text
      b[1].forEach(function (s) { if (inG(b, s) && (!mine || mine.has(b) || saved.has(s[3][0]))) out.push([b[0], s]); });
    });
    return out;
  }
  const ctCount = function (list, from, to) { const n = {}; list.forEach(function (x) { const k = x[1][0].slice(from, to); n[k] = (n[k] || 0) + 1; }); return n; };
  // bands playing each day of the month, busiest first
  const ctNames = function (list) {
    const days = {};
    list.forEach(function (x) { const d = x[1][0].slice(8, 10); if (d) { const n = days[d] || (days[d] = {}), f = festOf(x, x[1]), name = f ? '🎪 ' + f : x[0]; n[name] = (n[name] || 0) + 1; } });
    Object.keys(days).forEach(function (d) { const n = days[d]; days[d] = Object.keys(n).sort(function (a, b) { return (b.indexOf('🎪') === 0) - (a.indexOf('🎪') === 0) || n[b] - n[a] || a.localeCompare(b); }); });
    return days;
  };
  // six fit on a wide screen (3 rows of 2), three on a phone (3 rows); the rest are counted
  const ctWho = function (bands) {
    if (!bands) return '';
    return '<span class="ctwho' + (bands.length > 3 ? ' two' : '') + '">' + bands.slice(0, 6).map(function (b) { return '<i>' + esc(b.replace(/^the /i, '')) + '</i>'; }).join('') + '</span>' +
      (bands.length > 3 ? '<em class="n3">+' + (bands.length - 3) + '</em>' : '') + (bands.length > 6 ? '<em class="n6">+' + (bands.length - 6) + '</em>' : '');
  };
  const ctTile = function (time, label, n, max, bars, names) {
    const peak = bars ? Math.max(1, Math.max.apply(null, bars)) : 0;
    return '<button type="button" class="cttile" data-time="' + time + '" style="--heat:' + (n ? Math.round(10 + 60 * Math.sqrt(n / max)) : 0) + '%"' + (n ? '' : ' disabled') + ' aria-label="' + esc(ctTitle(time)) + ', ' + n + (n === 1 ? ' show' : ' shows') + '"><b>' + label + '</b>' + (names === undefined ? '<small>' + (n || '') + '</small>' : names) +
      (bars ? '<span class="ctbars" aria-hidden="true">' + bars.map(function (v) { return '<i style="height:' + Math.round(100 * v / peak) + '%"></i>'; }).join('') + '</span>' : '') + '</button>';
  };
  function ctView(all) {
    const t = coTime, list = all.filter(function (x) { return SRTime.inTime(x[1][0], t); });
    if (!list.length) return '<p class="hint">No shows here with these filters.</p>';
    const extra = function (time, n, label) { return n ? '<div class="btnrow"><button type="button" data-time="' + time + '">' + label + ' (' + n + ')</button></div>' : ''; };
    if (t === 'all') {
      const byY = ctCount(list, 0, 4), byM = ctCount(list, 0, 7), years = Object.keys(byY).filter(function (y) { return y !== '0000'; }).sort().reverse();
      const max = Math.max.apply(null, years.map(function (y) { return byY[y]; }).concat(1));
      let html = '', dec = '';
      years.forEach(function (y) {
        const d = y.slice(0, 3) + '0s';
        if (d !== dec) { html += (dec ? '</div>' : '') + '<h2>' + d + '</h2><div class="ctgrid y">'; dec = d; }
        html += ctTile(y, y, byY[y], max, CT_MON.map(function (m, i) { return byM[y + '-' + String(i + 101).slice(1)] || 0; }));
      });
      return html + (dec ? '</div>' : '') + extra('0000', byY['0000'], 'Shows with no date');
    }
    if (t.length === 4 && t !== '0000') {
      const byM = ctCount(list, 5, 7), byD = ctCount(list, 5, 10), max = Math.max.apply(null, CT_MON.map(function (m, i) { return byM[String(i + 101).slice(1)] || 0; }).concat(1));
      return '<div class="ctgrid m">' + CT_MON.map(function (m, i) {
        const mm = String(i + 101).slice(1), bars = [];
        for (let d = 1; d <= 31; d++) bars.push(byD[mm + '-' + String(d + 100).slice(1)] || 0);
        return ctTile(t + '-' + mm, m, byM[mm] || 0, max, bars);
      }).join('') + '</div>' + extra(t + '-u', byM[''], 'Month not known');
    }
    if (t.length === 7 && t.slice(-1) !== 'u') {
      const byD = ctCount(list, 8, 10), who = ctNames(list), y = +t.slice(0, 4), m = +t.slice(5, 7), max = Math.max.apply(null, Object.keys(byD).map(function (k) { return k ? byD[k] : 0; }).concat(1));
      let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(function (d) { return '<span class="ctdow" aria-hidden="true">' + d + '</span>'; }).join('');
      for (let i = new Date(y, m - 1, 1).getDay(); i > 0; i--) cells += '<span></span>';
      for (let d = 1, last = new Date(y, m, 0).getDate(); d <= last; d++) { const dd = String(d + 100).slice(1); cells += ctTile(t + '-' + dd, d, byD[dd] || 0, max, null, ctWho(who[dd])); }
      return '<div class="ctgrid d">' + cells + '</div>' + extra(t + '-u', byD[''], 'Day not known');
    }
    list.sort(function (a, b) { return a[1][0].localeCompare(b[1][0]) || a[0].localeCompare(b[0]); });
    const fests = Array.from(new Set(list.map(function (x) { return festOf(x, x[1]); }).filter(Boolean)));
    return (fests.length ? '<div class="ctnav">' + fests.map(function (f) { return '<button type="button" data-fest="' + esc(f) + '">🎪 All of ' + esc(f) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="slist">' + list.slice(0, ctCap).map(function (x) { return showRow(showRec(x[0], x[1]), true); }).join('') + '</div>' +
      (list.length > ctCap ? '<div class="btnrow"><button type="button" data-co="more">Show more (' + (list.length - ctCap) + ' left)</button></div>' : '');
  }
  // the band checklist: ticked names first, then matches with the most shows
  function ctList() {
    const key = coKey(ctBand), picked = concerts.filter(function (b) { return ctPick.has(b[0]) && inG(b); });   // others keep their tile
    const rest = popular(concerts.filter(function (b) { return !ctPick.has(b[0]) && inG(b) && coKey(b[0]).indexOf(key) >= 0; }), 40);
    $('#ctList').innerHTML = (ctPick.size ? '<button type="button" data-co="bandclear">Clear ' + ctPick.size + ' picked</button>' : '') +
      picked.concat(rest).map(function (b) { return '<label><input type="checkbox" value="' + esc(b[0]) + '"' + (ctPick.has(b[0]) ? ' checked' : '') + '><span>' + esc(b[0]) + '</span><small>' + b[1].length + '</small></label>'; }).join('') ||
      '<p class="hint">Nothing by that name.</p>';
  }
  const ctOpen = function (on) { const l = $('#ctList'); if (!l) return; if (on) ctList(); l.hidden = !on; $('#ctBand').setAttribute('aria-expanded', on); };
  const ctPicked = function () { return ctPick.size ? 'Add another band' : 'Narrow to bands'; };
  // one tile per picked band; tap it to take it off
  const ctTags = function () { return Array.from(ctPick).map(function (b) { return '<button type="button" data-unpick="' + esc(b) + '" aria-label="Remove ' + esc(b) + '"><span>' + esc(b) + '</span><i aria-hidden="true">✕</i></button>'; }).join(''); };
  const ctPickChanged = function () { $('#ctTags').innerHTML = ctTags(); $('#ctBand').placeholder = ctPicked(); ctCap = 100; if (!$('#ctList').hidden) ctList(); ctDraw(); };
  // "phish, goose," or Enter: each name becomes a tile (exact name, else the match with the most shows)
  function ctAdd(names) {
    const missed = names.map(function (t) { return t.trim(); }).filter(function (t) {
      const key = coKey(t); if (!key) return false;
      const b = concerts.find(function (x) { return coKey(x[0]) === key; }) || popular(concerts.filter(function (x) { return coKey(x[0]).indexOf(key) >= 0; }), 1)[0];
      if (b) ctPick.add(b[0]); return !b;
    });
    if (missed.length) toast('No band called ' + missed.join(', ') + '.');
  }
  function ctDraw() {
    const all = ctShows(), body = $('#ctBody');
    body.innerHTML = ctView(all);
    const n = all.filter(function (x) { return SRTime.inTime(x[1][0], coTime); }).length;
    $('#ctCount').textContent = n.toLocaleString() + (n === 1 ? ' show' : ' shows');
    if (ctAnim) { body.className = ''; void body.offsetWidth; body.className = ctAnim; ctAnim = ''; }
  }
  function renderTimeline(chips) {
    const crumbs = [coTime];
    while (crumbs[0] !== 'all') crumbs.unshift(SRTime.upTime(crumbs[0]));
    $('#coBody').innerHTML = chips +
      '<div class="cofilter"><div class="ctpick"><input id="ctBand" type="text" placeholder="' + esc(ctPicked()) + '" aria-label="Narrow to bands" aria-controls="ctList" aria-expanded="false" autocomplete="off" value="' + esc(ctBand) + '"><div id="ctList" class="ctlist" role="group" aria-label="Bands" hidden></div></div><button type="button" data-co="fav" aria-pressed="' + ctFav + '"' + (ctFav ? ' class="on"' : '') + '>♥ My favorites</button></div>' +
      '<div id="ctTags" class="cttags">' + ctTags() + '</div>' +
      '<nav class="ctnav" aria-label="Timeline zoom">' + (coTime === 'all' ? [] : crumbs).map(function (c, i) { return '<button type="button" data-time="' + c + '"' + (i === crumbs.length - 1 ? ' class="on" aria-current="true"' : '') + '>' + esc(i && c.length > 4 && c.slice(-1) !== 'u' ? (c.length === 7 ? CT_MON[+c.slice(5) - 1] : String(+c.slice(8))) : ctTitle(c)) + '</button>'; }).join('<span aria-hidden="true">›</span>') + '</nav>' +
      '<div class="ctnav">' + (coTime === 'all' ? '' : '<button type="button" data-co="prev" aria-label="Earlier">‹</button><button type="button" data-co="next" aria-label="Later">›</button><button type="button" data-time="' + SRTime.upTime(coTime) + '" aria-label="Zoom out">− Zoom out</button>') + '<small id="ctCount"></small></div>' +
      '<div id="ctBody"></div>';
    ctDraw();
  }
  function ctGo(time) {
    if (!time || time === coTime) return;
    ctAnim = time.length > coTime.length || coTime === 'all' ? 'ctin' : 'ctout'; ctCap = 100;
    openConcerts('', { time: time, genre: coGenre }); $('.ctnav').scrollIntoView();
  }
  // earlier or later at the same zoom, skipping empty stretches. Back still zooms out, so this swaps the screen instead of adding one.
  function ctStep(dir) {
    if (coTime === 'all' || coTime === '0000' || coTime.slice(-1) === 'u') return;
    const len = coTime.length, keys = Array.from(new Set(ctShows().map(function (x) { return x[1][0].slice(0, len); }).filter(function (k) { return k.length === len && k !== '0000'; }))).sort();
    const next = dir > 0 ? keys.find(function (k) { return k > coTime; }) : keys.filter(function (k) { return k < coTime; }).pop();
    if (!next) { toast(dir > 0 ? 'Nothing later.' : 'Nothing earlier.'); return; }
    coTime = next; ctCap = 100; ctAnim = dir > 0 ? 'ctnext' : 'ctprev';
    const top = viewStack[viewStack.length - 1], g = coGenre;
    if (top && top.t === 'concerts') { top.k = 'c||' + g + '|false|' + next; top.fn = function () { coGenre = g; coAz = false; coTime = next; openConcerts(''); }; }
    renderConcerts();
  }
  $('#coBody').addEventListener('input', function (e) { if (e.target.id !== 'ctBand') return;
    const parts = e.target.value.split(',');
    ctBand = parts.pop().replace(/^\s+/, ''); ctCap = 100;
    if (parts.length) { ctAdd(parts); e.target.value = ctBand; }
    ctOpen(true); if (parts.length) ctPickChanged(); else ctDraw(); });
  $('#coBody').addEventListener('change', function (e) {
    if (!e.target.closest('#ctList')) return;
    if (e.target.checked) ctPick.add(e.target.value); else ctPick.delete(e.target.value);
    ctBand = ''; $('#ctBand').value = ''; ctPickChanged();   // the list stays open for the next tick
  });
  $('#coBody').addEventListener('focusin', function (e) { if (e.target.id === 'ctBand') ctOpen(true); });
  document.addEventListener('pointerdown', function (e) { if (!e.target.closest('.ctpick')) ctOpen(false); });
  $('#coBody').addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.id === 'ctBand') { e.preventDefault(); ctAdd([ctBand]); ctBand = ''; e.target.value = ''; ctPickChanged(); return; }
    if (e.key === 'Escape' && e.target.closest('.ctpick')) { ctOpen(false); e.target.blur(); } });
  // a venue line cut to the place itself: "DJ Set at Ivy (Defected NYE), Sydney" -> "Ivy". Song titles are not places.
  const ctPlace = function (v) {
    const p = String(v || '').replace(/^.*?\b(?:set|session|performance|concert|show)\b[^,]*?\b(?:at|@|in)\s+/i, '').replace(/^(?:live\s+)?(?:at|@)\s+/i, '').split(/,|\s[-–|]\s|\(/)[0].trim();
    return /^["“]/.test(p) ? '' : p.length > 30 ? p.slice(0, 28).trim() + '…' : p;
  };
  // hovering (or tabbing to) a calendar day lists everyone who played; touch screens just tap into the day
  const ctPop = document.body.appendChild(document.createElement('div')); ctPop.className = 'ctpop'; ctPop.hidden = true;
  const ctPeek = function (tile) {
    if (!tile || tile.disabled) { ctPop.hidden = true; return; }
    const who = new Map();   // band (or festival) -> where
    ctShows().forEach(function (x) {
      if (x[1][0] !== tile.dataset.time) return;
      const f = festOf(x, x[1]), name = f ? '🎪 ' + f : x[0];
      if (!who.get(name)) who.set(name, f ? '' : ctPlace(x[1][1]));
    });
    ctPop.innerHTML = '<b>' + esc(ctTitle(tile.dataset.time)) + '</b><div' + (who.size > 9 ? ' class="two"' : '') + '>' +
      Array.from(who).sort(function (a, b) { return a[0].localeCompare(b[0]); }).map(function (p) { return '<i>' + esc(p[0]) + (p[1] ? ' <small>' + esc(p[1]) + '</small>' : '') + '</i>'; }).join('') + '</div>';
    ctPop.hidden = false;
    const r = tile.getBoundingClientRect(), w = ctPop.offsetWidth, h = ctPop.offsetHeight;
    ctPop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    ctPop.style.top = (r.bottom + h + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + 'px';
  };
  $('#coBody').addEventListener('pointerover', function (e) { if (e.pointerType === 'mouse') ctPeek(e.target.closest('.ctgrid.d .cttile')); });
  $('#coBody').addEventListener('pointerleave', function () { ctPeek(null); });
  $('#coBody').addEventListener('focusin', function (e) { if (e.target.matches('.ctgrid.d .cttile:focus-visible')) ctPeek(e.target); });
  $('#coBody').addEventListener('click', function () { ctPeek(null); });
  window.addEventListener('scroll', function () { ctPeek(null); }, { passive: true });
  window.addEventListener('popstate', function () { ctPeek(null); });
  // pinch (or trackpad pinch) zooms, a sideways swipe moves earlier or later
  const ctPts = new Map();
  const ctZoom = function (into, x, y) {
    if (!into) { if (coTime !== 'all') ctGo(SRTime.upTime(coTime)); return; }
    const at = document.elementFromPoint(x, y), tile = at && at.closest('.cttile:not(:disabled)');
    if (tile) ctGo(tile.dataset.time);
  };
  const ctSpread = function () { const p = Array.from(ctPts.values()); return { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; };
  $('#coBody').addEventListener('pointerdown', function (e) {
    if (!coTime || !e.target.closest('#ctBody')) return;
    if (e.isPrimary) { ctPts.clear(); ctSwiped = false; }
    ctPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    ctAt = ctPts.size === 2 ? ctSpread() : { x: e.clientX, y: e.clientY };
  });
  $('#coBody').addEventListener('pointermove', function (e) {
    if (!ctAt || !ctPts.has(e.pointerId)) return;
    ctPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ctPts.size === 2 && ctAt.d) {
      const now = ctSpread(), r = now.d / ctAt.d;
      if (r > 1.35 || r < 0.72) { ctSwiped = true; ctAt = null; ctZoom(r > 1, now.x, now.y); }
    }
  });
  const ctUp = function (e) {
    const p = ctPts.get(e.pointerId);
    if (p && ctAt && !ctAt.d && ctPts.size === 1 && e.type === 'pointerup') {
      const dx = e.clientX - ctAt.x, dy = e.clientY - ctAt.y;
      if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) { ctSwiped = true; ctStep(dx < 0 ? 1 : -1); }
    }
    ctPts.delete(e.pointerId); ctAt = null;
  };
  $('#coBody').addEventListener('pointerup', ctUp);
  $('#coBody').addEventListener('pointercancel', ctUp);
  $('#coBody').addEventListener('click', function (e) { if (ctSwiped && e.target.closest('#ctBody')) { ctSwiped = false; e.stopPropagation(); e.preventDefault(); } }, true);
  let ctWheel = 0;
  $('#coBody').addEventListener('wheel', function (e) {
    if (!coTime || !e.ctrlKey) return;
    e.preventDefault();
    if (Date.now() - ctWheel < 450) return;
    ctWheel = Date.now(); ctZoom(e.deltaY < 0, e.clientX, e.clientY);
  }, { passive: false });
  // the artist page's Play button: pick up an unfinished show of theirs, else the newest one
  function playBand(name) {
    const b = findBand(name); if (!b) return;
    const half = continuing().find(function (x) { return x.b === b[0]; });
    if (half) { playShow(half.id); return; }
    const r = showRec(b[0], b[1][b[1].length - 1]); coReg[r.id] = r; playShow(r.id);
  }
  // venue, tour and setlist from setlist.fm, asked when you open a show. Their terms forbid keeping copies, so this is memory only.
  const slSeen = new Map();
  function setlistFor(r) {
    const base = window.SR_SYNC && window.SR_SYNC.url, day = r.d.length === 10, venue = String(r.v || '').split(',')[0].trim();
    if (!base || !(day || (r.d.length === 4 && r.d !== '0000' && venue))) return Promise.resolve(null);
    if (!slSeen.has(r.id)) {
      const q = 'artistName=' + enc(r.b) + (day ? '&date=' + r.d.slice(8) + '-' + r.d.slice(5, 7) + '-' + r.d.slice(0, 4) : '&year=' + r.d + '&venueName=' + enc(venue));
      slSeen.set(r.id, fetchJson(base + '/functions/v1/music?u=' + enc('https://api.setlist.fm/rest/1.0/search/setlists?' + q), { timeout: 12000 }).then(function (j) {
        const hit = (j.setlist || []).filter(function (x) { return coName(x.artist.name) === coName(r.b); });
        return hit.length && (day || hit.length === 1) ? hit[0] : null;   // without a day, only a sure match
      }).catch(function (e) { if (e.status !== 404) slSeen.delete(r.id); return null; }));
    }
    return slSeen.get(r.id);
  }
  function setlistHtml(x) {
    const v = x.venue || {}, c = v.city || {}, d = x.eventDate.split('-');
    const sets = ((x.sets && x.sets.set) || []).map(function (s) {
      return '<b>' + esc(s.encore ? 'Encore' : s.name || 'Set') + '</b><ol>' + (s.song || []).map(function (g) { return '<li>' + esc(g.name || '?') + '</li>'; }).join('') + '</ol>';
    }).join('');
    return '<details class="infosec" open><summary>Setlist <span class="abmeta">' + esc(coDate(d[2] + '-' + d[1] + '-' + d[0])) + '</span></summary>' +
      '<p class="abdesc open">' + esc([v.name, c.name, c.stateCode || (c.country && c.country.name)].filter(Boolean).join(', ') + (x.tour ? '\nTour: ' + x.tour.name : '')) + '</p>' +
      (sets || '<p class="hint">No songs listed yet.</p>') + '<p class="hint">Source: <a href="' + esc(x.url) + '" target="_blank" rel="noopener">this setlist on setlist.fm</a></p></details>';
  }
  // Now Playing for a concert: what this show is, its parts, other recordings of that night and nearby shows
  function concertAbout(t) {
    const box = $('#podAbout');
    if (!t || !concertNow()) return;
    loadConcerts().catch(function () {}).then(function () {
      if (current !== t) return;
      const r = nowShow(); if (!r) { box.hidden = true; box.innerHTML = ''; return; }
      const b = concerts && findBand(r.b), all = b ? b[1] : [];
      const at = all.findIndex(function (s) { return s[3][0] === r.ids[0]; });
      const same = all.filter(function (s) { return s[0] === r.d && r.d.length === 10 && s[3][0] !== r.ids[0]; }).map(function (s) { return showRec(b[0], s); });
      const near = at < 0 ? [] : all.slice(Math.max(0, at - 6), at + 7).filter(function (s) { return s[3][0] !== r.ids[0]; }).map(function (s) { return showRec(b[0], s); });
      const len = at >= 0 && all[at][4] ? fmtLen(all[at][4]) : '';
      box.hidden = false;
      box.innerHTML = '<details class="infosec" data-k="about"' + (npOpen('about', true) ? ' open' : '') + '><summary>About this show <span class="abmeta">' + esc([isPro(r) ? '★ Pro shot' : '', coDate(r.d), len].filter(Boolean).join(' · ')) + '</span></summary>' +
        '<p class="abdesc open">' + esc([r.v, r.s ? 'Recording from ' + r.s : ''].filter(Boolean).join('\n')) + '</p>' +
        (r.ids.length > 1 ? '<div class="coparts">' + r.ids.map(function (vid, i) { return '<button type="button" data-part="' + esc(vid) + '"' + (vid === t.videoId ? ' class="on"' : '') + '>Part ' + (i + 1) + '</button>'; }).join('') + '</div>' : '') +
        (coSl[r.ids[0]] ? '<p class="hint">' + (coSl[r.ids[0]][1] ? esc('Tour: ' + coSl[r.ids[0]][1]) + ' · ' : '') + 'Date from <a href="' + esc(coSl[r.ids[0]][0]) + '" target="_blank" rel="noopener">setlist.fm</a></p>' : '') +
        '<p><a class="plain" target="_blank" rel="noopener" href="' + esc(coSl[r.ids[0]] ? coSl[r.ids[0]][0] : 'https://www.setlist.fm/search?query=' + enc(r.b + ' ' + (r.d.length === 10 ? coDate(r.d) : r.v))) + '">Setlist on setlist.fm ↗</a></p>' +
        '</details><div id="slBox"></div>' + (same.length ? '<h3 class="sglabel">Other recordings of this night</h3><div class="slist">' + same.map(function (x) { return showRow(x, false); }).join('') + '</div>' : '') +
        showTiles('More from ' + r.b, near);
      setlistFor(r).then(function (x) { const s = $('#slBox'); if (x && s && current === t) s.innerHTML = setlistHtml(x); });
    });
  }
  $('#podAbout').addEventListener('click', function (e) {
    const p = e.target.closest('[data-part]'); if (!p || !mode || mode.kind !== 'list') return;
    const i = mode.order.findIndex(function (n) { return mode.list.tracks[n].vid === p.dataset.part; });
    if (i < 0) return;
    epoch++; filling = null; queue = []; mode.pos = i; advancing = false; advance();
  });
  $('#coBody').addEventListener('input', function (e) {
    if (e.target.id !== 'coFind') return; coFind = e.target.value;
    const b = concerts.find(function (x) { return x[0] === coBand; }); if (b) renderCoShows(b);
  });

  // ---- shows: saved ones and your spot in each, kept per account. {id, b: band, d: date, v: venue, s: source, ids, saved, pos: [part, seconds], done, l: last played}
  const coReg = {};   // shows currently drawn on screen or queued, by id
  const showRec = function (band, s) { return { id: 'sh_' + s[3][0], b: band, d: s[0], v: s[1], s: s[2], ids: s[3] }; };
  const myShow = function (id) { return shows.find(function (x) { return x.id === id; }); };
  function keepShow(rec) {
    let it = myShow(rec.id);
    if (!it) { it = { id: rec.id, b: rec.b, d: rec.d, v: rec.v, s: rec.s, ids: rec.ids, saved: 0, pos: [0, 0], done: 0, l: 0 }; shows.unshift(it); }
    return it;
  }
  function storeShows(sync) {
    // shortcut: keeps the 200 most recent unsaved spots, raise if old spots are missed
    const loose = shows.filter(function (x) { return !x.saved; }).sort(function (a, b) { return b.l - a.l; }).slice(200);
    if (loose.length) shows = shows.filter(function (x) { return loose.indexOf(x) < 0; });
    LS.quiet = !sync; LS.set('shows', shows); LS.quiet = false;
  }
  // called every few seconds while a concert plays, and when a part ends
  function trackShow(ended) {
    const t = current; if (!t || !concertNow()) return;
    const rec = Object.keys(coReg).map(function (k) { return coReg[k]; }).find(function (r) { return r.ids.indexOf(t.videoId) >= 0; }) || shows.find(function (x) { return x.ids.indexOf(t.videoId) >= 0; });
    if (!rec) return;
    let p = 0, d = 0; try { p = player.getCurrentTime() || 0; d = player.getDuration() || 0; } catch (e) { return; }
    const part = rec.ids.indexOf(t.videoId), last = part === rec.ids.length - 1;
    if (!ended && p < 20) return;   // just opened: don't wipe the spot you are about to jump to
    const it = keepShow(rec), fin = ended || (d > 0 && p / d >= 0.95);
    if (fin && last) { it.done = 1; it.pos = [0, 0]; }
    else if (fin) it.pos = [part + 1, 0];
    else it.pos = [part, Math.floor(p)];
    it.l = Date.now(); storeShows(!!ended);
  }
  function toggleSaveShow(rec) {
    const it = keepShow(rec); it.saved = it.saved ? 0 : Date.now(); storeShows(true);
    toast(it.saved ? 'Saved. Find it under Concerts and in your Collection.' : 'Removed from saved shows.');
    renderShowsEverywhere(); if (current) paintSaveShow(current);
  }
  function nowShow() {
    if (!current || !concertNow()) return null;
    return Object.keys(coReg).map(function (k) { return coReg[k]; }).find(function (r) { return r.ids.indexOf(current.videoId) >= 0; }) || shows.find(function (x) { return x.ids.indexOf(current.videoId) >= 0; }) || null;
  }
  function paintSaveShow() {
    const b = $('#btnSaveShow'), r = nowShow(); b.hidden = !r; if (!r) return;
    const on = !!(myShow(r.id) || {}).saved; b.textContent = on ? '♥ Saved' : '♡ Save show'; b.setAttribute('aria-pressed', on);
  }
  $('#btnSaveShow').addEventListener('click', function () { const r = nowShow(); if (r) toggleSaveShow(r); });

  const fmtLen = function (sec) { return sec ? Math.floor(sec / 3600) + ':' + String(Math.floor(sec / 60) % 60).padStart(2, '0') : ''; };
  const showSec = function (rec) { const b = concerts && findBand(rec.b), s = b && b[1].find(function (x) { return x[3][0] === rec.ids[0]; }); return (s && s[4]) || 0; };
  // 0 to 100: how much of a show you have heard
  const showPct = function (rec, sec) {
    const it = myShow(rec.id); if (!it) return 0; if (it.done) return 100;
    const inPart = sec && rec.ids.length === 1 ? it.pos[1] / sec : it.pos[1] ? 0.3 : 0;
    return Math.min(97, Math.round((it.pos[0] + inPart) / rec.ids.length * 100));
  };
  const coPic = function (rec, sec) {
    const img = ytThumb(rec.ids[0]), pct = showPct(rec, sec), len = fmtLen(sec);
    return '<span class="copic">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : dface(rec.b)) + (len ? '<i>' + len + '</i>' : '') + (isAud(rec) ? '<em class="aud">AUD</em>' : isPro(rec) ? '<em>PRO</em>' : '') + (pct ? '<u style="width:' + pct + '%"></u>' : '') + '</span>';
  };
  // one show as a row: tap to play (from where you left off), heart to save
  function showRow(rec, withBand) {
    coReg[rec.id] = rec; const it = myShow(rec.id), sec = showSec(rec);
    const when = coDate(rec.d) === '0000' ? '' : coDate(rec.d);
    const bits = [rec.v ? when : '', rec.ids.length > 1 ? rec.ids.length + ' parts' : '', it && it.done ? '✓ Played' : it && (it.pos[0] || it.pos[1]) ? 'Resume ' + (rec.ids.length > 1 ? 'part ' + (it.pos[0] + 1) + ' at ' : 'at ') + fmtDur(it.pos[1] * 1000) : '', rec.s === 'nugs.net' ? rec.b : rec.s];   // say who played, not which site had it
    const title = (withBand ? rec.b + ' · ' : '') + (rec.v || when || 'Concert');
    const now = current && concertNow() && rec.ids.indexOf(current.videoId) >= 0;
    return '<div class="arow' + (now ? ' conow' : '') + '"><button type="button" class="srow corow" data-play="' + esc(rec.id) + '">' + coPic(rec, sec) + '<span><b>' + esc(title) + '</b><small>' + esc(bits.filter(Boolean).join(' · ')) + '</small></span></button>' +
      '<button type="button" class="hrt2' + (it && it.saved ? ' on' : '') + '" data-heart="' + esc(rec.id) + '" aria-label="Save show" aria-pressed="' + !!(it && it.saved) + '">' + (it && it.saved ? '♥' : '♡') + '</button></div>';
  }
  const showList = function (title, recs) { return recs.length ? '<h2>' + esc(title) + '</h2><div class="slist">' + recs.map(function (r) { return showRow(r, true); }).join('') + '</div>' : ''; };
  const showTiles = function (title, recs) {
    return rowHtml(title, recs.map(function (r) { coReg[r.id] = r; return '<button type="button" class="tb cocard" data-play="' + esc(r.id) + '">' + coPic(r, showSec(r)) + '<b>' + esc(r.b) + '</b><small>' + esc([coDate(r.d) === '0000' ? '' : coDate(r.d), r.v].filter(Boolean).join(' · ')) + '</small></button>'; }).join(''));
  };
  const continuing = function () { return shows.filter(function (x) { return !x.done && x.l && (x.pos[0] || x.pos[1]); }).sort(function (a, b) { return b.l - a.l; }).slice(0, 12); };
  const savedShows = function () { return shows.filter(function (x) { return x.saved; }).sort(function (a, b) { return b.saved - a.saved; }); };
  let bandIdx = null;
  const findBand = function (name) { const k = coName(name); if (!k) return null; if (!bandIdx) { bandIdx = new Map(); concerts.forEach(function (b) { if (!bandIdx.has(coName(b[0]))) bandIdx.set(coName(b[0]), b); }); } return bandIdx.get(k) || null; };
  // what you are playing lately and the artists you follow, taking turns. Plays older than 30 days count a tenth.
  function myArtists() {
    const n = {}, since = Date.now() - 30 * 864e5;
    Object.keys(hist).forEach(function (k) { const h = hist[k]; if (h.a) n[h.a] = (n[h.a] || 0) + (h.n || 1) * (h.l > since ? 1 : 0.1); });
    const top = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).slice(0, 20), fav = favs.map(function (f) { return f.name; }), out = [];
    for (let i = 0; i < Math.max(top.length, fav.length); i++) [top[i], fav[i]].forEach(function (a) { if (a && out.indexOf(a) < 0) out.push(a); });
    return out;
  }
  function onThisDay() {
    const md = new Date().toLocaleDateString('en-CA').slice(4), mine = {}, out = [];
    myArtists().forEach(function (a) { mine[coName(a)] = 1; });
    concerts.slice().sort(function (a, b) { return (mine[coName(b[0])] ? 1 : 0) - (mine[coName(a[0])] ? 1 : 0) || b[1].length - a[1].length; }).forEach(function (b) {
      let n = 0; b[1].forEach(function (s) { if (out.length < 30 && n < 4 && s[0].length === 10 && s[0].slice(4) === md) { out.push(showRec(b[0], s)); n++; } });
    });
    return out;
  }
  // a few full concerts from the artists you follow and play most, a different pick each day
  function forYou() {
    const day = Math.floor(Date.now() / 864e5), seen = {}, bands = [], out = [];
    myArtists().forEach(function (name) { const b = findBand(name); if (b && !seen[b[0]] && bands.length < 12) { seen[b[0]] = 1; bands.push(b); } });
    const pick = function (b, round) { if (out.length < 12 && round < b[1].length) out.push(showRec(b[0], b[1][(day * 7 + hue(b[0]) + round * 13) % b[1].length])); };
    bands.forEach(function (b, i) { pick(b, 0); if (i < 3) pick(b, 1); });
    for (let round = 1; round < 3; round++) bands.forEach(function (b, i) { if (round > 1 || i >= 3) pick(b, round); });
    return out.filter(function (r, i) { return out.findIndex(function (x) { return x.id === r.id; }) === i; });
  }
  // ---- the app finds concerts for your artists by itself (YouTube key). Each artist is searched once a week, one look-up each, at most 3 artists a day.
  const coFound = function () { return LS.get('coFound', {}); };
  function mergeFound() {
    const found = coFound();
    Object.keys(found).forEach(function (k) {
      const f = found[k], own = f.s.filter(ofKind); if (!own.length) return;
      let b = findBand(f.n);
      if (!b) { b = [f.n, [], '']; concerts.push(b); bandIdx = null; }
      const have = {}; b[1].forEach(function (s) { s[3].forEach(function (id) { have[id] = 1; }); });
      const add = own.filter(function (s) { return !have[s[3][0]]; });
      if (add.length) b[1] = b[1].concat(add).sort(function (x, y) { return x[0].localeCompare(y[0]); });
    });
  }
  // finds are shared through the song memory (rows keyed "co|artist"), so everyone's list grows. Returns true if something was new.
  function addFound(name, list) {
    const k = coName(name), found = coFound(), f = found[k] || { n: name, t: 0, s: [] }, have = {};
    f.s.forEach(function (s) { have[s[3][0]] = 1; });
    const add = (list || []).filter(function (s) {   // rows written by someone else: take only well-formed ones
      return Array.isArray(s) && typeof s[0] === 'string' && typeof s[1] === 'string' && Array.isArray(s[3]) && /^[\w-]{11}$/.test(s[3][0]) && !have[s[3][0]];
    }).map(function (s) { return [s[0].slice(0, 10), s[1].slice(0, 90), 'YouTube', [s[3][0]], Number(s[4]) || 0, s[5] ? 1 : 0].concat(s[6] ? [1] : []); });
    f.s = f.s.concat(add).slice(-200); found[k] = f; LS.set('coFound', found);
    return add.length > 0;
  }
  function addShared(row) {
    const a = row.alts && row.alts[0];
    if (!a || typeof a.n !== 'string' || !coName(a.n)) return;
    const fresh = addFound(a.n.slice(0, 80), a.s), all = coFound(), f = all[coName(a.n.slice(0, 80))];
    if (f && a.t > f.t && a.t <= Date.now()) { f.t = a.t; LS.set('coFound', all); }
    if (fresh && concerts) { mergeFound(); renderShowsEverywhere(); }
  }
  const isoSec = function (d) { const m = String(d).match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
  async function searchConcerts(name) {
    bumpUsage('pick');
    const j = await getJson(YT_SEARCH + '?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&videoDuration=long&maxResults=25&q=' + enc('"' + name + '" live full concert') + '&key=' + enc(settings.ytKey), { timeout: 12000 });
    const want = coName(name), rows = (j.items || []).map(function (i) { return { id: i.id && i.id.videoId, title: decodeEntities((i.snippet && i.snippet.title) || '') }; }).filter(function (r) {
      return r.id && coKey(r.title.replace(/&/g, 'and')).indexOf(want) >= 0 && /live|concert|full (show|set)|festival|tour/i.test(r.title) && !/vinyl|cover|tribute|karaoke|reaction|lesson|tutorial|full album|playlist|greatest hits|compilation|interview|documentary|mix\b/i.test(r.title);
    });
    if (!rows.length) return [];
    bumpUsage('pod');   // the lengths: 1 quota unit, not a look-up
    const v = await getJson(YT_API + 'videos?part=contentDetails&id=' + enc(rows.map(function (r) { return r.id; }).join(',')) + '&key=' + enc(settings.ytKey), { timeout: 12000 });
    const len = {}; (v.items || []).forEach(function (x) { len[x.id] = isoSec(x.contentDetails.duration); });
    return rows.filter(function (r) { return len[r.id] >= 1800; }).map(function (r) {
      const d = r.title.match(/\b((?:19|20)\d\d)[-./](\d\d)[-./](\d\d)\b/), y = r.title.match(/\b(19[6-9]\d|20[0-3]\d)\b/);
      return [d ? d[1] + '-' + d[2] + '-' + d[3] : y ? y[1] : '0000', r.title.slice(0, 90), 'YouTube', [r.id], len[r.id], /pro[\s-]?shot/i.test(r.title) ? 1 : 0].concat(SRTime.isAudio(r.title) ? [1] : []);
    });
  }
  let finding = false;
  async function findMyConcerts() {
    if (finding || !settings.ytKey || usage().out) return;
    finding = true;
    try {
      await loadConcerts();
      const day = LS.get('coFoundDay', {}), today = ptDate(); let n = day.d === today ? day.n : 0, added = false;
      const plays = {}; Object.keys(hist).forEach(function (k) { const a = hist[k].a; if (a) plays[coName(a)] = (plays[coName(a)] || 0) + (hist[k].n || 1); });
      const count = function (a) { const b = findBand(a); return b ? b[1].length : 0; };
      const names = myArtists().filter(function (a) { return isFav(a) || plays[coName(a)] >= 5; }).sort(function (a, b) { return (count(a) < 5 ? 0 : 1) - (count(b) < 5 ? 0 : 1); });
      for (let i = 0; i < names.length && n < 3 && usage().n < 70; i++) {   // leave the day's look-ups for music
        const k = coName(names[i]), found = coFound(), b = findBand(names[i]);
        if (!k || (found[k] && Date.now() - found[k].t < 7 * 864e5)) continue;
        const shows_ = await searchConcerts(names[i]); n++; LS.set('coFoundDay', { d: today, n: n });
        const name = b ? b[0] : names[i], fresh = addFound(name, shows_), all = coFound(); all[k].t = Date.now(); LS.set('coFound', all); added = added || fresh;
        if (fresh && window.SRSync && SRSync.cachePut) SRSync.cachePut('co|' + k, all[k].s[0][3][0], [{ n: name, s: all[k].s, t: Date.now() }]);
      }
      if (added) { mergeFound(); renderShowsEverywhere(); }
    } catch (e) { if (/quota/i.test(String(e && (e.message || e)))) setQuotaOut(); /* otherwise try again another time */ } finally { finding = false; }
  }
  setTimeout(findMyConcerts, 30000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') findMyConcerts(); });   // an app left open for days still looks

  // nugs.net posts full streams often: every 6 hours the new ones are filed under their artist (2 quota units, not look-ups)
  const NUGS = 'UU6HZBZbYlmUqTKFaXp6dRxP';   // the upload list of youtube.com/@nugsnet
  let nugsBusy = false;
  async function loadNugs() {
    const c = LS.get('nugs', null);
    if (nugsBusy || !settings.ytKey || usage().out || (c && Date.now() - c.t < 6 * 36e5)) return;
    nugsBusy = true;
    try {
      await loadConcerts();
      bumpUsage('pod');
      const j = await getJson(YT_API + 'playlistItems?part=contentDetails&maxResults=50&playlistId=' + NUGS + '&key=' + enc(settings.ytKey), { timeout: 12000 });
      const ids = (j.items || []).map(function (i) { return i.contentDetails.videoId; });
      bumpUsage('pod');
      const v = await getJson(YT_API + 'videos?part=snippet,contentDetails&id=' + enc(ids.join(',')) + '&key=' + enc(settings.ytKey), { timeout: 12000 });
      let added = false;
      (v.items || []).forEach(function (x) {
        const title = x.snippet.title, sec = isoSec(x.contentDetails.duration), show = SRTime.nugsShow(title);
        const band = show && coAll.find(function (b) { return coName(b[0]) === coName(show.band); });
        if (sec >= 1800 && band) added = addFound(band[0], [[show.date, title, 'YouTube', [x.id], sec, 1]]) || added;
      });
      LS.set('nugs', { t: Date.now() });
      if (added) { mergeFound(); renderShowsEverywhere(); }
    } catch (e) { if (/quota/i.test(String(e && (e.message || e)))) setQuotaOut(); /* otherwise next time */ } finally { nugsBusy = false; }
  }

  // play a show from your spot, then carry on through the rest of that year in date order
  function playShow(id) {
    const rec = coReg[id] || myShow(id); if (!rec) return;
    const queueUp = [rec], band = concerts && findBand(rec.b);
    if (band) {
      let at = band[1].findIndex(function (s) { return s[3][0] === rec.ids[0]; });
      for (let i = at + 1; at >= 0 && i < band[1].length && queueUp.length < 60 && band[1][i][0].slice(0, 4) === rec.d.slice(0, 4); i++) queueUp.push(showRec(band[0], band[1][i]));
    }
    const tracks = [];
    queueUp.forEach(function (r) {
      coReg[r.id] = r;
      r.ids.forEach(function (vid, n) { tracks.push({ artist: r.b, title: coDate(r.d) + (r.v ? ' · ' + r.v : '') + (r.ids.length > 1 ? ' (part ' + (n + 1) + ' of ' + r.ids.length + ')' : ''), art: ytThumb(vid), vid: vid }); });
    });
    const it = myShow(rec.id), pos = it && !it.done ? it.pos : [0, 0], start = Math.min(pos[0], rec.ids.length - 1);
    if (it && it.done) { it.done = 0; it.l = Date.now(); storeShows(true); }
    if (pos[1] > 5) pendingResume = { key: C.trackKey(tracks[start].artist, tracks[start].title), t: pos[1] - 3 };
    openList({ id: 'tmp_pod_c_' + tracks[0].vid, name: rec.b + ' · ' + rec.d.slice(0, 4), source: 'Full Concerts', tracks: tracks }, false, start);
  }
  // redraw whatever on screen lists shows
  function renderShowsEverywhere() {
    if (document.body.dataset.ht === 'concerts' && concerts && !$('#viewHome').hidden) renderConcerts();
    if (current && !$('#viewPlayer').hidden) concertAbout(current);
    if (!$('#viewArtist').hidden) artistShows($('#arName').textContent);
    const box = $('#myShows');
    if (box) box.innerHTML = showList('Continue listening', continuing()) + showList('Saved shows', savedShows());
  }
  function artistShows(name) {
    const box = $('#arShowsBox'); box.hidden = true;
    loadConcerts().then(function () {
      if ($('#arName').textContent !== name) return;
      const b = findBand(name); if (!b) return;
      $('#arShows').innerHTML = b[1].slice(-6).reverse().map(function (s) { return showRow(showRec(b[0], s), false); }).join('');
      $('#arAllShows').textContent = 'See all ' + b[1].length + ' shows'; $('#arAllShows').dataset.band = b[0]; box.hidden = false;
    }).catch(function () { /* no list, no section */ });
  }
  $('#arAllShows').addEventListener('click', function () { coYear = ''; openConcerts(this.dataset.band); window.scrollTo(0, 0); });
  // search: every word must appear in the band, date, year or venue
  function searchShows(q) {
    const words = String(q).toLowerCase().split(/\s+/).map(coKey).filter(Boolean); if (!words.length || words.join('').length < 3) return [];
    const out = [];
    for (let i = 0; i < concerts.length && out.length < 300; i++) {
      const b = concerts[i], bk = coKey(b[0]);
      for (let j = 0; j < b[1].length && out.length < 300; j++) {
        const s = b[1][j], text = bk + (s[6] || (s[6] = ' ' + coKey(s[0]) + ' ' + coKey(coDate(s[0])) + ' ' + coKey(s[1])));
        if (words.every(function (w) { return text.indexOf(w) >= 0; })) out.push(showRec(b[0], s));
      }
    }
    return out.sort(function (a, b) { return (coKey(b.b) === words[0] ? 1 : 0) - (coKey(a.b) === words[0] ? 1 : 0) || a.d.localeCompare(b.d); }).slice(0, 25);
  }
  function searchShowsInto(q) {
    loadConcerts().then(function () {
      const box = $('#searchShows'); if (!box || box.dataset.q !== q) return;
      box.innerHTML = showList('Live concerts', searchShows(q));
    }).catch(function () { /* search still works without them */ });
  }
  // hearts and rows work wherever a show is drawn
  document.addEventListener('click', function (e) {
    const h = e.target.closest('[data-heart]'); if (h) { const r = coReg[h.dataset.heart] || myShow(h.dataset.heart); if (r) toggleSaveShow(r); return; }
    const p = e.target.closest('[data-play]'); if (p) { playShow(p.dataset.play); return; }
    const l = e.target.closest('[data-showpl]'); if (l) { const pl = lists.find(function (x) { return x.id === l.dataset.showpl; }); if (pl) openPlaylistPage(pl); }
  });
  $('#coBack').addEventListener('click', appBack);
  $('#btnLive').addEventListener('click', function () { const n = this.dataset.band; if (!n) return; coYear = ''; coAz = false; coTime = ''; openConcerts(n); window.scrollTo(0, 0); });
  $('#coBody').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.band !== undefined) { openConcerts(d.band); window.scrollTo(0, 0); }
    else if (d.genre !== undefined) { if (d.genre === coGenre) return; openConcerts('', { genre: d.genre, az: coAz, time: coTime }); window.scrollTo(0, 0); }
    else if (d.co === 'az') { openConcerts('', { az: true }); window.scrollTo(0, 0); }
    else if (d.co === 'play') playBand(coBand);
    else if (d.kind) {
      coKind[d.kind] = !coKind[d.kind];
      // never leave nothing to look at: not every switch off, and not an empty artist page
      const band = coBand && coAll.find(function (x) { return x[0] === coBand; });
      if (!KINDS.some(function (k) { return coKind[k[0]]; }) || (band && !band[1].some(ofKind))) { coKind[d.kind] = true; toast('Keep at least one type on.'); return; }
      pickKind(); coYear = ''; ctCap = 100; renderConcerts();
    }
    else if (d.co === 'follow') { toggleFav(coBand); renderConcerts(); }
    else if (d.co === 'sort') { coSort = coSort === 'new' ? 'old' : 'new'; renderConcerts(); }
    else if (d.year) { coYear = d.year; coFind = ''; renderConcerts(); }
    else if (d.jump) coJump(d.jump);
    else if (d.fest !== undefined) { openConcerts('', { genre: 'Festivals', fest: d.fest }); window.scrollTo(0, 0); }
    else if (d.time) ctGo(d.time);
    else if (d.co === 'time') { ctBand = ''; ctPick = new Set(coBand ? [coBand] : []); ctFav = false; ctCap = 100; ctAnim = 'ctin'; openConcerts('', { time: 'all' }); window.scrollTo(0, 0); }
    else if (d.co === 'bandclear') { ctPick.clear(); ctPickChanged(); }
    else if (d.unpick !== undefined) { ctPick.delete(d.unpick); ctPickChanged(); }
    else if (d.co === 'fav') { ctFav = !ctFav; ctCap = 100; renderConcerts(); }
    else if (d.co === 'prev') ctStep(-1);
    else if (d.co === 'next') ctStep(1);
    else if (d.co === 'more') { ctCap += 100; ctDraw(); }
  });

  // ------------------------------------------------------------------ views
  function showHome() {
    viewStack = []; if (!inPop) goHomeClean();
    document.body.dataset.tab = lastTab;
    $('#viewArtist').hidden = true; $('#viewBrowse').hidden = true; $('#viewPlayer').hidden = true; $('#viewHome').hidden = false;
    if (player && playerReady && playerState === YT_STATE.PLAYING) { /* keep playing in background */ }
    renderStations();
    if (lastTab === 'home' && homeTab() === 'concerts') { coBand = ''; coGenre = ''; coAz = false; coTime = ''; coFest = ''; renderConcerts(); }
  }
  function showPlayer() { pushView('player', 'p', function () { showPlayer(); }); document.body.dataset.tab = 'now'; $('#viewHome').hidden = true; $('#viewBrowse').hidden = true; $('#viewArtist').hidden = true; $('#viewPlayer').hidden = false; }
  function setTab(t) {
    if (t === 'now') { if (!mode && getResume()) { doResume(); return; } if (!mode) { toast('Start a station or playlist first.'); return; } showPlayer(); return; }
    lastTab = t; showHome(); if (t === 'collection') renderShowsEverywhere();
    if (t === 'search') setTimeout(function () { const i = $('#seedInput'); if (i) { if (!i.value) showRecent(); i.focus(); } }, 50);
  }

  function renderStations() {
    const ul = $('#stationList');
    $('#stationsHeading').hidden = stations.length === 0;
    $('#setupNudge').hidden = !!settings.ytKey;
    const sorted = stations.slice().sort(colSort === 'az' ? function (a, b) { return a.name.localeCompare(b.name); } : function (a, b) { return (b.lastPlayed || b.created || 0) - (a.lastPlayed || a.created || 0); });
    const seenS = {};   // same name twice = show it once (the most recently played one)
    ul.innerHTML = sorted.filter(function (s) { const k = s.name.trim().toLowerCase(); return seenS[k] ? false : (seenS[k] = 1); }).map(function (s) {
      const names = Object.values(s.artists).filter(function (a) { return a.seed; }).map(function (a) { return a.name; }), seed = names[0] || s.name;
      return '<li><button class="go" data-id="' + esc(s.id) + '" data-art-for="' + esc(seed) + '">' + tile(s.name, artHooks.thumb && artHooks.thumb(seed)) + '<b>' + esc(s.name) + '</b><small>Station · ' + esc(names.join(', ')) + '</small></button>' +
        '<button class="mini" data-edit="' + esc(s.id) + '" aria-label="Edit ' + esc(s.name) + '">Edit</button><button class="del" data-del="' + esc(s.id) + '" aria-label="Delete station">&times;</button></li>';
    }).join('');
    if (artHooks.lazy) artHooks.lazy(ul);
    renderMine();
  }
  function renderLists() { renderListsInto($('#listList'), $('#listsHeading'), lists.filter(function (l) { return !l.pod && !l.show; }), false); renderListsInto($('#podListList'), $('#podListsHeading'), lists.filter(function (l) { return l.pod; }), true); renderListsInto($('#showListList'), $('#showListsHeading'), lists.filter(function (l) { return l.show; }), true); }
  function renderListsInto(ul, heading, arr, pod) {
    heading.hidden = arr.length === 0;
    const sorted = arr.slice().sort(colSort === 'az' ? function (a, b) { return a.name.localeCompare(b.name); } : function (a, b) { return (b.lastPlayed || b.added || 0) - (a.lastPlayed || a.added || 0); });
    const seenL = {};
    ul.innerHTML = sorted.filter(function (l) { const k = l.name.trim().toLowerCase() + '|' + l.tracks.length; return seenL[k] ? false : (seenL[k] = 1); }).map(function (l) {
      const first = (l.tracks[0] || {}).artist || l.name;
      return '<li><button class="go" data-pl="' + esc(l.id) + '" data-art-for="' + esc(first) + '">' + tile(l.name, artHooks.thumb && artHooks.thumb(first)) + '<b>' + esc(l.name) + '</b><small>' + (pod ? 'Podcast playlist · ' + l.tracks.length + (l.tracks.length === 1 ? ' episode' : ' episodes') : 'Playlist · ' + l.tracks.length + ' songs') + ' · ' + esc(l.source === 'File' ? 'Imported' : l.source === 'Seed' + ' Radio' ? 'Wavelength' : l.source) + '</small></button>' +
        '<button class="mini" data-shuf="' + esc(l.id) + '" title="Shuffle play">Shuffle</button>' +
        (pod ? '' : '<button class="mini" data-rad="' + esc(l.id) + '" title="Start a radio station from the artists in this playlist">Radio</button>') +
        (window.SRPartner && SRPartner.linked() ? '<button class="mini" data-sendlist="' + esc(l.id) + '">Send</button>' : '') +
        '<button class="del" data-dellist="' + esc(l.id) + '" aria-label="Delete playlist">&times;</button></li>';
    }).join('');
    if (artHooks.lazy) artHooks.lazy(ul);
  }

  // switching to something new: forget the old queue, stop old look-ups from landing
  function resetPlayback(newMode) {
    epoch++; filling = null; advancing = false; st = null; mode = newMode; queue = []; current = null; historyList = []; consecutiveErrors = 0; altIdx = 0;
    if (player && playerReady) { try { player.stopVideo(); } catch (e) { /* ignore */ } }
    $('#btnDown').hidden = newMode.kind !== 'station';
    $('#btnTune').hidden = newMode.kind !== 'station';
    $('#miniBar').classList.remove('on');
  }

  async function openStation(s, first, plan) {
    resetPlayback({ kind: 'station' }); if (plan) mode.plan = plan.slice(); st = s; s.lastPlayed = Date.now(); saveStations();
    showPlayer(); $('#npTitle').textContent = 'Tuning in…'; $('#npArtist').textContent = ''; $('#npStation').textContent = st.name;
    $('#art').removeAttribute('src'); $('#nextUp').textContent = ''; $('#history').innerHTML = '';
    setStatus('Starting ' + st.name + '…');
    try { await ensurePlayer(); } catch (e) { setStatus(e.message, true); return; }
    if (first) {   // a song was searched for: play that one first, then carry on with the radio
      try {
        const v = await resolveVideo(first.artist, first.title);
        if (v) queue.push({ key: C.trackKey(first.artist, first.title), artistKey: [first.artist, String(first.artist).split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0]].map(function (n) { return C.norm(n); }).find(function (k) { return st.artists[k]; }) || '', artist: first.artist, title: first.title, art: first.art || '', videoId: v.id, alts: v.alts || [], q: first.artist + ' ' + first.title });
      } catch (e) { /* fall back to the normal radio */ }
    }
    if (!queue.length) await fillQueue(1);
    await advance();
    planAhead();
  }

  async function startNewStation(artist) {
    let s = C.newStation({ name: artist.name, mbid: artist.mbid });
    s = adopt(s);
    await openStation(s);
  }

  // ------------------------------------------------------------------ station builder: tap faces or search for artists; also edits a saved station
  let sbStation = null, sbPicks = [], sbPool = [], sbFound = null, sbNote = '', sbOpen = 0, sbSeq = 0, sbTimer = null;
  const sbHas = function (n) { const k = C.norm(n); return sbPicks.some(function (p) { return C.norm(p) === k; }); };
  const sbUniq = function (names) { const seen = {}; return names.filter(function (n) { const k = C.norm(n); return !k || seen[k] ? false : (seen[k] = 1); }); };
  function openBuilder(s) {
    sbStation = s || null; sbPicks = s ? C.seedNames(s) : []; sbFound = null; sbNote = ''; sbOpen++; sbSeq++;
    const played = Object.values(affinity()).sort(function (a, b) { return b.w - a.w; }).map(function (a) { return a.name; });
    sbPool = sbUniq(sbPicks.concat(favs.map(function (f) { return f.name; }), played, MOODS.map(function (m) { return m.a[0]; }))).slice(0, Math.max(18, sbPicks.length));
    $('#stTitle').textContent = s ? 'Edit ' + s.name : 'Build a station'; $('#stQ').value = ''; $('#stGo').disabled = false;
    drawBuilder(); $('#stDlg').showModal(); $('#stGrid').scrollTop = 0;
  }
  function drawBuilder() {
    const grid = $('#stGrid'), go = $('#stGo');
    grid.innerHTML = sbNote ? '<p class="hint">' + esc(sbNote) + '</p>' : (sbFound || sbPool).map(function (n) {
      const on = sbHas(n), img = artCache[n] || thumbForArtist(n);
      return '<button type="button" class="face' + (on ? ' on' : '') + '" data-name="' + esc(n) + '" data-art-for="' + esc(n) + '" aria-pressed="' + on + '">' + (img ? '<img class="dimg" src="' + esc(img) + '" alt="" loading="lazy">' : dface(n)) + '<b>' + esc(n) + '</b></button>';
    }).join('');
    lazyArt(grid);
    $('#stPicks').innerHTML = sbPicks.map(function (n) { return '<button type="button" class="chip" data-name="' + esc(n) + '" aria-label="Remove ' + esc(n) + '">' + esc(n) + ' &times;</button>'; }).join('') || '<small class="hint">No artists picked yet</small>';
    go.textContent = sbStation ? 'Save station' : 'Start station'; go.disabled = !sbPicks.length;
  }
  function sbToggle(name) {
    if (sbHas(name)) { const k = C.norm(name); sbPicks = sbPicks.filter(function (p) { return C.norm(p) !== k; }); drawBuilder(); return; }
    sbPicks.push(name);
    if (sbFound) { sbFound = null; sbSeq++; $('#stQ').value = ''; sbPool = sbUniq([name].concat(sbPool)); $('#stGrid').scrollTop = 0; }
    drawBuilder();
    const my = sbOpen;   // then offer artists like the one just picked, right after it
    similarFor({ name: name, mbid: '' }).then(function (list) {
      if (my !== sbOpen || !sbHas(name)) return;
      const at = sbPool.findIndex(function (n) { return C.norm(n) === C.norm(name); }) + 1;
      sbPool = sbUniq(sbPool.slice(0, at).concat(list.slice(0, 6).map(function (x) { return x.name; }), sbPool.slice(at)));
      if (!sbFound && !sbNote && !$('#stGo').dataset.busy) drawBuilder();
    }).catch(function () { /* similar artists are a bonus */ });
  }
  async function sbSearch(q) {
    const my = ++sbSeq;
    if (q.length < 2) { sbFound = null; sbNote = ''; drawBuilder(); return; }
    try {
      const r = await getJson(ITUNES + '?term=' + enc(q) + '&media=music&entity=musicArtist&limit=12', { timeout: 10000 });
      if (my !== sbSeq) return;
      sbFound = sbUniq((r.results || []).map(function (x) { return x.artistName || ''; })); sbNote = sbFound.length ? '' : 'No artist found for “' + q + '”. Check the spelling.';
    } catch (e) { if (my !== sbSeq) return; sbNote = 'Search is busy. Try again in a moment.'; }
    drawBuilder();
  }
  // two stations with one name would show up as a single one in My Collection
  function freeName(name, self) {
    const taken = function (n) { return stations.some(function (x) { return x.id !== self.id && x.name.trim().toLowerCase() === n.toLowerCase(); }); };
    let n = name; for (let i = 2; taken(n); i++) n = name + ' (' + i + ')';
    return n;
  }
  async function saveBuilder() {
    const names = sbPicks.slice(), my = sbOpen, go = $('#stGo'), old = sbStation; if (!names.length || go.dataset.busy) return;
    go.dataset.busy = '1'; go.disabled = true; go.textContent = 'Tuning…';
    const seeds = [];
    try {
      for (const n of names) { const a = old && old.artists[C.norm(n)], m = a && a.mbid ? a : await artistToMb(n); seeds.push({ name: n, mbid: (m && m.mbid) || '' }); }
    } catch (e) { toast('The artist directory is busy. Try again in a moment.'); if (my === sbOpen) { delete go.dataset.busy; drawBuilder(); } return; }
    if (my !== sbOpen) return;   // closed while we were looking
    delete go.dataset.busy;
    if (!old) {
      let s = C.setSeeds(C.newStation(seeds[0]), seeds); const key = function (x) { return C.seedNames(x).map(C.norm).sort().join('|'); };
      const same = stations.find(function (x) { return x.name === s.name && key(x) === key(s); });
      if (same) s = same; else { s.name = freeName(s.name, s); stations.unshift(s); LS.set('stations', stations); }
      $('#stDlg').close(); openStation(s); return;
    }
    const live = st && st.id === old.id, s = live ? st : stations.find(function (x) { return x.id === old.id; }) || old;   // a sync may have replaced the copy we opened
    C.setSeeds(s, seeds); s.name = freeName(s.name, s);
    if (live) { if (s.temp) { delete s.temp; stations.unshift(s); } saveStations(); } else LS.set('stations', stations);   // saving the editor is how a song's radio becomes a kept station
    $('#stDlg').close(); renderStations(); toast('Saved ' + s.name + '.');
    if (!live) return;
    $('#npStation').textContent = s.name; queue = []; if (mode) mode.plan = []; renderNextUp();
    for (const a of Object.values(s.artists)) if (a.seed && !a.expanded) { if (st !== s) return; await expand(a); }
    if (st === s) lookAhead();
  }

  // ------------------------------------------------------------------ talking to the Brave extension (computer only)
  const ext = {
    ready: false, version: '',
    send: function (msg) { try { window.postMessage(Object.assign({ __seedRadioApp: 1 }, msg), location.origin); } catch (e) { /* ignore */ } }
  };
  window.addEventListener('message', function (ev) {
    if (ev.source !== window || !ev.data || !ev.data.__seedRadioExt) return;
    const d = ev.data;
    if (d.type === 'ready') { ext.ready = true; ext.version = d.version || ''; }
    else if (d.type === 'playlist' && d.list) {
      const l = upsertList({ name: d.list.name, source: 'Pandora', tracks: d.list.tracks }, true);
      if (l) toast('Saved “' + l.name + '” from Pandora (' + l.tracks.length + ' songs). Find it under Your playlists.', 7000);
    }
  });
  ext.send({ type: 'hello' });
  let helloTries = 0; const helloTimer = setInterval(function () { if (ext.ready || ++helloTries > 8) return clearInterval(helloTimer); ext.send({ type: 'hello' }); }, 1500);

  // ------------------------------------------------------------------ playlists
  const PIO = window.PlaylistIO;
  let lists = LS.get('lists', []);

  // ---- favorite artists (like "Follow" in other apps): heart on the artist page, a row on Home, an Artists view in My Collection,
  // they steer "Because you listen to…", and they import/export with the other services (Type "Artist" rows).
  let favs = LS.get('favs', []);
  const favId = function (name) { return 'fa_' + C.norm(name); };
  const isFav = function (name) { const id = favId(name); return favs.some(function (f) { return f.id === id; }); };
  function addFavs(names, quiet) {
    let n = 0;
    names.forEach(function (raw) { const name = String(raw || '').replace(/\s+/g, ' ').trim(); if (!name || isFav(name)) return; favs.unshift({ id: favId(name), name: name, added: Date.now() }); n++; });
    if (n) { LS.set('favs', favs); renderFavs(); }
    return n;
  }
  function toggleFav(name) {
    const id = favId(name);
    if (isFav(name)) { favs = favs.filter(function (f) { return f.id !== id; }); LS.set('favs', favs); toast('Removed ' + name + ' from your favorite artists.'); }
    else { addFavs([name]); toast(name + ' is now a favorite artist. You will see them on Home.'); }
    renderFavs(); updateFavBtn(); refreshHearts(); renderMixRow(); renderNewRow(discoverGen);
  }
  function refreshHearts() {
    document.querySelectorAll('.hrt,.hrt2:not([data-heart])').forEach(function (h) { const on = isFav(h.dataset.name || ''); h.classList.toggle('on', on); h.textContent = on ? '♥' : '♡'; });
  }

  // ---- liked songs: a heart on Now Playing. It is a normal playlist (id pl_liked), so it syncs, exports and plays like the rest.
  const LIKED_ID = 'pl_liked', LIKED_RE = /thumbs?[ -]?up|^liked songs?$|favou?rite songs?|loved tracks?/i;   // names other services use for the same thing
  const likeKey = function (t) { return C.norm(t.artist) + '|' + C.norm(t.title); };
  function likedList(create) {
    let l = lists.find(function (x) { return x.id === LIKED_ID; });
    if (!l && create) { l = { id: LIKED_ID, name: 'Liked songs', source: 'Wavelength', tracks: [], added: Date.now(), liked: true }; lists.unshift(l); }
    return l;
  }
  const isLiked = function (t) { const l = likedList(false), k = t ? likeKey(t) : ''; return !!(l && k && l.tracks.some(function (x) { return likeKey(x) === k; })); };
  function addLiked(tracks) {   // used by imports (Pandora thumbs-ups, Spotify liked songs): merged, no duplicates
    const l = likedList(true), before = l.tracks.length;
    l.tracks = PIO.clean(l.tracks.concat(tracks)); l.added = Date.now(); saveLists();
    return l.tracks.length - before;
  }
  function toggleLike(t) {
    if (!t) return;
    const l = likedList(true), k = likeKey(t), i = l.tracks.findIndex(function (x) { return likeKey(x) === k; });
    if (i >= 0) { l.tracks.splice(i, 1); toast('Removed from Liked songs.'); }
    else {
      l.tracks.unshift({ artist: t.artist, title: t.title });
      if (mode && mode.kind === 'station' && st && current) { thumbs('up', true); toast('Liked. More like ' + t.artist + ' coming up.'); } else toast('Added to Liked songs.');
    }
    l.added = Date.now(); saveLists(); updateLikeBtn(t);
  }
  function updateLikeBtn(t) {
    const b = $('#btnLike'); if (!b) return; const on = isLiked(t);
    b.setAttribute('aria-label', on ? 'Liked. Tap to unlike' : 'Like this song'); b.title = on ? 'Liked' : 'Like'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = !t; const sv = b.querySelector('svg'); if (sv) sv.setAttribute('fill', on ? 'currentColor' : 'none');
  }
  function updateFavBtn() {
    [['#arFav', $('#arName'), 'Follow', 'Following'], ['#btnFavNp', $('#npArtist'), 'Follow artist', 'Following']].forEach(function (x) {
      const b = $(x[0]); if (!b) return; const nm = (x[1].textContent || '').trim(), on = !!nm && isFav(nm);
      b.textContent = x[0] === '#btnFavNp' ? (on ? '♥ Following' : '♡ Follow') : (on ? '♥ ' + x[3] : '♡ ' + x[2]); if (x[0] === '#btnFavNp') { b.title = b.ariaLabel = on ? 'Following. Tap to unfollow' : x[2]; } b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = !nm;
    });
    const psh = podShowNow(); if (psh) { const b = $('#btnFavNp'), on = podFollowed(psh.id); if (b) { b.textContent = on ? '♥ Following' : '♡ Follow'; b.title = b.ariaLabel = on ? 'Following. Tap to unfollow' : 'Follow show'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = false; } }
  }
  // "New from your artists": the latest releases (last 90 days) from favorite artists, via Apple's free catalogue.
  // Apple allows only about 20 look-ups a minute, so the artist id is remembered a month, releases 12 hours,
  // and at most 14 look-ups happen per visit: the rest fill in on the next visit.
  async function renderNewRow(gen) {
    const box = $('#dcNew'); if (!box) return;
    if (!favs.length) { box.innerHTML = ''; return; }
    const cache = LS.get('newrel', {}), now = Date.now(); let calls = 0, changed = false;
    const draw = function () {
      const cut = now - 90 * 864e5, out = [];
      favs.forEach(function (f) { const c = cache[f.id]; if (c && c.rel) c.rel.forEach(function (r) { if (r.d >= cut) out.push(r); }); });
      out.sort(function (a, b) { return b.d - a.d; });
      const html = rowHtml('New from your artists', out.slice(0, 14).map(function (r) {
        return tileBtn('data-act="newrel" data-cid="' + esc(r.cid) + '" data-name="' + esc(r.name) + '" data-artist="' + esc(r.artist) + '"', r.name, r.artist + ' · ' + new Date(r.d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), r.art);
      }).join(''));
      box.innerHTML = html; const s = $('#dcSNew'); if (s) s.innerHTML = html;
    };
    draw();
    for (const f of favs) {
      if (gen !== discoverGen) return;
      let c = cache[f.id];
      if (c && now - c.t < 12 * 36e5) continue;
      if (calls >= 14) break;
      try {
        let aid = c && c.aid;
        if (!aid) {
          calls++; const r = await getJson(ITUNES + '?term=' + enc(f.name) + '&media=music&entity=musicArtist&limit=1', { timeout: 10000 });
          const hit = r.results && r.results[0]; aid = hit && C.norm(hit.artistName) === C.norm(f.name) ? hit.artistId : 0;   // only an exact name match, so a namesake is never followed
        }
        let rel = [];
        if (aid) {
          calls++; const j = await getJson('https://itunes.apple.com/lookup?id=' + enc(aid) + '&entity=album&limit=8&sort=recent', { timeout: 12000 });
          rel = (j.results || []).filter(function (x) { return x.wrapperType === 'collection' && x.collectionName && Date.parse(x.releaseDate) <= now + 7 * 864e5; }).slice(0, 3)
            .map(function (x) { return { cid: x.collectionId, name: x.collectionName, artist: x.artistName, art: art600(x.artworkUrl100), d: Date.parse(x.releaseDate) }; });
        }
        cache[f.id] = { t: now, aid: aid, rel: rel }; changed = true;
      } catch (e) { break; }
      if (gen === discoverGen) draw();
    }
    if (changed) LS.set('newrel', cache);
    if (gen === discoverGen) draw();
  }
  function renderFavs() {
    const sorted = favs.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    const h = $('#favHeading'), ul = $('#favList'), bar = $('#favBar');
    if (bar) bar.hidden = !favs.length;
    if (h && ul) {
      h.hidden = !favs.length;
      ul.innerHTML = sorted.map(function (f) {
        return '<li><button class="go" data-fav="' + esc(f.id) + '" data-art-for="' + esc(f.name) + '">' + tile(f.name, artHooks.thumb && artHooks.thumb(f.name)) + '<b>' + esc(f.name) + '</b><small>Favorite artist</small></button>' +
          '<button class="del" data-unfav="' + esc(f.id) + '" aria-label="Remove from favorite artists">&times;</button></li>';
      }).join('');
      if (artHooks.lazy) artHooks.lazy(ul);
    }
    const row = $('#dcFavs');
    if (row) { row.innerHTML = rowHtml('Your favorite artists', sorted.map(function (f) { return tileBtn('data-act="artist" data-name="' + esc(f.name) + '"', f.name, 'Artist', '', { artFor: f.name, thumb: thumbForArtist(f.name) }); }).join('')); lazyArt(row); }
  }
  function saveLists() { LS.set('lists', lists); renderLists(); }
  function upsertList(l, quiet) {
    const tracks = PIO.clean(l.tracks);
    if (!tracks.length) { toast('I could not find any “Artist – Title” songs in that.'); return null; }
    let name = String(l.name || '').trim(); const source = l.source || 'Imported';
    if (!name) { name = 'Imported playlist'; for (let i = 2; lists.some(function (x) { return x.name === name; }); i++) name = 'Imported playlist ' + i; }   // no name given: never reuse (and overwrite) an earlier unnamed import
    let ex = lists.find(function (x) { return x.name === name && (x.source === source || x.source === 'File'); });   // 'File' = what older imports were labelled
    if (ex) { ex.tracks = tracks; ex.added = Date.now(); ex.source = source; }
    else { ex = { id: 'pl_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), name: name, source: source, tracks: tracks, added: Date.now() }; lists.unshift(ex); }
    saveLists();
    if (!quiet) toast('Saved “' + name + '” (' + tracks.length + ' songs).');
    return ex;
  }

  // ---- built-in Pandora genre playlists: shipped with the app (pandora-genres.json), same for every user, never saved or synced.
  // They appear inside Genres / Moods & Activities; a switch picks Wavelength, Pandora or both.
  let builtin = [];
  const PAN_ICON = { 'Holiday': '🎄', 'Comedy': '😂', 'Pop': '🎤', 'Oldies': '📼', 'Alternative': '⚡', 'Folk': '🪕', 'K-Pop': '💖', 'Easy Listening': '☕', 'Hip Hop/Rap': '🎧', 'R&B': '💜', 'Latin': '💃', 'Country': '🤠', 'Rock': '🎸', 'Indie': '🎧', 'Dance/Electronic': '🪩', 'Blues': '🎹', 'International': '🌍', 'Soul/Funk': '🕺', 'Jazz': '🎺', 'Classical': '🎻', 'New Age': '🌿', 'Movies & TV Shows': '🎬', 'Metal': '🤘', 'African': '🥁', 'Reggae & Caribbean': '🌴', 'Family & Kids': '🧸', 'Christian/Gospel': '🙏', 'Happy': '☀️', 'Workout': '💪', 'Cleaning': '🧼', 'Focus': '🎯', 'Lazy Day': '🛋️', 'Driving': '🚗', 'BBQ': '🍔', 'Chill': '🌊', 'Gaming': '🎮', 'Fall Chill': '🍂', 'Brunch': '🥞', 'Family Time': '👨‍👩‍👧', 'Love Songs': '❤️', 'Cooking': '🍳' };
  // the stations inside each Pandora genre or mood (pandora-stations.json): {cats:[{k,n,s:[ids]}], st:{id:{n,t:[[artist,title]]}}}
  let panStn = null;
  const panCat = function (l) { return panStn && panStn.cats.find(function (c) { return c.k === l.kind && c.n === panName(l); }); };
  let srcPref = LS.get('srcpref', 'both');
  const panName = function (l) { return l.name.replace(/^Pandora: /, ''); };
  const srcSwitch = function () {
    return '<div class="seg" role="group" aria-label="Where from"><span>Show</span>' + [['both', 'Both'], ['seed', 'Wavelength'], ['pandora', 'Pandora']].map(function (x) {
      return '<button type="button" data-act="src" data-src="' + x[0] + '"' + (srcPref === x[0] ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + x[1] + '</button>';
    }).join('') + '</div>';
  };
  // the tiles for the genres page (kind 'genres') or the moods page (kind 'moods'), following the switch
  function sourceTiles(kind) {
    const g = kind === 'genres', out = [];
    if (!g) return moodNames().map(function (n) { const c = moodStationIds(n).length; return tileBtn('data-act="mood" data-name="' + esc(n) + '"', n, c ? c + ' playlists' : 'Radio', '', { icon: MOOD_ICON[n] || PAN_ICON[n] || '📻' }); }).join('');
    if (srcPref !== 'pandora') out.push(GENRES.map(function (x) { return tileBtn('data-act="genre" data-gid="' + x[1] + '" data-name="' + esc(x[0]) + '"', x[0], 'Top songs', '', { icon: GENRE_ICON[x[0]] }); }).join(''));
    if (srcPref !== 'seed') out.push(builtin.filter(function (l) { return l.kind !== 'mood'; }).map(function (l) {
      const pc = panCat(l);
      return tileBtn('data-act="pgenre" data-id="' + esc(l.id) + '"', panName(l), 'Pandora · ' + (pc ? pc.s.length + ' stations' : l.tracks.length + ' songs'), '', { icon: PAN_ICON[panName(l)] || '📻' });
    }).join(''));
    return out.join('');
  }
  function renderGenreRows() {
    const gb = $('#dcGenres'), mb = $('#dcMoods'); if (!gb || !mb) return;
    gb.innerHTML = rowHtml('Browse genres', sourceTiles('genres'), 'genres');
    mb.innerHTML = rowHtml('Moods & activities', sourceTiles('moods'), 'moods');
  }
  function setSource(v) {
    srcPref = v; LS.set('srcpref', v); renderGenreRows();
    if (!$('#viewBrowse').hidden && /^cat(genres|moods)$/.test(browseKey)) fillCat(browseKey.slice(3));
  }
  fetch('pandora-genres.json?v=202').then(function (r) { return r.json(); }).then(function (j) {
    builtin = (j.lists || []).map(function (l, i) { return { id: 'builtin_' + i, name: l.name, source: 'Pandora', kind: l.kind, tracks: PIO.clean(l.tracks), builtin: true }; });
    renderGenreRows();
    if (!$('#viewBrowse').hidden && /^cat(genres|moods)$/.test(browseKey)) fillCat(browseKey.slice(3));
  }).catch(function () { /* offline first run: Pandora tiles just do not show yet */ });

  fetch('pandora-stations.json?v=202').then(function (r) { return r.json(); }).then(function (j) { panStn = j; renderGenreRows(); if (!$('#viewBrowse').hidden && /^cat(genres|moods)$/.test(browseKey)) fillCat(browseKey.slice(3)); }).catch(function () { /* stations are optional: genres still open as one song list */ });

  async function openList(l, shuffle, startAt, orderOverride) {
    if (lists.indexOf(l) >= 0) { l.lastPlayed = Date.now(); LS.set('lists', lists); }
    const order = (orderOverride && orderOverride.length === l.tracks.length) ? orderOverride : shuffle ? shuffled(l.tracks.length) : l.tracks.map(function (_, i) { return i; });
    resetPlayback({ kind: 'list', list: l, shuffle: !!shuffle, order: order, pos: Math.max(0, startAt || 0), loop: !!shuffle });
    showPlayer(); $('#npTitle').textContent = 'Getting ready…'; $('#npArtist').textContent = ''; $('#npStation').textContent = l.name;
    $('#art').removeAttribute('src'); $('#nextUp').textContent = ''; $('#history').innerHTML = '';
    setStatus('Starting ' + l.name + '…');
    try { await ensurePlayer(); } catch (e) { setStatus(e.message, true); return; }
    await fillQueue(1);
    await advance();
    lookAhead();
  }

  async function artistToMb(name) {
    const k = 'mbid_' + C.norm(name), hit = LS.get(k, null);
    if (hit && hit.m && Date.now() - hit.t < 30 * 864e5) return hit.m;        // remembered: no lookup needed
    const r = await searchArtists(name);
    const m = r.length && r[0].score >= 80 ? r[0] : null;
    if (m) LS.set(k, { t: Date.now(), m: m });
    return m;
  }
  async function radioFromList(l) {
    const counts = {};
    l.tracks.forEach(function (t) { const k = C.norm(t.artist); (counts[k] = counts[k] || { name: t.artist, n: 0 }).n++; });
    const top = Object.values(counts).sort(function (a, b) { return b.n - a.n; }).slice(0, 5);
    toast('Building a radio from: ' + top.map(function (a) { return a.name; }).join(', ') + '…', 7000);
    const found = [];
    for (const a of top) { try { const m = await artistToMb(a.name); if (m) found.push(m); } catch (e) { toast('Could not reach the artist directory. Try again in a minute.'); return; } }
    if (!found.length) { toast('I could not match those artists. Try typing one in “Start a station”.'); return; }
    let s = C.newStation({ name: found[0].name, mbid: found[0].mbid });
    found.slice(1).forEach(function (m) { C.addSeed(s, { name: m.name, mbid: m.mbid }); });
    s = adopt(s);
    await openStation(s);
  }

  // ---- importing
  async function importFromText(text, name, source, fallbackName) {
    // bulk file {lists:[{name,source,tracks}]} (e.g. the Pandora genre scrape): one playlist each
    if (/^\s*\{\s*"lists"/.test(text)) {
      try {
        const j = JSON.parse(text); let n = 0;
        (j.lists || []).forEach(function (l) { if (upsertList({ name: l.name, source: l.source || 'Pandora', tracks: l.tracks }, true)) n++; });
        toast('Added ' + n + ' playlists.', 6000); return n ? j : null;
      } catch (e) { /* not a bulk file: fall through */ }
    }
    const r = PIO.parseText(text);
    const nFav = r.artists && r.artists.length ? addFavs(r.artists) : 0;   // "Favorite Artists" rows (Type: Artist) become favorite artists
    if (nFav && !r.tracks.length) { toast('Added ' + nFav + ' favorite artist' + (nFav === 1 ? '' : 's') + '.', 7000); return { favs: true }; }
    // lists that are really "songs I liked" (Pandora Thumbs Up, Spotify Liked Songs) go into the one Liked songs playlist
    let nLiked = 0;
    if (r.lists) {
      r.lists = r.lists.filter(function (x) { if (LIKED_RE.test(x.name)) { nLiked += addLiked(x.tracks); return false; } return true; });
      if (!r.lists.length) { toast('Added ' + nLiked + ' songs to Liked songs' + (nFav ? ' and ' + nFav + ' favorite artist' + (nFav === 1 ? '' : 's') : '') + '.', 7000); return likedList(false); }
      if (r.lists.length === 1) { r.name = r.lists[0].name; r.tracks = r.lists[0].tracks; r.lists = null; }
    } else if (LIKED_RE.test(r.name || '')) {
      nLiked += addLiked(r.tracks); toast('Added ' + nLiked + ' songs to Liked songs.', 7000); return likedList(false);
    }
    if (r.lists && r.lists.length > 1) {   // one file, several playlists (or playlists + favourites): one playlist each
      const made = r.lists.map(function (x) { return upsertList({ name: x.name || fallbackName || 'Imported playlist', source: source || 'File', tracks: x.tracks }, true); }).filter(Boolean);
      toast('Added ' + made.length + ' playlists (' + made.reduce(function (n, x) { return n + x.tracks.length; }, 0) + ' songs)' + (nLiked ? ', plus ' + nLiked + ' songs in Liked songs' : '') + (nFav ? ' and ' + nFav + ' favorite artist' + (nFav === 1 ? '' : 's') : '') + '.', 7000);
      return made[0] || likedList(false);
    }
    return upsertList({ name: name || r.name || fallbackName, source: source || r.source || 'Imported', tracks: r.tracks });
  }
  (async function importHashLink() {
    const m = /[#&]pl=([^&]+)/.exec(location.hash || ''); if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    try { const l = await PIO.decode(decodeURIComponent(m[1])); const ex = upsertList({ name: l.name, source: l.source || 'Shared link', tracks: l.tracks }, true); if (ex) toast('Playlist “' + ex.name + '” added (' + ex.tracks.length + ' songs).', 7000); }
    catch (e) { toast('That playlist link looks cut off. Copy the whole link and try again.', 8000); }
  })();

  // ---- exporting
  let exportList = null;
  function baseUrl() {
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (!local) return location.origin + location.pathname;
    return settings.publicUrl || '';
  }
  function openExport(l) {
    exportList = l; $('#expTitle').textContent = l.name + ' · ' + l.tracks.length + ' songs';
    $('#expBase').value = baseUrl(); $('#expBaseRow').hidden = !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    $('#expMsg').textContent = ''; $('#exportDlg').showModal();
  }
  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name.replace(/[^\w\- ]+/g, '').trim() + (type === 'text/plain' ? '.txt' : '.json');
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function copyText(text, okMsg, fallbackLabel) {
    try { await navigator.clipboard.writeText(text); $('#expMsg').textContent = okMsg; }
    catch (e) { window.prompt(fallbackLabel, text); }
  }
  async function exportLink() {
    let base = $('#expBaseRow').hidden ? baseUrl() : $('#expBase').value.trim();
    if (!/^https?:\/\//i.test(base)) { $('#expMsg').textContent = 'Type the web address of Wavelength as your phone sees it (your GitHub address), then try again.'; return; }
    if (!$('#expBaseRow').hidden) { settings.publicUrl = base; LS.set('settings', settings); }
    const link = await PIO.makeLink(base, exportList);
    if (link.length > 60000) { $('#expMsg').textContent = 'This playlist is too big for a link (' + link.length + ' characters). Use “Save as file” instead.'; return; }
    await copyText(link, 'Link copied. On your iPhone, open Brave, paste it into the address bar, and go.', 'Copy this link:');
  }

  // ------------------------------------------------------------------ discover: suggestions, genres, moods
  const GENRES = [['Rock', 21], ['Pop', 14], ['Hip-Hop/Rap', 18], ['Country', 6], ['Alternative', 20], ['R&B/Soul', 15], ['Electronic', 7], ['Dance', 17], ['Jazz', 11], ['Blues', 2], ['Metal', 1153], ['Classical', 5], ['Latin', 12], ['Reggae', 24], ['Singer/Songwriter', 10], ['Soundtrack', 16], ['Christian & Gospel', 22]];
  const MOODS = [
    { n: 'Chill', a: ['Bon Iver', 'Khruangbin', 'Norah Jones', 'Tycho'] },
    { n: 'Focus', a: ['Brian Eno', 'Bonobo', 'Explosions in the Sky', 'Nils Frahm'] },
    { n: 'Workout', a: ['Eminem', 'The Prodigy', 'Foo Fighters', 'Kanye West'] },
    { n: 'Party', a: ['Daft Punk', 'Calvin Harris', 'Beyoncé', 'Pitbull'] },
    { n: 'Road Trip', a: ['Tom Petty', 'Fleetwood Mac', 'Bruce Springsteen', 'Eagles'] },
    { n: 'Sleep', a: ['Max Richter', 'Ólafur Arnalds', 'Sigur Rós', 'Brian Eno'] },
    { n: 'Feel Good', a: ['Pharrell Williams', 'Earth, Wind & Fire', 'Bruno Mars', 'Stevie Wonder'] },
    { n: 'Romance', a: ['Marvin Gaye', 'Sade', 'Al Green', 'John Legend'] },
    { n: 'Heartbreak', a: ['Adele', 'Radiohead', 'Elliott Smith', 'Lana Del Rey'] },
    { n: 'Jam Band', a: ['Phish', 'Grateful Dead', 'Widespread Panic', 'Umphrey’s McGee'], pool: ['moe.', 'The String Cheese Incident', 'Trey Anastasio', 'Gov’t Mule', 'Railroad Earth', 'Yonder Mountain String Band', 'Keller Williams', 'Medeski Martin & Wood', 'Blues Traveler', 'Leftover Salmon', 'Jerry Garcia Band', 'Dark Star Orchestra', 'The Disco Biscuits', 'Little Feat', 'The Allman Brothers Band', 'Tedeschi Trucks Band', 'Lotus', 'Goose', 'Billy Strings', 'STS9', 'Béla Fleck and the Flecktones', 'Joe Russo’s Almost Dead'] },
    { n: '90s Throwback', a: ['Nirvana', 'Oasis', 'Red Hot Chili Peppers', 'Pearl Jam'] },
    { n: 'Acoustic Coffeehouse', a: ['Jack Johnson', 'Iron & Wine', 'Jason Mraz', 'Damien Rice'] },
    { n: 'Summer', a: ['The Beach Boys', 'Sublime', 'Vampire Weekend', 'Jimmy Buffett'] }
  ];
  const songMood = function (n, lines) {
    const songs = lines.map(function (l) { const i = l.indexOf(' - '); return { artist: l.slice(0, i), title: l.slice(i + 3) }; });
    const a = []; songs.forEach(function (t) { if (a.indexOf(t.artist) < 0) a.push(t.artist); });
    return { n: n, a: a.slice(0, 4), songs: songs };
  };
  MOODS.push(
    { n: 'Morning', a: ['Jack Johnson', 'Norah Jones', 'Vance Joy', 'Colbie Caillat'] },
    { n: 'Late Night', a: ['The Weeknd', 'Frank Ocean', 'Massive Attack', 'Portishead'] },
    { n: 'Dinner Party', a: ['Diana Krall', 'Michael Bublé', 'Stan Getz', 'Nina Simone'] },
    songMood('Holiday', ['Mariah Carey - All I Want for Christmas Is You', 'Wham! - Last Christmas', 'Brenda Lee - Rockin\' Around the Christmas Tree', 'Bing Crosby - White Christmas', 'Andy Williams - It\'s the Most Wonderful Time of the Year', 'Nat King Cole - The Christmas Song', 'Bobby Helms - Jingle Bell Rock', 'Frank Sinatra - Have Yourself a Merry Little Christmas', 'Burl Ives - A Holly Jolly Christmas', 'Dean Martin - Let It Snow! Let It Snow! Let It Snow!', 'John Lennon - Happy Xmas (War Is Over)', 'Elvis Presley - Blue Christmas', 'The Pogues - Fairytale of New York', 'Trans-Siberian Orchestra - Carol of the Bells', 'Darlene Love - Christmas (Baby Please Come Home)', 'Band Aid - Do They Know It\'s Christmas?', 'Jackson 5 - I Saw Mommy Kissing Santa Claus', 'José Feliciano - Feliz Navidad', 'Vince Guaraldi Trio - Christmas Time Is Here', 'Michael Bublé - It\'s Beginning to Look a Lot Like Christmas']),
    songMood('Halloween', ['Michael Jackson - Thriller', 'Ray Parker Jr. - Ghostbusters', 'Bobby "Boris" Pickett - Monster Mash', 'Ramones - Pet Sematary', 'Misfits - Halloween', 'Rockwell - Somebody\'s Watching Me', 'Blue Öyster Cult - (Don\'t Fear) The Reaper', 'Screamin\' Jay Hawkins - I Put a Spell on You', 'Creedence Clearwater Revival - Bad Moon Rising', 'Black Sabbath - Black Sabbath', 'Rob Zombie - Dragula', 'Siouxsie and the Banshees - Spellbound', 'Type O Negative - Black No. 1']),
    songMood('Valentine\'s', ['Marvin Gaye - Let\'s Get It On', 'Etta James - At Last', 'Al Green - Let\'s Stay Together', 'Stevie Wonder - Isn\'t She Lovely', 'Whitney Houston - I Will Always Love You', 'Sade - By Your Side', 'Ed Sheeran - Thinking Out Loud', 'John Legend - All of Me', 'Beyoncé - Crazy in Love', 'Elvis Presley - Can\'t Help Falling in Love', 'The Beatles - Something', 'Barry White - Can\'t Get Enough of Your Love, Babe', 'Otis Redding - These Arms of Mine']),
    songMood('St. Patrick\'s Day', ['Dropkick Murphys - I\'m Shipping Up to Boston', 'Flogging Molly - Drunken Lullabies', 'The Pogues - Streams of Whiskey', 'The Dubliners - Whiskey in the Jar', 'Thin Lizzy - Whiskey in the Jar', 'U2 - Where the Streets Have No Name', 'Van Morrison - Brown Eyed Girl', 'The Cranberries - Zombie', 'The Chieftains - Women of Ireland']),
    songMood('Fourth of July', ['Bruce Springsteen - Born in the U.S.A.', 'Creedence Clearwater Revival - Fortunate Son', 'Lee Greenwood - God Bless the U.S.A.', 'Neil Diamond - America', 'The Beach Boys - Surfin\' U.S.A.', 'Lynyrd Skynyrd - Sweet Home Alabama', 'John Mellencamp - Pink Houses', 'Katy Perry - Firework', 'Ray Charles - America the Beautiful', 'Toby Keith - Courtesy of the Red, White and Blue']),
    songMood('New Year\'s Eve', ['Prince - 1999', 'Kool & The Gang - Celebration', 'Lady Gaga - Just Dance', 'Daft Punk - One More Time', 'Jay-Z - Empire State of Mind', 'Journey - Don\'t Stop Believin\'', 'Queen - Don\'t Stop Me Now', 'Robyn - Dancing on My Own', 'ABBA - Dancing Queen', 'Calvin Harris - Feel So Close', 'Whitney Houston - I Wanna Dance with Somebody'])
  );
  // the playlists inside each mood: a string is a whole Pandora category, a list is hand-picked station names (tests/moods.test.js checks them)
  const MOOD_STATIONS = {
    'Chill': 'Chill', 'Workout': 'Workout', 'Road Trip': 'Driving', 'Feel Good': 'Happy', 'Dinner Party': 'Dinner Party', 'Holiday': 'Holiday',
    'Focus': ['Classical for Studying', 'Lofi Study', 'Jazz for Studying', 'Classical For Work', 'Instrumental', 'Instrumental Chill', 'Instrumental Hip Hop', 'Lofi Chill', 'Ambient', 'Post-Rock', 'Solo Piano', 'Peace and Quiet'],
    'Party': ['Dance Party Now', 'Club Dance Party', 'Rap and Hip Hop Pregame', 'Field Party', 'Afrobeats Party', 'Oldies Party', 'Classic Rock Party', 'Summer Island Party', 'Club Night', 'Vegas Night Out', 'Pump: 80s Dance', 'Connected: 90s Dance'],
    'Sleep': ['Sleep', 'Sleep: Classical', 'Sleep: Jazz', 'Sleep It Off', 'Lullaby', 'White Noise', 'Ocean', 'Nature', 'Meditation', 'Peace and Quiet'],
    'Romance': ['Love Songs', 'R&B Love Songs', 'Pop Love Songs', 'Classic Rock Love Songs', 'Country Love Songs', '80s Love Songs', '90s Love Songs', '2000s Love Songs', 'Alt/Indie Love Songs', 'Slow Jams', 'Romance ', 'Wedding Songs'],
    'Heartbreak': ['Heartbreak', 'Love Stinks', 'Sad Songs', 'Sad Indie', 'Sad Country Songs', 'Country Break-Up Songs', 'Break Ups to Make Ups', 'Classic Emo', 'Sad'],
    'Jam Band': ['Jam Bands', 'Progressive Bluegrass', 'Southern Rock', 'Southern Rock Revival', 'Blues Rock'],
    '90s Throwback': ['90s Pop', '90s Alternative', 'LOUDER: 90s Rock', 'Slanted: 90s Indie', 'Grunge', '90s Hip Hop', '90s R&B', 'Connected: 90s Dance', 'Neon Country: The 90s', '90s Love Songs'],
    'Acoustic Coffeehouse': ['Coffee House', 'Coffee House: Unplugged', 'Coffeehouse Covers', 'Acoustic Pop', 'Acoustic Indie', 'Acoustic Country', 'Country Coffee House', 'Coffeehouse Christian', 'Bonfire Folk', 'Singer-Songwriters'],
    'Summer': ['Beach Bar Chill', 'Laid Back Beach Music', 'Carolina Beach Music', 'Summer Island Party', 'Lake Life', 'Surf Rock', 'Reggae Rock', 'Poolside: Miami Chill', 'Coastline', 'Yacht Rock'],
    'Morning': ['Laid Back Morning', 'Morning Hits', 'Morning Motown', 'Morning Country', 'Morning Classic Rock', 'Morning Reggae', 'Upbeat Indie Morning', 'Morning Hip Hop: Rise and Grind', 'Break of Dawn R&B', 'Morning Comedy'],
    'Late Night': ['Beats Between The Sheets', 'CLIMAX: Slow Jams', 'Trip Hop', 'Downtempo', 'Alternative R&B', 'Cae La Noche', 'Night Ragas', 'Wine Down'],
    'Halloween': ['Halloween Rocks', 'Disney Halloween Party', 'Goth', 'Dark Wave'],
    'Valentine\'s': ['Love Songs', 'R&B Love Songs', 'Classic Rock Love Songs', 'Country Love Songs', 'Classical Romance', 'Heart Emoji: Love'],
    'St. Patrick\'s Day': ['Irish Pub Rock', 'Irish Pop', 'Celtic'],
    'Fourth of July': ['Patriotic Country', 'Country BBQ', 'Classic Rock BBQ', 'Southern Rock BBQ', 'Americana BBQ'],
    'New Year\'s Eve': ['Dance Party Now', 'Club Dance Party', 'Oldies Party', '90s, 2000s, Today\'s Hits', 'Disco'],
    'Brunch': ['Jazzy Brunch', 'Laid Back Morning', 'Bossa Nova', 'Coffeehouse Covers', 'Acoustic Pop', 'Morning Motown']
  };
  // every mood on the page: ours, then the Pandora ones we have no equivalent for
  function moodNames() {
    const used = Object.values(MOOD_STATIONS).filter(function (v) { return typeof v === 'string'; });
    const out = MOODS.map(function (m) { return m.n; }).concat('Brunch');
    ((panStn && panStn.cats) || []).forEach(function (c) { if (c.k === 'mood' && used.indexOf(c.n) < 0 && out.indexOf(c.n) < 0) out.push(c.n); });
    return out;
  }
  function moodStationIds(name) {
    if (!panStn) return [];
    const v = MOOD_STATIONS[name] || name;
    if (typeof v === 'string') { const c = panStn.cats.find(function (x) { return x.k === 'mood' && x.n === v; }); return c ? c.s.filter(function (id) { return panStn.st[id]; }) : []; }
    return v.map(function (n) { return Object.keys(panStn.st).find(function (id) { return panStn.st[id].n === n; }); }).filter(Boolean);
  }
  // a taste of the whole mood: top songs from each of its playlists in turn, up to 40 different artists
  function moodSongs(name) {
    const sts = moodStationIds(name).map(function (id) { return panStn.st[id]; }), seen = {}, out = [];
    for (let i = sts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), x = sts[i]; sts[i] = sts[j]; sts[j] = x; }
    const mixed = sts.map(function (st0) { return shuffled(st0.t.length).map(function (i) { return st0.t[i]; }); });
    for (let i = 0; i < 10 && out.length < 40; i++) mixed.forEach(function (list) { const t = list[i]; if (t && !seen[C.norm(t[0])] && out.length < 40) { seen[C.norm(t[0])] = 1; out.push({ artist: t[0], title: t[1] }); } });
    return out;
  }
  // a radio built from a playlist: its songs play first, then it carries on with only its artists, so it stays on the mood
  function seededRadio(title, songs, artists) {
    const names = (artists || []).concat(songs.map(function (t) { return t.artist; }));
    if (!names.length) return;
    let s = C.newStation({ name: names[0] }); s.pool = true;
    names.forEach(function (n) { C.addSeed(s, { name: n }); });
    Object.values(s.artists).forEach(function (a) { a.expanded = true; });
    s.name = title + ' Radio';
    const ex = stations.find(function (x) { return x.pool && x.name === s.name; });
    if (ex) s = ex; else s.temp = true;   // not saved by itself; "Edit station" then Save keeps it
    const plan = songs.map(function (t) { return { key: C.trackKey(t.artist, t.title), artistKey: C.norm(t.artist), title: t.title, art: '' }; }).filter(function (p) { return s.artists[p.artistKey]; });
    toast('Starting ' + s.name + '…', 5000);
    return openStation(s, null, plan);
  }
  const dcGet = function (k, ttl) { const v = LS.get('dc_' + k, null); return v && Date.now() - v.t < ttl ? v.d : null; };
  const dcSet = function (k, d) {
    LS.set('dc_' + k, { t: Date.now(), d: d });
    const ks = Object.keys(localStorage).filter(function (x) { return x.indexOf('sr.dc_') === 0; });
    if (ks.length > 40) ks.map(function (x) { let t = 0; try { t = JSON.parse(localStorage.getItem(x)).t || 0; } catch (e) { /* ignore */ } return { x: x, t: t }; }).sort(function (a, b) { return a.t - b.t; }).slice(0, ks.length - 40).forEach(function (o) { localStorage.removeItem(o.x); });
  };
  const dface = function (name, icon) { return '<span class="dtile" style="--h:' + hue(name) + '"><b class="ico">' + (icon || NOTE) + '</b></span>'; };
  const tileBtn = function (attrs, name, sub, art, o) {
    o = o || {}; const img = art || o.thumb || '';
    const btn = '<button class="tb" ' + attrs + (o.artFor ? ' data-art-for="' + esc(o.artFor) + '"' : '') + '>' + (img ? '<img class="dimg" src="' + esc(img) + '" alt="" loading="lazy">' : dface(name, o.icon)) + '<b>' + esc(name) + '</b><small>' + esc(sub || '') + '</small></button>';
    return btn;   // artist tiles have no follow heart; follow from the artist page, search or Now Playing
  };
  // cat: the full page this row previews ('genres', 'moods', 'charts'); the title then opens it
  const rowHtml = function (title, inner, cat) { return inner ? '<h2>' + (cat ? '<button type="button" class="rowgo" data-act="cat" data-c="' + cat + '">' + esc(title) + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>' : esc(title)) + '</h2><div class="rowscroll">' + inner + '</div>' : ''; };

  async function loadChart(gid, n, o) {
    o = o || {}; const cc = o.cc || 'us', kind = o.kind || 'topsongs';
    const k = 'chart' + cc + kind + (gid || 0) + '_' + n, hit = dcGet(k, 6 * 36e5); if (hit) return hit;
    const j = await getJson('https://itunes.apple.com/' + cc + '/rss/' + kind + '/limit=' + n + (gid ? '/genre=' + gid : '') + '/json', { timeout: 12000 });
    const out = ((j.feed && j.feed.entry) || []).map(function (e) {
      const im = (e['im:image'] || []).slice(-1)[0];
      return { title: e['im:name'].label, artist: e['im:artist'].label, art: im ? im.label.replace(/\/\d+x\d+bb/, '/300x300bb') : '', cid: e.id && e.id.attributes ? e.id.attributes['im:id'] : '' };
    });
    if (out.length) dcSet(k, out);
    return out;
  }

  // two artists to base "Because you listen to…" on. Your most-played are likelier, but the draw changes every 6 hours so it isn't always the same two
  function topArtists() {
    const pool = Object.values(affinity()).filter(function (a) { return a.w > 0; }).map(function (a) { return { name: a.name, w: Math.sqrt(a.w) }; }).sort(function (a, b) { return b.w - a.w; }).slice(0, 14), seen = {};
    pool.forEach(function (a) { seen[C.norm(a.name)] = 1; });
    const counts = {}; lists.filter(function (l) { return !l.pod && !l.show; }).forEach(function (l) { l.tracks.forEach(function (t) { const k = C.norm(t.artist); (counts[k] = counts[k] || { name: t.artist, n: 0 }).n++; }); });
    Object.values(counts).sort(function (a, b) { return b.n - a.n; }).slice(0, 4).forEach(function (c) { if (!seen[C.norm(c.name)]) pool.push({ name: c.name, w: 0.8 }); });
    favs.forEach(function (f) { if (!seen[C.norm(f.name)]) { seen[C.norm(f.name)] = 1; pool.push({ name: f.name, w: 1.5 }); } });   // favorites count most
    const rnd = seededRand(hashStr('seeds' + dayN() + Math.floor(new Date().getHours() / 6)));
    return pickWeighted(pool, 8, rnd).map(function (a) { return { name: a.name, mbid: '' }; });
  }
  async function similarFor(a) {
    const k = 'sim_' + C.norm(a.name), hit = dcGet(k, 3 * 864e5); if (hit) return hit;
    let mbid = a.mbid;
    if (!mbid) { let m = null; for (let i = 0; i < 3 && !m; i++) { try { m = await artistToMb(a.name); break; } catch (e) { if (i === 2) throw e; await sleep(2000); } } if (!m) return []; mbid = m.mbid; }   // MusicBrainz is often busy
    const res = await similarArtists({ name: a.name, mbid: mbid });
    const list = res.list.slice(0, 14).map(function (x) { return { name: x.name, mbid: x.mbid }; });
    if (list.length) dcSet(k, list);
    return list;
  }

  const GENRE_ICON = { 'Rock': '🎸', 'Pop': '🎤', 'Hip-Hop/Rap': '🎧', 'Country': '🤠', 'Alternative': '⚡', 'R&B/Soul': '💜', 'Electronic': '🎛️', 'Dance': '🪩', 'Jazz': '🎺', 'Blues': '🎹', 'Metal': '🤘', 'Classical': '🎻', 'Latin': '💃', 'Reggae': '🌴', 'Singer/Songwriter': '🪕', 'Soundtrack': '🎬', 'Christian & Gospel': '🙏' };
  const MOOD_ICON = { 'Chill': '🌊', 'Focus': '🎯', 'Workout': '💪', 'Party': '🎉', 'Road Trip': '🚗', 'Sleep': '🌙', 'Feel Good': '☀️', 'Romance': '❤️', 'Heartbreak': '💔', 'Jam Band': '🌀', '90s Throwback': '📼', 'Acoustic Coffeehouse': '☕', 'Summer': '🏖️', 'Morning': '🌅', 'Late Night': '🌃', 'Dinner Party': '🍷', 'Holiday': '🎄', 'Halloween': '🎃', 'Valentine\'s': '💘', 'St. Patrick\'s Day': '☘️', 'Fourth of July': '🎆', 'New Year\'s Eve': '🥂' };
  // free artwork: a song we already looked up has a YouTube thumbnail; otherwise Apple's search gives a cover, loaded only when the card scrolls into view
  const ytThumb = function (id) { return !id ? '' : SRVimeo.isVimeo(id) ? (vimeoArt[id] || '') : 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg'; };
  const thumbForArtist = function (name) { const p = C.norm(name) + '|'; const k = Object.keys(ytCache).find(function (x) { return x.indexOf(p) === 0; }); return k ? ytThumb(ytCache[k].id) : ''; };
  const artCache = LS.get('artc', {}), artQueue = []; let artBusy = false;
  async function artPump() {
    if (artBusy) return; artBusy = true;
    while (artQueue.length) {
      const el = artQueue.shift(), name = el.dataset.artFor; let url = artCache[name];
      if (url === undefined) {
        try {
          const j = await getJson(ITUNES + '?term=' + enc(name) + '&media=music&entity=song&attribute=artistTerm&limit=1', { timeout: 8000 });
          url = (((j.results || [])[0] || {}).artworkUrl100 || '').replace('100x100', '300x300'); artCache[name] = url; LS.set('artc', artCache);
        } catch (e) { await sleep(5000); continue; }
        await sleep(1300);
      }
      const f = el.querySelector('.dtile, .tile');
      if (url && f) f.outerHTML = f.classList.contains('tile') ? '<span class="tile hasimg"><img class="timg" src="' + esc(url) + '" alt="" loading="lazy"></span>' : '<img class="dimg" src="' + esc(url) + '" alt="" loading="lazy">';
    }
    artBusy = false;
  }
  const artSeen = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { artSeen.unobserve(e.target); artQueue.push(e.target); artPump(); } }); }, { rootMargin: '250px' }) : null;
  function lazyArt(root) { if (artSeen) root.querySelectorAll('[data-art-for]').forEach(function (el) { if (el.querySelector('.dtile, .tile:not(.hasimg)')) artSeen.observe(el); }); }
  artHooks.thumb = thumbForArtist; artHooks.lazy = lazyArt;

  const pickBtn = function (attrs, label, o) {
    o = o || {}; const img = o.thumb || '';
    return '<button class="tb pick" ' + attrs + (o.artFor ? ' data-art-for="' + esc(o.artFor) + '"' : '') + '>' + (img ? '<img class="dimg" src="' + esc(img) + '" alt="" loading="lazy">' : dface(label, o.icon)) + '<b>' + esc(label) + '</b>' + (o.why ? '<small>' + esc(o.why) + '</small>' : '') + '</button>';
  };
  const dayN = function () { return Math.floor(Date.now() / 864e5); };
  const moodIdx = function (n) { return MOODS.findIndex(function (m) { return m.n === n; }); };

  // What fits right now? Each entry: [mood, reason, weight]. Holidays win, then time of day, weekday and season.
  function contextMoods(d) {
    d = d || new Date();
    const mo = d.getMonth() + 1, day = d.getDate(), dow = d.getDay(), h = d.getHours(), out = [];
    const inWin = function (m1, d1, m2, d2) { const a = m1 * 100 + d1, b = m2 * 100 + d2, x = mo * 100 + day; return a <= b ? (x >= a && x <= b) : (x >= a || x <= b); };
    if (inWin(12, 1, 12, 26)) out.push(['Holiday', 'Holiday season', 10]);
    if (inWin(10, 15, 10, 31)) out.push(['Halloween', 'Halloween is coming', 10]);
    if (inWin(2, 1, 2, 14)) out.push(['Valentine\'s', 'Valentine\'s Day', 10]);
    if (inWin(3, 10, 3, 17)) out.push(['St. Patrick\'s Day', 'St. Patrick\'s Day', 10]);
    if (inWin(6, 28, 7, 4)) out.push(['Fourth of July', 'Fourth of July', 10]);
    if (inWin(12, 27, 1, 1)) out.push(['New Year\'s Eve', 'New Year\'s Eve', 10]);
    if (h >= 5 && h < 10) out.push(['Morning', 'Good morning', 6]);
    else if (h >= 10 && h < 16) out.push([dow === 0 || dow === 6 ? 'Road Trip' : 'Focus', dow === 0 || dow === 6 ? 'Weekend afternoon' : 'Workday focus', 5]);
    else if (h >= 16 && h < 21) out.push([dow === 5 || dow === 6 ? 'Party' : 'Dinner Party', dow === 5 || dow === 6 ? (dow === 5 ? 'Friday night' : 'Saturday night') : 'Evening wind-down', 6]);
    else out.push([h >= 21 ? 'Late Night' : 'Sleep', 'Late night', 5]);
    if (dow === 1) out.push(['Workout', 'Monday motivation', 4]);
    if (dow === 5) out.push(['Party', 'It\'s Friday', 5]);
    if (dow === 0) out.push(['Acoustic Coffeehouse', 'Lazy Sunday', 4]);
    if (mo >= 6 && mo <= 8) out.push(['Summer', 'Summer vibes', 3]);
    else if (mo >= 9 && mo <= 11) out.push(['Acoustic Coffeehouse', 'Cozy autumn', 3]);
    else if (mo === 12 || mo <= 2) out.push(['Chill', 'Winter evenings', 3]);
    else out.push(['Feel Good', 'Spring energy', 3]);
    return out;
  }
  // How much you play each artist, with recent plays counting more (half-life two weeks)
  function affinity() {
    const aff = {}, now = Date.now();
    Object.keys(hist).forEach(function (k) { const h = hist[k], key = C.norm(h.a); (aff[key] = aff[key] || { name: h.a, w: 0 }).w += heard(h) * Math.pow(0.5, (now - (h.l || now)) / (14 * 864e5)); });
    stations.forEach(function (s) { Object.values(s.artists).filter(function (a) { return a.seed; }).forEach(function (a) { const key = C.norm(a.name); (aff[key] = aff[key] || { name: a.name, w: 0 }).w += 1.5; }); });
    return aff;
  }
  function renderPicks(groups) {
    const have = {}; stations.forEach(function (s) { have[C.norm(s.name.replace(/ Radio$/, ''))] = 1; });
    const taken = {}, tiles = [], aff = affinity(), seed = dayN() * 24 + Math.floor(new Date().getHours() / 6);   // changes through the day, steady in between
    // 1) artists like the ones you play (up to 3, spread over your top artists)
    let guard = 0;
    while (tiles.length < 3 && guard++ < 30) {
      let added = false;
      groups.forEach(function (g) {
        if (tiles.length >= 3) return;
        const cands = g.names.filter(function (n) { return !have[C.norm(n)] && !taken[C.norm(n)]; });
        if (!cands.length) return;
        const n = cands[(seed + tiles.length) % cands.length]; taken[C.norm(n)] = 1; added = true;
        tiles.push({ attrs: 'data-act="radio" data-name="' + esc(n) + '"', label: n + ' Radio', o: { artFor: n, thumb: thumbForArtist(n), why: 'Because you play ' + g.from } });
      });
      if (!added) break;
    }
    // 2) what fits right now (holiday, time of day, weekday, season), nudged toward moods that match your taste
    const likes = {}; Object.keys(aff).forEach(function (k) { likes[k] = aff[k].w; }); groups.forEach(function (g) { g.names.forEach(function (n) { likes[C.norm(n)] = (likes[C.norm(n)] || 0) + 0.5; }); });
    const taste = function (m) { return m.a.reduce(function (t, n) { return t + (likes[C.norm(n)] ? 1 : 0); }, 0); };
    const used = {};
    contextMoods().map(function (c) { const i = moodIdx(c[0]); return { i: i, why: c[1], score: c[2] + (i >= 0 ? taste(MOODS[i]) * 2 : 0) }; }).filter(function (c) { return c.i >= 0; })
      .sort(function (a, b) { return b.score - a.score; }).forEach(function (c) { if (tiles.length >= 7 || used[c.i]) return; used[c.i] = 1; tiles.push({ attrs: 'data-act="moodgo" data-i="' + c.i + '"', label: MOODS[c.i].n + (MOODS[c.i].songs ? ' Mix' : ' Radio'), o: { artFor: MOODS[c.i].a[0], thumb: artCache[MOODS[c.i].a[0]], icon: MOOD_ICON[MOODS[c.i].n], why: c.why } }); });
    // 3) fill the rest with moods your taste points to (the best match first), then a daily rotation to keep it fresh
    MOODS.map(function (m, i) { return { i: i, t: taste(m) }; }).filter(function (x) { return x.t > 0 && !used[x.i] && !MOODS[x.i].songs; }).sort(function (a, b) { return b.t - a.t; }).forEach(function (x) { if (tiles.length < 9) { used[x.i] = 1; tiles.push({ attrs: 'data-act="moodgo" data-i="' + x.i + '"', label: MOODS[x.i].n + ' Radio', o: { artFor: MOODS[x.i].a[0], thumb: artCache[MOODS[x.i].a[0]], icon: MOOD_ICON[MOODS[x.i].n], why: 'Matches your taste' } }); } });
    for (let i = 0; tiles.length < 9 && i < 60; i++) { const x = (seed * 3 + i) % MOODS.length; if (used[x] || MOODS[x].songs) continue; used[x] = 1; tiles.push({ attrs: 'data-act="moodgo" data-i="' + x + '"', label: MOODS[x].n + ' Radio', o: { artFor: MOODS[x].a[0], thumb: artCache[MOODS[x].a[0]], icon: MOOD_ICON[MOODS[x].n], why: 'Something different' } }); }
    const day = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    $('#dcPicks').innerHTML = '<h2 class="picktitle">' + day + ' picks</h2><div class="pickgrid">' + tiles.slice(0, 9).map(function (t) { return pickBtn(t.attrs, t.label, t.o); }).join('') + '</div>'; lazyArt($('#dcPicks'));
  }

  function renderMine() {
    const box = $('#dcMine'); if (!box) return;
    box.innerHTML = rowHtml('Your stations', '<button class="tb newst" data-act="newstation"><span class="dtile"><svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span><b>New station</b><small>Pick a few artists</small></button>' + stations.slice().sort(function (a, b) { return (b.lastPlayed || b.created || 0) - (a.lastPlayed || a.created || 0); }).map(function (s) {
      const seed = C.seedNames(s)[0] || s.name;
      return tileBtn('data-act="mystation" data-id="' + esc(s.id) + '"', s.name, 'Station', '', { artFor: seed, thumb: thumbForArtist(seed) });
    }).join('')); lazyArt(box);
  }
  let discoverGen = 0, lastGroups = [];
  async function renderDiscover() {
    const box = $('#discover'); if (!box) return;
    const gen = ++discoverGen;
    const ht = homeTab(); document.body.dataset.ht = ht;
    box.innerHTML = '<div class="hometabs" role="tablist"><button role="tab" data-act="hometab" data-t="music"' + (ht === 'music' ? ' class="on" aria-selected="true"' : '') + '>Music</button><button role="tab" data-act="hometab" data-t="pod"' + (ht === 'pod' ? ' class="on" aria-selected="true"' : '') + '>Podcasts</button><button role="tab" data-act="hometab" data-t="concerts"' + (ht === 'concerts' ? ' class="on" aria-selected="true"' : '') + '>Concerts</button></div><div id="homeMusic"' + (ht !== 'music' ? ' hidden' : '') + '><div id="dcResume"></div><div id="dcInbox"></div><div id="dcPicks"></div><div id="dcMine"></div><div id="dcRecent"></div><div id="dcMix"></div><div id="dcMade"></div><div id="dcNew"></div><div id="dcFavs"></div><div id="dcTrend"></div><div id="dcCats"><div id="dcCatRow"></div><div id="dcSMine"></div><div id="dcSNew"></div></div><div id="dcGenres"></div><div id="dcMoods"></div></div><div id="homePod"' + (ht !== 'pod' ? ' hidden' : '') + '><div id="dcPod"></div></div>';
    renderPicks([]); renderMixRow(); renderResume(); renderPodRows(); if (window.SRPartner) SRPartner.render();
    renderMine();
    const mineNames = myArtists().slice(0, 14);
    $('#dcSMine').innerHTML = rowHtml('Your top artists', mineNames.map(function (n) { return tileBtn('data-act="artist" data-name="' + esc(n) + '"', n, 'Artist', '', { artFor: n, thumb: thumbForArtist(n) }); }).join('')); lazyArt($('#dcSMine'));
    renderFavs(); renderNewRow(gen);
    const recent = Object.keys(hist).map(function (k) { return { k: k, h: hist[k] }; }).sort(function (a, b) { return (b.h.l || 0) - (a.h.l || 0); }).slice(0, 40);
    $('#dcRecent').innerHTML = rowHtml('Recently played', recent.map(function (r) { return tileBtn('data-act="song" data-artist="' + esc(r.h.a) + '" data-title="' + esc(r.h.t) + '"', r.h.t, r.h.a, '', { thumb: ytThumb((ytCache[r.k] || {}).id), artFor: r.h.a }); }).join('')); lazyArt($('#dcRecent'));
    const cats = [['genres', 'Genres', 200], ['moods', 'Moods & Activities', 320], ['charts', 'Top Charts', 30]];
    $('#dcCatRow').innerHTML = '<h2>Browse by category</h2><div class="rowscroll">' + cats.map(function (c) { return '<button class="cat" data-act="cat" data-c="' + c[0] + '" style="--h:' + c[2] + '">' + esc(c[1]) + '</button>'; }).join('') + '</div>';
    renderGenreRows();
    const groups = []; lastGroups = groups;
    try {
      const shown = {};
      for (const a of topArtists()) {
        const all = await similarFor(a); if (gen !== discoverGen) return;
        const sims = C.freshRow(shown, a.name, all); if (!sims.length) continue;
        groups.push({ from: a.name, names: sims.map(function (x) { return x.name; }) });
        $('#dcMade').insertAdjacentHTML('beforeend', rowHtml('Because you listen to ' + a.name, sims.map(function (x) { return tileBtn('data-act="artist" data-name="' + esc(x.name) + '" data-mbid="' + esc(x.mbid) + '"', x.name, 'Artist', '', { artFor: x.name, thumb: thumbForArtist(x.name) }); }).join(''))); lazyArt($('#dcMade'));
        renderPicks(groups);
        if (groups.length === 2) break;
      }
    } catch (e) { console.warn('suggestions', e); }
    buildMixes(groups, false);
    try {
      let top = await loadChart(0, 50); if (gen !== discoverGen) return;
      const rot = (Math.floor(Date.now() / (6 * 36e5)) * 7) % Math.max(top.length, 1); top = top.slice(rot).concat(top.slice(0, rot)).slice(0, 30);   // a different slice every 6 hours, so it does not look frozen
      $('#dcTrend').innerHTML = rowHtml('Trending now', top.map(function (t) { return tileBtn('data-act="song" data-artist="' + esc(t.artist) + '" data-title="' + esc(t.title) + '" data-art="' + esc(t.art) + '"', t.title, t.artist, t.art); }).join(''), 'charts');
    } catch (e) { console.warn('trending', e); }
  }


  // ---- Daily Mix and Discover Mix: rebuilt once a day from what you play and what is similar
  const MIXES = { daily: { id: 'pl_daily', name: 'Daily Mix', h: 28, blurb: 'Your favorites, plus a few new ones' }, discover: { id: 'pl_discover', name: 'Discover Mix', h: 268, blurb: 'Songs you have never played' }, artists: { id: 'pl_artists', name: 'Your Artists Mix', h: 338, blurb: 'Your favorite artists, plus ones like them' } };
  const hashStr = function (str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const seededRand = function (seed) { let x = seed || 1; return function () { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; };
  function pickWeighted(items, n, rnd) {   // random picks where heavier items are likelier (no repeats)
    return items.map(function (it) { return { it: it, k: -Math.log(rnd() || 1e-9) / Math.max(it.w, 1e-6) }; }).sort(function (a, b) { return a.k - b.k; }).slice(0, n).map(function (x) { return x.it; });
  }
  async function newSongsFrom(names, perArtist, maxArtists, rnd, keepPlayed) {
    const played = {}; Object.keys(hist).forEach(function (k) { played[k] = 1; });
    const pool = names.slice().sort(function () { return rnd() - 0.5; }).slice(0, maxArtists), cols = [];
    for (let i = 0; i < pool.length; i += 3) {
      const got = await Promise.all(pool.slice(i, i + 3).map(function (n) { return tracksFor({ key: C.norm(n), name: n, mbid: '' }).then(function (tr) { return tr.filter(function (t) { return keepPlayed || !played[C.trackKey(n, t.title)]; }).slice(0, perArtist).map(function (t) { return { artist: n, title: t.title, art: t.art || '' }; }); }).catch(function () { return []; }); }));
      got.forEach(function (g) { if (g.length) cols.push(g); });
    }
    const out = []; for (let r = 0; r < perArtist; r++) cols.forEach(function (c) { if (c[r]) out.push(c[r]); });
    return out;
  }
  function saveMix(spec, tracks, source) {
    const clean = PIO.clean(tracks); if (clean.length < 1 || (!source && clean.length < 5)) return null;
    let l = lists.find(function (x) { return x.id === spec.id; });
    if (l) { l.tracks = clean; l.added = Date.now(); l.name = spec.name; } else { l = { id: spec.id, name: spec.name, source: source || 'Made for you', tracks: clean, added: Date.now() }; lists.unshift(l); }
    saveLists(); return l;
  }
  let buildingMix = false;
  async function buildMixes(groups, force) {
    const day = ptDate(); if (buildingMix || (!force && LS.get('mixDay', '') === day)) return;
    buildingMix = true;
    try {
      const rnd = seededRand(hashStr(day + (Object.keys(hist).length > 0 ? 'h' : 'n')));
      const aff = affinity(), affKeys = {}; Object.keys(aff).forEach(function (k) { affKeys[k] = 1; });
      // familiar songs: what you play, recent plays counting more; before there is any history, songs from your playlists
      const now = Date.now();
      let fam = Object.keys(hist).filter(function (k) { return heard(hist[k]) > 0; }).map(function (k) { const h = hist[k]; return { artist: h.a, title: h.t, w: heard(h) * Math.pow(0.5, (now - (h.l || now)) / (14 * 864e5)) + 0.05 }; });   // songs you only ever skipped are not favorites
      if (fam.length < 12) lists.filter(function (l) { return l.source !== 'Made for you' && !l.pod && !l.show; }).slice(0, 4).forEach(function (l) { l.tracks.slice(0, 60).forEach(function (t) { fam.push({ artist: t.artist, title: t.title, w: 0.3 }); }); });
      // new songs: top songs from artists similar to your favorites
      const sim = []; groups.forEach(function (g) { g.names.forEach(function (n) { if (!affKeys[C.norm(n)] && sim.indexOf(n) < 0) sim.push(n); }); });
      const fresh = sim.length ? await newSongsFrom(sim, 3, 12, rnd) : [];
      const discover = fresh.slice(0, 30);
      const daily = pickWeighted(fam, 20, rnd).map(function (f) { return { artist: f.artist, title: f.title }; });
      const newBits = fresh.slice(0, 10); const mixed = [];
      for (let i = 0; i < daily.length || i < newBits.length; i++) { if (daily[i * 2]) mixed.push(daily[i * 2]); if (daily[i * 2 + 1]) mixed.push(daily[i * 2 + 1]); if (newBits[i]) mixed.push(newBits[i]); }
      const dailyOut = saveMix(MIXES.daily, mixed.length ? mixed : daily.concat(newBits)); const discOut = saveMix(MIXES.discover, discover);
      if (dailyOut || discOut) LS.set('mixDay', day);
    } catch (e) { console.warn('mixes', e); }
    finally { buildingMix = false; renderMixRow(); }
  }
  // "Your Artists Mix": songs from your favorite artists woven with a few from artists like them. Rebuilt once a day (or when your follows change).
  async function buildArtistsMix() {
    if (!favs.length) return null;
    const day = ptDate(), stamp = LS.get('artistsMix', null), have = lists.find(function (x) { return x.id === MIXES.artists.id; });
    if (have && stamp && stamp.day === day && stamp.n === favs.length) return have;
    const rnd = seededRand(hashStr(day + 'artists' + favs.length)), names = favs.map(function (f) { return f.name; }), own = await newSongsFrom(names, 3, 10, rnd, true), sims = [];
    for (const n of names.slice().sort(function () { return rnd() - 0.5; }).slice(0, 3)) {
      try { (await similarFor({ name: n, mbid: '' })).forEach(function (x) { if (!names.some(function (m) { return C.norm(m) === C.norm(x.name); }) && sims.indexOf(x.name) < 0) sims.push(x.name); }); } catch (e) { /* similar artists are a bonus */ }
    }
    const fresh = sims.length ? await newSongsFrom(sims, 2, 6, rnd) : [], mixed = [];
    for (let i = 0; i < own.length || i < fresh.length; i++) { if (own[i * 2]) mixed.push(own[i * 2]); if (own[i * 2 + 1]) mixed.push(own[i * 2 + 1]); if (fresh[i]) mixed.push(fresh[i]); }
    const l = saveMix(MIXES.artists, mixed); if (l) LS.set('artistsMix', { day: day, n: favs.length });
    renderMixRow(); return l;
  }
  async function shuffleFavorites() {
    if (!favs.length) { toast('Follow an artist first.'); return; }
    toast('Mixing your favorite artists…', 5000);
    const tracks = await newSongsFrom(favs.map(function (f) { return f.name; }), 4, 14, seededRand((Date.now() % 1e9) + 1), true);
    if (!tracks.length) { toast('I could not find songs for your artists right now. Try again in a minute.', 6000); return; }
    openList({ id: 'tmp_favshuf', name: 'My favorite artists', source: 'Mix', tracks: tracks }, true);
  }
  function renderMixRow() {
    const el = $('#dcMix'); if (!el) return;
    const card = function (k, spec) {
      const l = lists.find(function (x) { return x.id === spec.id; });
      const arts = [];   // four covers from the mix make its picture; a plain color tile until there are four
      ((l && l.tracks) || []).forEach(function (t) { const u = arts.length < 4 && (t.art || ytThumb((ytCache[C.trackKey(t.artist, t.title)] || {}).id) || artCache[t.artist] || thumbForArtist(t.artist)); if (u && arts.indexOf(u) < 0) arts.push(u); });
      const face = arts.length === 4 ? '<span class="dimg mixart">' + arts.map(function (u) { return '<img src="' + esc(u) + '" alt="" loading="lazy">'; }).join('') + '</span>' : '<span class="dtile" style="--h:' + spec.h + '"><b class="ico">' + NOTE + '</b></span>';
      return '<button class="tb mix" data-act="mix" data-k="' + k + '">' + face + '<b>' + esc(spec.name) + '</b><small>' + (l ? l.tracks.length + ' songs · fresh today' : spec.blurb) + '</small></button>';
    };
    let html = card('daily', MIXES.daily) + card('discover', MIXES.discover) + (favs.length ? card('artists', MIXES.artists) : '');
    if (window.renderBlendCard) html += window.renderBlendCard(card);
    html += '<button class="tb mix" data-act="charts"><span class="dtile" style="--h:28"><b class="ico">📈</b></span><b>Top Charts</b><small>What everyone is playing</small></button>';
    el.innerHTML = '<h2>On your wavelength</h2><div class="rowscroll">' + html + '</div>';
  }
  async function playMix(k) {
    if (k === 'blend') {
      let bl = lists.find(function (x) { return x.id === 'pl_blend'; });
      if (!bl && window.SRPartner) { toast('Building your Blend…', 5000); bl = await SRPartner.buildBlend(true); }
      if (!bl) { toast('The Blend is not ready yet. It needs both of you linked and a few songs played by each.', 7000); return; }
      openPlaylistPage(bl); return;
    }
    if (k === 'artists') {
      toast('Mixing your artists… this takes a few seconds.', 6000);
      const am = await buildArtistsMix(); if (!am) { toast('Follow a few artists first, then I can mix them.', 6000); return; }
      openPlaylistPage(am); return;
    }
    const spec = MIXES[k]; if (!spec) return;
    let l = lists.find(function (x) { return x.id === spec.id; });
    if (!l) { toast('Building your ' + spec.name + '… this takes a few seconds.', 6000); await buildMixes(lastGroups, true); l = lists.find(function (x) { return x.id === spec.id; }); }
    if (!l) { toast('I need a little more listening history or a playlist to build that. Play a few songs first.', 7000); return; }
    openPlaylistPage(l);
  }

  async function startArtist(name, mbid) {
    toast('Starting ' + name + ' Radio…');
    try {
      const m = mbid ? { name: name, mbid: mbid } : await artistToMb(name);
      if (!m) { toast('I could not find “' + name + '” in the artist directory.'); return; }
      await startNewStation(m);
    } catch (e) { toast('The artist directory is busy. Try again in a moment.'); }
  }
  async function startMood(m) {
    if (!m.songs && !m.pool) { const songs = moodSongs(m.n); if (songs.length) return seededRadio(m.n, songs); if (m.a) return startSeeded(m.n, m.a); return; }
    if (!m.songs) return startSeeded(m.n, m.a, m.pool);
    toast('Building your ' + m.n + ' mix…', 5000);
    const l = upsertList({ name: m.n + ' Mix', source: 'Made for you', tracks: m.songs }, true);
    if (l) await openList(l, false);
  }
  async function startSeeded(title, names, pool) {
    toast('Starting ' + title + ' Radio…', 6000);
    if (pool) {   // a hand-picked list: these artists only, no growing into "similar" ones
      let s = C.newStation({ name: names[0] }); s.pool = true;
      names.slice(1).forEach(function (n) { C.addSeed(s, { name: n }); });
      C.addSimilar(s, C.norm(names[0]), pool.map(function (n) { return { name: n, match: 0.7 }; }), 1);
      Object.values(s.artists).forEach(function (a) { a.expanded = true; });
      s.name = title + ' Radio'; s = adopt(s);
      return openStation(s);
    }
    const found = [];
    for (const n of names) {
      try { const m = await artistToMb(n); if (m) found.push(m); } catch (e) { if (!found.length) { toast('The artist directory is busy. Try again in a moment.'); return; } break; }
      if (found.length >= 3) break;
    }
    if (!found.length) { toast('I could not match those artists. Try another.'); return; }
    let s = C.newStation({ name: found[0].name, mbid: found[0].mbid });
    found.slice(1).forEach(function (m) { C.addSeed(s, { name: m.name, mbid: m.mbid }); });
    s.name = title + ' Radio';
    s = adopt(s);
    await openStation(s);
  }

  let browseMakeFn = null, plPage = null;
  let browseStart = null, browseTracks = null, browseKey = '', genreTrail = [], chartState = { i: 0, gid: 0 };
  function showBrowse(title, sub, startLabel) {
    $('#viewHome').hidden = true; $('#viewPlayer').hidden = true; $('#viewArtist').hidden = true; $('#viewBrowse').hidden = false;
    $('#brTitle').textContent = title; $('#brSub').textContent = sub; $('#brStart').textContent = startLabel; $('#brStart').parentElement.hidden = false; $('#brMake').hidden = false; $('#brGrid').innerHTML = ''; $('#brGrid').className = 'dgrid'; $('#brMake').textContent = 'Save playlist'; browseMakeFn = null; plPage = null; $('#brChips').innerHTML = ''; $('#brCrumb').textContent = ''; $('#plTools').innerHTML = '';
    window.scrollTo(0, 0);
  }
  // ---- rank sub-genres: ones you open or play from, then ones whose top songs are by artists you like
  const gvis = LS.get('gvis', {}), gscore = LS.get('gscore', {});
  function bumpGenre(id, w) { if (!id) return; const g = gvis[id] || { n: 0, l: 0 }; g.n += w; g.l = Date.now(); gvis[id] = g; LS.set('gvis', gvis); }
  const visScore = function (id) { const g = gvis[id]; return g ? g.n * Math.pow(0.5, (Date.now() - g.l) / (21 * 864e5)) : 0; };
  const kidScore = function (id) { return visScore(id) * 2 + ((gscore[id] || {}).s || 0); };
  function rankedChips(kids, trail) {
    const up = trail.length > 1 ? [{ label: '‹ ' + trail[trail.length - 2].name, attrs: 'data-ck="up"' }] : [];
    const sorted = kids.slice().sort(function (a, b) { return kidScore(b.id) - kidScore(a.id) || a.name.localeCompare(b.name); });
    return up.concat(sorted.map(function (k) { return { label: (kidScore(k.id) >= 2 ? '★ ' : '') + k.name, attrs: 'data-ck="genre" data-gid="' + k.id + '" data-name="' + esc(k.name) + '"' }; }));
  }
  async function scoreKids(kids, key, redraw) {
    const aff = affinity(), sim = {}; lastGroups.forEach(function (g) { g.names.forEach(function (n) { sim[C.norm(n)] = 1; }); });
    let done = 0;
    for (const k of kids) {
      if (browseKey !== key) return;
      const c = gscore[k.id]; if (c && Date.now() - c.t < 7 * 864e5) continue;
      try {
        const top = await loadChart(k.id, 30); let sc = 0;
        top.forEach(function (t) { String(t.artist).split(/\s*(?:,|&|\band\b|\bfeat\.?|\bft\.?|\bwith\b)\s*/i).forEach(function (part) { const n = C.norm(part); if (aff[n]) sc += 2 + Math.min(3, aff[n].w); else if (sim[n]) sc += 1; }); });
        gscore[k.id] = { s: sc, t: Date.now() };
      } catch (e) { break; }
      LS.set('gscore', gscore); if (++done % 6 === 0 && browseKey === key) redraw();
      await sleep(900);
    }
    if (done && browseKey === key) redraw();
  }
  function renderChips(rows) {
    $('#brChips').innerHTML = rows.filter(function (r) { return r.length; }).map(function (row) {
      return '<div class="chiprow">' + row.map(function (c) { return '<button class="chip' + (c.on ? ' on' : '') + '" data-act="chip" ' + c.attrs + '>' + esc(c.label) + '</button>'; }).join('') + '</div>';
    }).join('');
  }
  // Apple's own genre tree: Rock > Jam Bands, Hard Rock, ... each with its own top-songs chart
  async function genreKids(id) {
    const k = 'gk' + id, hit = dcGet(k, 30 * 864e5); if (hit) return hit;
    const j = await getJson('https://itunes.apple.com/WebObjects/MZStoreServices.woa/ws/genres?id=' + id, { timeout: 10000 });
    const node = j[String(id)] || {}, sub = node.subgenres || {};
    const kids = Object.keys(sub).map(function (x) { return { id: Number(x), name: sub[x].name }; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    if (kids.length) dcSet(k, kids);
    return kids;
  }
  // plays exactly the songs on the page, in order, without saving anything
  const playShown = function (name) { if (browseTracks && browseTracks.length) openList({ id: 'tmp_page', name: name, source: 'Top songs', tracks: browseTracks }, false); };
  async function openGenre(gid, name, trail) {
    gid = Number(gid) || 0; if (!gid) { openCharts(); return; }
    trail = trail || [{ id: gid, name: name }]; genreTrail = trail;
    pushView('browse', 'g' + gid, function () { openGenre(gid, name, trail); });
    browseKey = 'g' + gid; showBrowse(name, 'Loading the top songs…', '▶ Play all'); browseStart = null; browseTracks = null;
    $('#brCrumb').textContent = trail.length > 1 ? trail.map(function (t) { return t.name; }).join(' › ') : '';
    bumpGenre(gid, 1);
    genreKids(gid).then(function (kids) {
      if (browseKey !== 'g' + gid) return;
      const draw = function () { if (browseKey === 'g' + gid) renderChips([rankedChips(kids, trail)]); };
      draw(); scoreKids(kids, 'g' + gid, draw);
    }).catch(function () { /* chips are a bonus */ });
    try {
      const top = await loadChart(gid, 30); if (browseKey !== 'g' + gid) return;
      if (!top.length) { $('#brSub').textContent = 'Apple has no chart for this one yet. Try another sub-genre above.'; }
      else $('#brSub').textContent = 'Top songs right now. Tap one to play it, or pick a sub-genre above.';
      $('#brGrid').className = 'slist stlist';
      $('#brGrid').innerHTML = top.map(function (t) { return '<button class="srow" data-act="song" data-artist="' + esc(t.artist) + '" data-title="' + esc(t.title) + '" data-art="' + esc(t.art) + '">' + (t.art ? '<img src="' + esc(t.art) + '" alt="" loading="lazy">' : dface(t.title)) + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.artist) + '</small></span></button>'; }).join('');
      const artists = []; top.forEach(function (t) { if (artists.indexOf(t.artist) < 0) artists.push(t.artist); });
      browseTracks = top.map(function (t) { return { artist: t.artist, title: t.title, art: t.art }; });
      browseStart = function () { bumpGenre(gid, 3); playShown(name); };
      $('#brStart').parentElement.hidden = !top.length;
    } catch (e) { $('#brSub').textContent = 'Could not load the list right now. Check your connection and go back to try again.'; }
  }
  // Charts: switch between song/album charts and other countries, and filter by genre
  const CHART_TYPES = [['Top Songs', 'us', 'topsongs'], ['Top Albums', 'us', 'topalbums'], ['UK', 'gb', 'topsongs'], ['Canada', 'ca', 'topsongs'], ['Australia', 'au', 'topsongs'], ['Japan', 'jp', 'topsongs'], ['Germany', 'de', 'topsongs'], ['France', 'fr', 'topsongs'], ['Brazil', 'br', 'topsongs'], ['Mexico', 'mx', 'topsongs']];
  // ------------------------------------------------------------------ YouTube Charts (snapshots of charts.youtube.com, saved in charts-yt.json)
  // {updated, d:{'TopSongs/weekly/20261217': [[rank, trend (0 same, 1 up, 2 down, 3 new), change, title, artists, lastWeek, weeksOrDays, views, videoId]]}}
  var ytc = null, ytcSt = null, ytcRows = [];
  const YTC = {
    TrendingVideos: { n: 'Trending', sub: 'Music gaining the most buzz on YouTube.', i: '🔥', per: ['daily', 'weekly'] },
    TopVideos: { n: 'Music Videos', sub: 'The most watched music videos on YouTube.', i: '🎬', per: ['daily', 'weekly'] },
    TopSongs: { n: 'Songs', sub: 'The most popular songs on YouTube this week.', i: '🎵', per: ['weekly'] },
    TopArtists: { n: 'Artists', sub: 'The most popular artists on YouTube this week.', i: '🎤', per: ['weekly'] }
  };
  function ytcTiles() {
    return '<h3 class="sglabel">From YouTube Charts</h3><div class="rowscroll">' + Object.keys(YTC).map(function (k) { return tileBtn('data-act="ytchart" data-id="' + k + '"', YTC[k].n, 'YouTube Charts', '', { icon: YTC[k].i }); }).join('') + '</div>';
  }
  function ytcDates(id, per) { return Object.keys(ytc.d).filter(function (k) { return k.indexOf(id + '/' + per + '/') === 0; }).map(function (k) { return k.split('/')[2]; }).sort().reverse(); }
  function ytcDay(s) { return new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))); }
  function ytcLabel(s, per) {
    const e = ytcDay(s), f = function (d, o) { return d.toLocaleDateString('en-US', o); };
    if (per === 'daily') return f(e, { month: 'short', day: 'numeric', year: 'numeric' });
    const b = new Date(e.getTime() - 6 * 864e5);   // a week ends on the date shown, and starts six days before
    return f(b, { month: 'short', day: 'numeric' }) + ' – ' + (b.getMonth() === e.getMonth() ? e.getDate() : f(e, { month: 'short', day: 'numeric' })) + ', ' + e.getFullYear();
  }
  async function openYtChart(id) {
    const c = YTC[id]; if (!c) return;
    pushView('browse', 'yt' + id, function () { openYtChart(id); });
    browseKey = 'yt' + id; showBrowse(c.n + ' · YouTube Charts', 'Loading…', ''); browseTracks = null; browseStart = null; $('#brStart').parentElement.hidden = true; $('#brGrid').className = 'slist';
    if (!ytc) { try { ytc = await (await fetch('charts-yt.json?v=202')).json(); } catch (e) { if (browseKey === 'yt' + id) $('#brSub').textContent = 'Could not load the charts right now. Go back and try again.'; return; } }
    if (browseKey !== 'yt' + id) return;
    const per = c.per[0];
    ytcSt = { id: id, per: per, date: (ytcDates(id, per)[0] || ''), sort: 'pop' };
    renderYtChart();
  }
  function ytcRowsFor() {
    const s = ytcSt, data = ytc.d[s.id + '/' + s.per + '/' + s.date]; if (!data) return [];
    let rows = data.map(function (r) {
      const last = /^\d+$/.test(r[5] || '') ? Number(r[5]) : NaN;
      return { rank: r[0], tr: r[1], delta: r[2], title: r[3], artist: r[4], last: last, count: r[6] || '', views: r[7] || '', vid: r[8] || '' };
    });
    if (s.sort === 'move') rows = rows.filter(function (r) { return isFinite(r.last) && r.last > r.rank; }).sort(function (a, b) { return (b.last - b.rank) - (a.last - a.rank) || a.rank - b.rank; });
    else if (s.sort === 'debut') rows = rows.filter(function (r) { return !isFinite(r.last); }).sort(function (a, b) { return a.rank - b.rank; });
    return rows;
  }
  function renderYtChart() {
    const s = ytcSt, c = YTC[s.id], dates = ytcDates(s.id, s.per);
    $('#brTitle').textContent = c.n + ' · YouTube Charts';
    $('#brSub').textContent = (s.per === 'daily' ? 'Daily' : 'Weekly') + ' · ' + ytcLabel(s.date, s.per) + '. Charts from charts.youtube.com, saved ' + (ytc.updated || '') + '.';
    const sel = function (name, opts, cur) { return '<select class="ycsel" data-yc="' + name + '" aria-label="' + name + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; };
    $('#brChips').innerHTML = '<div class="ycbar">' +
      (c.per.length > 1 ? '<div class="seg" role="group" aria-label="Period">' + c.per.map(function (p) { return '<button type="button" data-act="ycper" data-p="' + p + '"' + (s.per === p ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + (p === 'daily' ? 'Daily' : 'Weekly') + '</button>'; }).join('') + '</div>' : '') +
      sel('date', dates.map(function (d) { return [d, ytcLabel(d, s.per)]; }), s.date) + sel('sort', [['pop', 'Most popular'], ['move', 'Biggest movers'], ['debut', 'Highest debut']], s.sort) + '</div>';
    ytcRows = ytcRowsFor();
    const isArt = s.id === 'TopArtists', wk = s.per === 'daily' ? 'days' : 'wks';
    $('#brGrid').innerHTML = ytcRows.length ? ytcRows.map(function (r, i) {
      const tr = r.tr === 1 ? '<i class="yctr up">▲' + esc(r.delta) + '</i>' : r.tr === 2 ? '<i class="yctr down">▼' + esc(r.delta) + '</i>' : (r.tr === 3 || !isFinite(r.last)) ? '<i class="yctr new">NEW</i>' : '<i class="yctr">●</i>';
      const art = r.vid ? '<img src="https://i.ytimg.com/vi/' + esc(r.vid) + '/mqdefault.jpg" alt="" loading="lazy">' : dface(r.title);
      const first = String(r.artist || r.title).split(', ')[0];
      const sub = [isArt ? '' : r.artist, r.views ? r.views + ' views' : '', r.count && r.count !== '0' ? r.count + ' ' + wk : ''].filter(Boolean).join(' · ');
      return '<button class="srow ycrow" data-act="' + (isArt ? 'artist' : 'ycplay') + '" data-i="' + i + '" data-name="' + esc(r.title) + '" data-art-for="' + esc(first) + '"><b class="num">' + r.rank + '</b>' + tr + art + '<span><b>' + esc(r.title) + '</b><small>' + esc(sub) + '</small></span><i class="pl">&#9654;</i></button>';
    }).join('') : '<p class="hint">' + (s.sort === 'debut' ? 'No new entries in this one.' : s.sort === 'move' ? 'No climbers in this one.' : 'Nothing saved for this date.') + '</p>';
    lazyArt($('#brGrid'));
  }
  function ycPlay(i) {
    const s = ytcSt, c = YTC[s.id], rows = ytcRows; if (!rows[i]) return;
    openList({ id: 'tmp_yc_' + s.id, name: c.n + ' · YouTube Charts', source: 'YouTube Charts', tracks: rows.map(function (r) { const t = { artist: r.artist, title: r.title, art: r.vid ? 'https://i.ytimg.com/vi/' + r.vid + '/mqdefault.jpg' : '' }; if (r.vid) t.vid = r.vid; return t; }) }, false, i);
  }
  $('#brChips').addEventListener('change', function (e) {
    const k = e.target.dataset && e.target.dataset.yc; if (!k || !ytcSt) return;
    if (k === 'date') ytcSt.date = e.target.value; else if (k === 'sort') ytcSt.sort = e.target.value;
    renderYtChart();
  });
  function openCharts() { chartState = { i: 0, gid: 0 }; pushView('browse', 'charts', function () { openCharts(); }); renderCharts(); }
  async function renderCharts() {
    const st = chartState, ct = CHART_TYPES[st.i], g = GENRES.find(function (x) { return x[1] === st.gid; }), key = 'c' + st.i + '_' + st.gid + '_' + Date.now();
    browseKey = key; browseStart = null; browseTracks = null;
    showBrowse('Top Charts', 'Loading…', '▶ Play all');
    $('#brCrumb').textContent = ct[0] + (g ? ' › ' + g[0] : '');
    renderChips([
      CHART_TYPES.map(function (c, i) { return { label: c[0], on: i === st.i, attrs: 'data-ck="chart" data-i="' + i + '"' }; }),
      [{ label: 'All genres', on: !st.gid, attrs: 'data-ck="cgenre" data-gid="0"' }].concat(GENRES.map(function (x) { return { label: x[0], on: x[1] === st.gid, attrs: 'data-ck="cgenre" data-gid="' + x[1] + '"' }; }))
    ]);
    $('#brChips').insertAdjacentHTML('afterbegin', ytcTiles());
    try {
      const rows = await loadChart(st.gid, 30, { cc: ct[1], kind: ct[2] }); if (browseKey !== key) return;
      const albums = ct[2] === 'topalbums';
      $('#brSub').textContent = rows.length ? (albums ? 'Top albums right now. Tap one to play it.' : 'Top songs right now. Tap one to play it.') : 'No chart for this combination. Try another genre above.';
      $('#brGrid').innerHTML = rows.map(function (t) {
        return albums ? tileBtn('data-act="album" data-cid="' + esc(t.cid) + '" data-name="' + esc(t.title) + '" data-artist="' + esc(t.artist) + '"', t.title, t.artist, t.art)
          : tileBtn('data-act="song" data-artist="' + esc(t.artist) + '" data-title="' + esc(t.title) + '" data-art="' + esc(t.art) + '"', t.title, t.artist, t.art);
      }).join('');
      if (!albums) browseTracks = rows.map(function (t) { return { artist: t.artist, title: t.title, art: t.art }; });
      $('#brStart').parentElement.hidden = !browseTracks || !rows.length;   // an album chart is just albums to tap
      browseStart = function () { playShown('Top Charts'); };
    } catch (e) { if (browseKey === key) $('#brSub').textContent = 'Could not load that chart right now. Try another one above.'; }
  }
  // a Pandora genre or mood opens as a page of its stations; a station then opens as a song list
  function openPandoraCat(l, c) {
    pushView('browse', 'pc' + l.id, function () { openPandoraCat(l, c); });
    browseKey = 'pc' + l.id; showBrowse(panName(l), c.s.length + ' Pandora stations. Tap one to see its songs, or play everything here.', '▶ Play all'); browseTracks = null;
    browseStart = function () { openList(l, false); }; browseMakeFn = function () { openList(l, true); }; $('#brMake').textContent = 'Shuffle';
    showStations(c.s);
  }
  // A playlist opens as a page listing every song; tap one to start the playlist from there
  function openPlaylistPage(l, all) {
    pushView('browse', 'pl' + l.id, function () { openPlaylistPage(l); });
    if (lists.indexOf(l) >= 0) { l.touched = Date.now(); LS.set('lists', lists); }
    browseKey = 'pl' + l.id; showBrowse(l.name, '', '▶ Play'); browseTracks = null;
    plPage = l; plAll = !!all;
    browseStart = function () { const p = plPage || l; if (!p.tracks.length) { toast('Add some songs first.'); return; } if (p.station) seededRadio(p.name.trim(), shuffled(p.tracks.length).map(function (i) { return p.tracks[i]; }), p.artists); else openList(p, false); };
    browseMakeFn = function () { const p = plPage || l; if (!p.tracks.length) { toast('Add some songs first.'); return; } openList(p, true); };
    $('#brMake').textContent = 'Shuffle'; $('#brGrid').className = l.station ? 'slist stlist' : 'slist';   // station songs sit side by side on a wide screen
    if (l.artists && l.artists.length) $('#brChips').innerHTML = '<h3 class="sglabel">Artists on this station</h3><div class="rowscroll">' + l.artists.map(function (a) { return tileBtn('data-act="artist" data-name="' + esc(a) + '"', a, 'Artist', '', { artFor: a, thumb: thumbForArtist(a) }); }).join('') + '</div>'; lazyArt($('#brChips'));
    if (l.builtin) $('#plTools').innerHTML = '<div class="btnrow"><button type="button" data-pt="keep">Keep a copy</button>' + (l.station ? '' : '<button type="button" data-pt="radio">Start a radio</button>') + '</div>';
    if (l.mine) $('#plTools').innerHTML = '<div class="btnrow"><button type="button" data-pt="add" class="primary">+ Add songs</button><button type="button" data-pt="rename">Rename</button><button type="button" data-pt="del">Delete</button></div><div id="plSearch" class="plsearch" hidden><input id="plQ" type="text" placeholder="Search for a song or artist to add" autocomplete="off" spellcheck="false"><div id="plRes" class="slist"></div></div>';
    if (l.pod || l.show) $('#plTools').innerHTML = '<div class="btnrow"><button type="button" data-pt="rename">Rename</button><button type="button" data-pt="del">Delete</button></div>';
    renderPlaylistRows(l);
    if (l.info) loadAlbumBio(l);
  }
  var plAll = false, plResults = [], plQTimer = null;
  function renderPlaylistRows(l) {
    $('#brSub').textContent = l.tracks.length + ' songs · ' + (l.source || 'Playlist') + (l.tracks.length ? '. Tap any song to start from there.' : l.mine ? '. Nothing here yet. Tap “+ Add songs”, or use “Add to playlist” on a playing song.' : '.');
    const max = plAll ? l.tracks.length : 150;
    $('#brGrid').innerHTML = l.tracks.slice(0, max).map(function (t, i) {
      const id = (ytCache[C.trackKey(t.artist, t.title)] || {}).id, art = t.art || ytThumb(id);
      const row = '<button class="srow" data-act="plsong" data-i="' + i + '"><b class="num">' + (i + 1) + '</b>' + (art ? '<img src="' + esc(art) + '" alt="" loading="lazy">' : dface(t.title)) + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.artist) + '</small></span><i class="pl">&#9654;</i></button>';
      return l.mine ? '<div class="rqrow">' + row + '<button type="button" class="del" data-act="plrm" data-i="' + i + '" aria-label="Remove from playlist">&times;</button></div>' : row;
    }).join('') + (l.tracks.length > max ? '<button class="more" data-act="plmore">Show all ' + l.tracks.length + ' songs</button>' : '') + albumInfoHtml(l);
  }
  function albumInfoHtml(l) {
    const i = l.info; if (!i) return '';
    const row = function (k, v) { return v ? '<div><b>' + k + '</b> ' + esc(v) + '</div>' : ''; };
    return '<div class="albinfo"><h3>About this album</h3><div id="albBio" class="wpbox">' + (i.bio ? wpHtml(i.bio) : '') + '</div>' + row('Artist', i.artist) + row('Released', i.released + (i.age ? ' (' + i.age + ')' : '')) + row('Genre', i.genre) + row('Songs', i.n ? String(i.n) : '') + row('Length', i.length) + row('Discs', i.discs > 1 ? String(i.discs) : '') + row('Longest', i.longest) + row('Shortest', i.shortest) + row('Label', i.label) + (i.explicit ? row('Rating', 'Explicit') : '') +
      '<button type="button" class="plain" data-act="artist" data-name="' + esc(i.artist) + '" style="margin-top:8px">More from ' + esc(i.artist) + '</button></div>';
  }
  // a list row, not a tile: the lead artist's picture and the artist names tell stations apart
  function stationRow(id) {
    const s = panStn.st[id], a = (s.a || [])[0], img = a ? artCache[a] || thumbForArtist(a) : '';
    return '<button class="srow" data-act="pstation" data-id="' + esc(id) + '"' + (a ? ' data-art-for="' + esc(a) + '"' : '') + '>' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : dface(s.n.trim())) + '<span><b>' + esc(s.n.trim()) + '</b><small>' + esc((s.a || []).slice(0, 3).join(', ') || s.t.length + ' songs') + '</small></span></button>';
  }
  function showStations(ids) { $('#brGrid').className = 'slist stlist'; $('#brGrid').innerHTML = ids.filter(function (id) { return panStn.st[id]; }).map(stationRow).join(''); lazyArt($('#brGrid')); }
  function openMood(name) {
    pushView('browse', 'm' + name, function () { openMood(name); });
    const m = MOODS[moodIdx(name)], ids = moodStationIds(name);
    browseKey = 'm' + name; showBrowse(name, ids.length ? 'Pick a station, or play the whole mood.' : 'A mix of artists. Tap one for just their radio, or play them all.', '▶ Play ' + name + ' radio');
    browseTracks = m && m.songs ? m.songs.slice() : ids.length ? moodSongs(name) : null;
    if (ids.length) showStations(ids);
    else { $('#brGrid').innerHTML = (m ? m.a : []).map(function (a) { return tileBtn('data-act="artist" data-name="' + esc(a) + '"', a, 'Artist', '', { artFor: a, thumb: thumbForArtist(a) }); }).join(''); lazyArt($('#brGrid')); }
    browseStart = function () { startMood(m || { n: name }); };
  }
  // ------------------------------------------------------------------ podcasts (Home, under Trending now)
  // podcasts.json: {genres:[{id,n,i}] most popular first, shows:[{id: YouTube channel id, n, g:[genre ids], img, d}] most popular first}
  // Episodes come from the show's uploads playlist: 2 look-ups of 1 quota unit each (a song search costs 100), remembered for 3 hours.
  var pods = null, podPage = null;
  const YT_API = 'https://www.googleapis.com/youtube/v3/';
  function podHist() { return LS.get('podHist', {}); }
  function podTouch(show, w) {
    const h = podHist(), o = h[show.id] || { n: 0, l: 0 }; o.n += w; o.l = Date.now(); h[show.id] = o; LS.set('podHist', h);
    const gh = LS.get('podGen', {}); (show.g || []).forEach(function (g) { gh[g] = (gh[g] || 0) + w; }); LS.set('podGen', gh);
  }
  function podGenreList() {   // most popular first; the ones you open climb
    const gh = LS.get('podGen', {}), n = pods.genres.length;
    return pods.genres.map(function (g, i) { return { g: g, s: (n - i) + 4 * (gh[g.id] || 0) }; }).sort(function (a, b) { return b.s - a.s; }).map(function (x) { return x.g; });
  }
  function podTile(s) {
    const g = pods.genres.find(function (x) { return x.id === (s.g || [])[0]; });
    return tileBtn('data-act="pod" data-id="' + esc(s.id) + '"', s.n, g ? g.n : 'Podcast', s.img || '', { icon: '🎙️' });
  }
  var podNewHtml = '', podNewEps = {};
  // Newest episodes for the "New episodes" cards: one small page of uploads (2 quota units), remembered for 3 hours.
  async function podLatest(show) {
    const ck = 'podl_' + show.id, hit = await idb.get(ck); if (hit && Date.now() - hit.t < 3 * 36e5) return hit.eps;
    if (!settings.ytKey) return [];
    bumpUsage('pod');
    const pl = await getJson(YT_API + 'playlistItems?part=snippet&maxResults=10&playlistId=UU' + show.id.slice(2) + '&key=' + enc(settings.ytKey), { timeout: 12000 });
    const items = (pl.items || []).filter(function (i) { return i.snippet && i.snippet.resourceId && i.snippet.title !== 'Private video' && i.snippet.title !== 'Deleted video'; });
    let eps = [];
    if (items.length) {
      bumpUsage('pod');
      const vj = await getJson(YT_API + 'videos?part=contentDetails&id=' + items.map(function (i) { return i.snippet.resourceId.videoId; }).join(',') + '&key=' + enc(settings.ytKey), { timeout: 12000 });
      const dur = {}; (vj.items || []).forEach(function (v) { dur[v.id] = isoSecs(v.contentDetails && v.contentDetails.duration); });
      items.forEach(function (i) {
        const id = i.snippet.resourceId.videoId, sec = dur[id] || 0; if (sec && sec < 600) return;   // skip clips and shorts
        eps.push({ id: id, title: decodeEntities(i.snippet.title), desc: String(i.snippet.description || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 1200), date: i.snippet.publishedAt || '', sec: sec });
      });
    }
    idb.set(ck, { t: Date.now(), eps: eps }); return eps;
  }
  async function renderPodNew() {      // Spotify-style cards: the newest episode of the shows you open (or the top shows)
    const box = $('#podNew'); if (!box || !pods || !settings.ytKey) return;
    const h = podHist(), mine = Object.keys(h).sort(function (a, b) { return h[b].l - h[a].l; }).map(function (id) { return pods.shows.find(function (s) { return s.id === id; }); }).filter(Boolean);
    const picks = mine.concat(pods.shows.filter(function (s) { return !h[s.id]; })).slice(0, 4);
    const got = await Promise.all(picks.map(function (s) { return podLatest(s).then(function (eps) { return { s: s, eps: eps }; }, function () { return { s: s, eps: [] }; }); }));
    const cards = got.filter(function (x) { return x.eps.length; }).map(function (x) {
      podNewEps[x.s.id] = x.eps; const e = x.eps[0];
      const d = e.date ? new Date(e.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
      return '<button class="epcard" style="--h:' + hue(x.s.n) + '" data-act="podnew" data-id="' + esc(x.s.id) + '"><img src="' + esc(x.s.img || 'https://i.ytimg.com/vi/' + e.id + '/mqdefault.jpg') + '" alt="" loading="lazy"><span><small>' + esc(x.s.n) + '</small><b>' + esc(e.title) + '</b><small>' + esc([d, e.sec ? podDur(e.sec) : ''].filter(Boolean).join(' · ')) + '</small>' + (e.desc ? '<em>' + esc(e.desc) + '</em>' : '') + '</span><i class="pl">&#9654;</i></button>';
    });
    podNewHtml = cards.length ? '<h2>New episodes</h2><div class="epcards">' + cards.join('') + '</div>' : '';
    const again = $('#podNew'); if (again) again.innerHTML = podNewHtml;
  }
  // Podcast history is kept apart from music: episodes you played (newest first), used by the Podcasts tab only.
  function podRecord(t) {
    if (concertNow()) return;
    const sh = podShowNow(), l = mode && mode.list, tr = l && l.tracks.find(function (x) { return x.vid === t.videoId; });
    const sid = (sh && sh.id) || (tr && tr.sid) || (l && String(l.id || '').indexOf('tmp_pod_') === 0 ? l.id.slice(8) : ''); if (!sid || !t.videoId) return;
    let r = LS.get('podRecent', []).filter(function (x) { return x.vid !== t.videoId; }); r.unshift({ vid: t.videoId, sid: sid, title: t.title, l: Date.now() }); LS.set('podRecent', r.slice(0, 40));
    { const pl = LS.get('podPlayed', {}); pl[sid] = pl[sid] || 1; LS.set('podPlayed', pl); }
  }
  async function playRecentEp(vid, sid) {
    const sh = pods && pods.shows.find(function (x) { return x.id === sid; }); if (!sh) return;
    let eps = null; for (const k of ['pod_', 'podl_']) { const c = await idb.get(k + sid); if (c && c.eps && c.eps.some(function (e) { return e.id === vid; })) { eps = c.eps; break; } }
    const rec = LS.get('podRecent', []).find(function (x) { return x.vid === vid; });
    if (!eps) eps = [{ id: vid, title: (rec && rec.title) || sh.n, desc: '', date: '', sec: 0 }];
    podPage = { show: sh, eps: eps }; playEpisode(eps.findIndex(function (e) { return e.id === vid; }));
  }
  function podBecause() {   // "Because you listened to X" rows: similar shows, based on what you played last (then what you follow)
    const rec = LS.get('podRecent', []), fol = LS.get('podFollow', []), pl = LS.get('podPlayed', {}), seen = {}, bases = [];
    Object.keys(pl).forEach(function (id) { seen[id] = 1; }); fol.forEach(function (id) { seen[id] = 1; });
    rec.forEach(function (r) { if (!bases.some(function (b) { return b.id === r.sid; })) bases.push({ id: r.sid, how: 'listened to' }); });
    fol.forEach(function (id) { if (!bases.some(function (b) { return b.id === id; })) bases.push({ id: id, how: 'follow' }); });
    const out = [];
    bases.forEach(function (b) {
      if (out.length >= 2) return; const bs = pods.shows.find(function (x) { return x.id === b.id; }); if (!bs) return;
      const list = pods.shows.map(function (s, i) { if (seen[s.id]) return null; let sc = 0; (s.g || []).forEach(function (g) { if ((bs.g || []).indexOf(g) >= 0) sc += 10; }); return sc ? { s: s, sc: sc + (pods.shows.length - i) / pods.shows.length } : null; }).filter(Boolean).sort(function (a, c) { return c.sc - a.sc; }).slice(0, 14).map(function (x) { return x.s; });
      if (list.length) out.push({ title: 'Because you ' + b.how + ' ' + bs.n, shows: list });
    });
    return out;
  }
  function podRecentRow() {
    const rec = LS.get('podRecent', []).slice(0, 20);
    return rowHtml('Recently played', rec.map(function (r) { const sh = pods.shows.find(function (x) { return x.id === r.sid; }); return tileBtn('data-act="podrecent" data-vid="' + esc(r.vid) + '" data-sid="' + esc(r.sid) + '"', r.title, sh ? sh.n : 'Podcast', 'https://i.ytimg.com/vi/' + r.vid + '/mqdefault.jpg', { icon: '🎙️' }); }).join(''));
  }
  function renderPodRows() {
    const box = $('#dcPod'); if (!box || !pods) return;
    const h = podHist(), fol = LS.get('podFollow', []), ids = fol.concat(Object.keys(h).filter(function (id) { return fol.indexOf(id) < 0; }).sort(function (a, b) { return h[b].l - h[a].l; })), mine = ids.map(function (id) { return pods.shows.find(function (s) { return s.id === id; }); }).filter(Boolean).slice(0, 14);
    const gl = podGenreList();
    const top = pods.shows.slice(0, 24);
    box.innerHTML = '<div id="podNew">' + podNewHtml + '</div>' + podRecentRow() + rowHtml('Your shows', mine.map(podTile).join('')) + rowHtml('Your podcast playlists', lists.filter(function (l) { return l.pod; }).map(function (l) { return tileBtn('data-act="podpl" data-id="' + esc(l.id) + '"', l.name, l.tracks.length + (l.tracks.length === 1 ? ' episode' : ' episodes'), (l.tracks[0] || {}).art || '', { icon: '🎧' }); }).join('')) + podBecause().map(function (b) { return rowHtml(b.title, b.shows.map(podTile).join('')); }).join('') +
      rowHtml('Top podcasts', top.map(podTile).join('')) +
      '<h2>Browse by genre</h2><div class="catgrid">' + gl.map(function (g) {
        const n = pods.shows.filter(function (s) { return (s.g || []).indexOf(g.id) >= 0; }).length;
        return '<button class="cat" style="--h:' + hue(g.n) + '" data-act="podgenre" data-id="' + esc(g.id) + '">' + esc(g.n) + '<small>' + n + ' shows</small><span class="catico">' + esc(g.i || '') + '</span></button>';
      }).join('') + '</div>';
    renderPodNew();
  }
  function openPodGenre(id) {
    const g = pods && pods.genres.find(function (x) { return x.id === id; }); if (!g) return;
    pushView('browse', 'pg' + id, function () { openPodGenre(id); });
    const gh = LS.get('podGen', {}); gh[id] = (gh[id] || 0) + 1; LS.set('podGen', gh);
    const list = pods.shows.filter(function (s) { return (s.g || []).indexOf(id) >= 0; });
    browseKey = 'pg' + id; showBrowse(g.n + ' podcasts', list.length + ' shows, most popular first. Tap one to see its latest episodes.', ''); browseTracks = null; browseStart = null;
    $('#brStart').parentElement.hidden = true;
    $('#brGrid').innerHTML = list.map(podTile).join('');
  }
  const isoSecs = function (d) { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || '') || []; return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0); };
  // Up to 200 full episodes per show. Each page of 50 costs 2 quota units (the uploads list + the lengths); remembered on this device for 3 hours.
  async function podEpisodes(show, onPage) {
    const ck = 'pod_' + show.id, hit = await idb.get(ck); if (hit && Date.now() - hit.t < 3 * 36e5) return hit.eps;
    if (!settings.ytKey) { const e = new Error('nokey'); throw e; }
    let eps = [], token = '', pages = 0;
    while (eps.length < 200 && pages < 8) {
      bumpUsage('pod');
      const pl = await getJson(YT_API + 'playlistItems?part=snippet&maxResults=50&playlistId=UU' + show.id.slice(2) + (token ? '&pageToken=' + enc(token) : '') + '&key=' + enc(settings.ytKey), { timeout: 12000 });
      const items = (pl.items || []).filter(function (i) { return i.snippet && i.snippet.resourceId && i.snippet.title !== 'Private video' && i.snippet.title !== 'Deleted video'; });
      if (items.length) {
        bumpUsage('pod');
        const vj = await getJson(YT_API + 'videos?part=contentDetails&id=' + items.map(function (i) { return i.snippet.resourceId.videoId; }).join(',') + '&key=' + enc(settings.ytKey), { timeout: 12000 });
        const dur = {}; (vj.items || []).forEach(function (v) { dur[v.id] = isoSecs(v.contentDetails && v.contentDetails.duration); });
        items.forEach(function (i) {
          const id = i.snippet.resourceId.videoId, sec = dur[id] || 0;
          if (sec && sec < 600) return;   // skip clips and shorts
          eps.push({ id: id, title: decodeEntities(i.snippet.title), desc: String(i.snippet.description || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 1200), date: i.snippet.publishedAt || '', sec: sec });
        });
      }
      pages++; token = pl.nextPageToken || '';
      if (onPage) onPage(eps.slice(0, 200));
      if (!token) break;
    }
    eps = eps.slice(0, 200);
    idb.set(ck, { t: Date.now(), eps: eps }); return eps;
  }
  const podDur = function (s) { return s >= 3600 ? Math.floor(s / 3600) + ' hr ' + (Math.round(s % 3600 / 60)) + ' min' : Math.max(1, Math.round(s / 60)) + ' min'; };
  let podShown = 25, podQ = '';
  function renderPodEps() {
    const p = podPage; if (!p) return;
    const q = podQ.trim().toLowerCase();
    const all = p.eps.map(function (e, i) { return { e: e, i: i }; }).filter(function (x) { return !q || (x.e.title + ' ' + x.e.desc).toLowerCase().indexOf(q) >= 0; });
    const rows = all.slice(0, podShown).map(function (x) {
      const e = x.e, d = e.date ? new Date(e.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '', th = 'https://i.ytimg.com/vi/' + e.id + '/mqdefault.jpg';
      return '<button class="eprow" data-act="podep" data-i="' + x.i + '"><img src="' + th + '" alt="" loading="lazy"><span><b>' + esc(e.title) + '</b><small>' + esc([d, e.sec ? podDur(e.sec) : ''].filter(Boolean).join(' · ')) + '</small>' + (e.desc ? '<em>' + esc(e.desc) + '</em>' : '') + '</span><i class="pl">&#9654;</i></button>';
    }).join('');
    $('#brSub').textContent = (p.show.d ? p.show.d + ' · ' : '') + p.eps.length + ' episodes' + (p.loading ? ' so far…' : '') + (q ? ' · ' + all.length + ' match' : '');
    if (!$('#podFind')) $('#brGrid').innerHTML = '<input id="podFind" class="podfind" type="search" placeholder="Search this show’s episodes" autocomplete="off"><div id="podRows"></div>';
    $('#podRows').innerHTML = (rows || '<p class="hint">No episodes match.</p>') + (all.length > podShown ? '<button class="more" data-act="podmore">Show ' + Math.min(25, all.length - podShown) + ' more (' + (all.length - podShown) + ' left)</button>' : '');
  }
  async function openPodcast(id) {
    const show = pods && pods.shows.find(function (x) { return x.id === id; }); if (!show) return;
    pushView('browse', 'pod' + id, function () { openPodcast(id); });
    podTouch(show, 1); renderPodRows();
    browseKey = 'pod' + id; showBrowse(show.n, show.d || 'Latest episodes', ''); browseTracks = null; browseStart = null;
    $('#brStart').parentElement.hidden = true; $('#brGrid').className = 'eplist'; podPage = null; podShown = 25; podQ = '';
    $('#brGrid').innerHTML = '<p class="hint">Loading the latest episodes…</p>';
    try {
      const eps = await podEpisodes(show, function (partial) {
        if (browseKey !== 'pod' + id) return;
        podPage = { show: show, eps: partial, loading: true }; if (partial.length) renderPodEps();
      });
      if (browseKey !== 'pod' + id) return;
      podPage = { show: show, eps: eps };
      if (!eps.length) $('#brGrid').innerHTML = '<p class="hint">No episodes found right now.</p>'; else renderPodEps();
    } catch (e) {
      if (browseKey !== 'pod' + id) return;
      const q = e.body && JSON.stringify(e.body.error || '');
      if (q && /quota|rateLimit|dailyLimit/i.test(q)) setQuotaOut();
      $('#brGrid').innerHTML = '<p class="hint">' + (e.message === 'nokey' ? 'Podcasts need your free YouTube key. Open Settings, then “Add your YouTube key”.' : q && /quota/i.test(q) ? 'Today’s YouTube limit is used up. Try again after midnight Pacific.' : 'Could not load episodes right now. Go back and try again.') + '</p>';
    }
  }
  function playEpisode(i) {
    const p = podPage; if (!p || !p.eps[i]) return;
    podTouch(p.show, 3); { const pl = LS.get('podPlayed', {}); pl[p.show.id] = (pl[p.show.id] || 0) + 1; LS.set('podPlayed', pl); }
    openList({ id: 'tmp_pod_' + p.show.id, name: p.show.n, source: 'Podcast', tracks: p.eps.map(function (e) { return { artist: p.show.n, title: e.title, art: 'https://i.ytimg.com/vi/' + e.id + '/mqdefault.jpg', vid: e.id }; }) }, false, i);   // each track carries its video, so playing costs no look-up
  }
  $('#brGrid').addEventListener('input', function (e) { if (e.target.id === 'podFind') { podQ = e.target.value; podShown = 25; renderPodEps(); } });
  fetch('podcasts.json?v=202').then(function (r) { return r.json(); }).then(function (j) { pods = j; renderPodRows(); }).catch(function () { /* podcasts are optional */ });

  function discoverClick(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'artist') { artistStack = []; openArtist(b.dataset.name); }
    else if (act === 'song') { if (!$('#viewBrowse').hidden && /^g\d+$/.test(browseKey)) bumpGenre(Number(browseKey.slice(1)), 3); playSong({ artist: b.dataset.artist, title: b.dataset.title, art: b.dataset.art || '' }); }
    else if (act === 'favtoggle') toggleFav(b.dataset.name);
    else if (act === 'newrel') playAlbum({ cid: b.dataset.cid, name: b.dataset.name, artist: b.dataset.artist, fallback: true });
    else if (act === 'src') setSource(b.dataset.src);
    else if (act === 'hometab') { coBand = ''; coGenre = ''; coAz = false; setHomeTab(b.dataset.t); }
    else if (act === 'pod') openPodcast(b.dataset.id);
    else if (act === 'podrecent') playRecentEp(b.dataset.vid, b.dataset.sid);
    else if (act === 'podpl') { const pl0 = lists.find(function (x) { return x.id === b.dataset.id; }); if (pl0) openPlaylistPage(pl0); }
    else if (act === 'podnew') { const sh = pods && pods.shows.find(function (x) { return x.id === b.dataset.id; }), eps = podNewEps[b.dataset.id]; if (sh && eps) { podPage = { show: sh, eps: eps }; playEpisode(0); } }
    else if (act === 'podgenre') openPodGenre(b.dataset.id);
    else if (act === 'podep') playEpisode(Number(b.dataset.i));
    else if (act === 'podmore') { podShown += 25; renderPodEps(); }
    else if (act === 'ytchart') openYtChart(b.dataset.id);
    else if (act === 'ycper') { if (ytcSt && ytcSt.per !== b.dataset.p) { ytcSt.per = b.dataset.p; ytcSt.date = ytcDates(ytcSt.id, ytcSt.per)[0] || ''; ytcSt.sort = 'pop'; renderYtChart(); } }
    else if (act === 'ycplay') ycPlay(Number(b.dataset.i));
    else if (act === 'pgenre') { const l = builtin.find(function (x) { return x.id === b.dataset.id; }); if (l) { const pc = panCat(l); if (pc) openPandoraCat(l, pc); else openPlaylistPage(l); } }
    else if (act === 'pstation') { const s = panStn && panStn.st[b.dataset.id]; if (s) openPlaylistPage({ id: 'pst_' + b.dataset.id, name: s.n, source: 'Pandora station', tracks: PIO.clean(s.t.map(function (x) { return { artist: x[0], title: x[1] }; })), builtin: true, station: true, artists: s.a || [] }); }
    else if (act === 'genre') openGenre(b.dataset.gid, b.dataset.name);
    else if (act === 'mood') openMood(b.dataset.name);
    else if (act === 'radio') startArtist(b.dataset.name, '');
    else if (act === 'mix') playMix(b.dataset.k);
    else if (act === 'charts') openCharts();
    else if (act === 'resume') doResume();
    else if (act === 'inbox' && window.SRPartner) SRPartner.open(b.dataset.id);
    else if (act === 'moodgo') startMood(MOODS[Number(b.dataset.i)]);
    else if (act === 'newstation') openBuilder(null);
    else if (act === 'mystation') { const st0 = stations.find(function (x) { return x.id === b.dataset.id; }); if (st0) openStation(st0); }
    else if (act === 'cat') openCat(b.dataset.c);
    else if (act === 'plsong') { if (plPage && plPage.station) seededRadio(plPage.name.trim(), plPage.tracks.slice(Number(b.dataset.i)), plPage.artists); else if (plPage) openList(plPage, false, Number(b.dataset.i)); }
    else if (act === 'plrm') { if (plPage && plPage.mine) { plPage.tracks.splice(Number(b.dataset.i), 1); plPage.touched = Date.now(); saveLists(); renderPlaylistRows(plPage); } }
    else if (act === 'plmore') { if (plPage) openPlaylistPage(plPage, true); }
    else if (act === 'album') playAlbum({ cid: b.dataset.cid, name: b.dataset.name, artist: b.dataset.artist, fallback: true });
    else if (act === 'chip') {
      const ck = b.dataset.ck;
      if (ck === 'genre') openGenre(b.dataset.gid, b.dataset.name, genreTrail.concat([{ id: Number(b.dataset.gid), name: b.dataset.name }]));
      else if (ck === 'disc') { discogFilter = b.dataset.f; renderDiscog(); }
      else if (ck === 'up') appBack();
      else if (ck === 'chart') { chartState = { i: Number(b.dataset.i), gid: chartState.gid }; renderCharts(); }
      else if (ck === 'cgenre') { chartState = { i: chartState.i, gid: Number(b.dataset.gid) }; renderCharts(); }
    }
  }
  function openCat(c) {
    if (c === 'charts') { openCharts(); return; }
    pushView('browse', 'cat' + c, function () { openCat(c); });
    const isG = c === 'genres';
    browseKey = 'cat' + c; showBrowse(isG ? 'Genres' : 'Moods & Activities', isG ? 'Pick a genre for its top songs, a radio, or a playlist.' : 'Pick a mood for a radio or a playlist.', '');
    $('#brStart').parentElement.hidden = true;
    fillCat(c);
  }
  function fillCat(c) {
    $('#brChips').innerHTML = c === 'genres' ? srcSwitch() : '';
    $('#brGrid').innerHTML = sourceTiles(c) || '<p class="hint">Nothing here yet.</p>';
  }

  // ---- search: songs play, genres and moods open a page, anything can become a playlist
  const MOOD_WORDS = { 'Chill': ['relax', 'mellow', 'calm', 'laid back', 'relaxing'], 'Focus': ['study', 'work', 'concentration', 'studying', 'instrumental'], 'Workout': ['gym', 'run', 'running', 'exercise', 'pump up'], 'Party': ['dance party', 'club', 'celebration'], 'Road Trip': ['driving', 'drive', 'road'], 'Sleep': ['bedtime', 'night', 'lullaby', 'sleeping'], 'Feel Good': ['happy', 'upbeat', 'good vibes', 'joy'], 'Romance': ['love', 'romantic', 'date night'], 'Heartbreak': ['sad', 'breakup', 'cry', 'melancholy'], 'Jam Band': ['jam', 'jams', 'jamband'], '90s Throwback': ['90s', 'nineties', 'throwback'], 'Acoustic Coffeehouse': ['acoustic', 'coffeehouse', 'coffee'], 'Summer': ['beach', 'pool', 'sunny'] };
  const GENRE_ALIAS = { 'hip hop': 'Hip-Hop/Rap', 'hiphop': 'Hip-Hop/Rap', 'rap': 'Hip-Hop/Rap', 'rnb': 'R&B/Soul', 'r&b': 'R&B/Soul', 'soul': 'R&B/Soul', 'edm': 'Electronic', 'techno': 'Electronic', 'house': 'Dance', 'classic rock': 'Rock', 'folk': 'Singer/Songwriter', 'gospel': 'Christian & Gospel', 'christian': 'Christian & Gospel', 'indie': 'Alternative', 'soundtracks': 'Soundtrack', 'film': 'Soundtrack', 'country music': 'Country' };
  function matchGenre(q) {
    const n = q.toLowerCase().trim(), al = GENRE_ALIAS[n];
    return GENRES.find(function (g) { return g[0].toLowerCase() === n || g[0] === al; }) || (n.length >= 3 ? GENRES.find(function (g) { return g[0].toLowerCase().indexOf(n) === 0; }) : null);
  }
  function matchMood(q) {
    const n = q.toLowerCase().trim();
    let i = MOODS.findIndex(function (m) { return m.n.toLowerCase() === n; });
    if (i < 0) i = MOODS.findIndex(function (m) { return (MOOD_WORDS[m.n] || []).indexOf(n) >= 0; });
    if (i < 0 && n.length >= 4) i = MOODS.findIndex(function (m) { return m.n.toLowerCase().indexOf(n) === 0; });
    return i;
  }
  // Pandora-style search: results appear as you type, with tabs (All / Artists / Songs / Albums / Stations)
  const SEARCH_TABS = [['all', 'All'], ['artist', 'Artists'], ['song', 'Songs'], ['album', 'Albums'], ['station', 'Stations']];
  let searchTab = 'all', searchData = null, searchSeq = 0, searchTimer = null;
  const fmtDur = function (ms) { const t = Math.round((ms || 0) / 1000); return t ? Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0') : ''; };
  async function searchFor(q) {
    const my = ++searchSeq, box = $('#choices'); box.hidden = false; box.dataset.q = q;
    if (!searchData || searchData.q !== q) box.innerHTML = '<small>Searching…</small>';
    const g = matchGenre(q), mi = matchMood(q), n = q.toLowerCase();
    const mine = [];
    stations.forEach(function (s) { if (s.name.toLowerCase().indexOf(n) >= 0) mine.push({ kind: 'mystation', name: s.name, sub: 'Your station', id: s.id }); });
    lists.forEach(function (l) { if (l.name.toLowerCase().indexOf(n) >= 0) mine.push({ kind: 'mylist', name: l.name, sub: 'Your playlist · ' + l.tracks.length + ' songs', id: l.id }); });
    const gm = [];
    if (g) gm.push({ kind: 'genre', name: g[0], sub: 'Genre station · top songs', gid: g[1] });
    if (mi >= 0) gm.push({ kind: 'mood', name: MOODS[mi].n, sub: 'Mood station', i: mi });
    let songs = [], artists = [], albums = [], failed = '';
    const cached = dcGet('s_' + n, 6e5);
    if (cached) { songs = cached.songs; artists = cached.artists; albums = cached.albums; }
    else {
      const tryGet = async function (url) { try { return await getJson(url, { timeout: 10000 }); } catch (e) { await sleep(1500); return getJson(url, { timeout: 10000 }); } };   // one retry: Apple's search is rate-limited
      try {
        const r = await tryGet(ITUNES + '?term=' + enc(q) + '&media=music&limit=50&entity=song');   // ONE call per search; artists and albums come out of the same answer
        const rows = r.results || [];
        songs = rows.filter(function (x) { return x.trackName && x.artistName; }).slice(0, 12).map(function (x) { return { kind: 'song', title: x.trackName, artist: x.artistName, name: x.trackName, sub: x.artistName, extra: 'Song — ' + fmtDur(x.trackTimeMillis), explicit: x.trackExplicitness === 'explicit', art: (x.artworkUrl100 || '').replace('100x100', '300x300') }; });
        const seenN = {};
        rows.forEach(function (x) { if (x.artistName && x.artistId && !seenN[x.artistName]) { seenN[x.artistName] = 1; artists.push({ kind: 'artist', name: x.artistName, id: x.artistId, sub: 'Artist', extra: x.primaryGenreName || '' }); } });
        albums = rows.filter(function (x) { return x.collectionName && x.collectionId; }).map(function (x) { return { kind: 'album', name: x.collectionName, sub: x.artistName, extra: 'Album — ' + x.trackCount + ' songs', explicit: x.collectionExplicitness === 'explicit', cid: x.collectionId, artist: x.artistName, art: (x.artworkUrl100 || '').replace('100x100', '300x300') }; });
        if (rows.length) dcSet('s_' + n, { songs: songs, artists: artists, albums: albums });
      } catch (e) { failed = e.status ? 'HTTP ' + e.status : (e.name === 'AbortError' ? 'timed out' : (e.message || 'network error')); }
    }
    if (failed) { if (my === searchSeq) { searchData = { err: failed }; renderSearch(); } return; }
    const uniq = function (arr, key) { const seen = {}; return arr.filter(function (x) { const k = key(x).toLowerCase(); return seen[k] ? false : (seen[k] = 1); }); };
    artists = uniq(artists, function (x) { return x.name; }); songs = uniq(songs, function (x) { return x.name + '|' + x.artist; }); albums = uniq(albums, function (x) { return x.name + '|' + x.artist; });
    if (my !== searchSeq) return;      // they kept typing: drop this answer
    const stationRows = gm.concat(mine, artists.slice(0, 3).map(function (a) { return { kind: 'artistradio', name: a.name + ' Radio', sub: 'Station', artist: a.name }; }));
    searchData = { q: q, artist: artists, song: songs, album: albums, station: stationRows, all: gm.concat(artists.slice(0, 2), songs.slice(0, 4), albums.slice(0, 2), mine.slice(0, 2)) };
    renderSearch();
  }
  function renderSearch() {
    const box = $('#choices'), d = searchData; if (!d || d.err) { box.innerHTML = '<small>Search is busy right now (' + esc(d ? d.err : 'no answer') + '). Wait a few seconds and press Search again.</small>'; return; }
    const rows = d[searchTab] || [];
    const tabs = '<div class="stabs">' + SEARCH_TABS.map(function (t) { return '<button type="button" data-tab2="' + t[0] + '"' + (t[0] === searchTab ? ' class="on"' : '') + '>' + t[1] + '</button>'; }).join('') + '</div>';
    const list = rows.map(function (r, i) {
      const face = r.art ? '<img src="' + esc(r.art) + '" alt="" loading="lazy">' : dface(r.name);
      const heart = r.kind === 'artist' ? '<button type="button" class="hrt2' + (isFav(r.name) ? ' on' : '') + '" data-name="' + esc(r.name) + '" aria-label="Follow artist">' + (isFav(r.name) ? '♥' : '♡') + '</button>' : '';
      const rowHtml2 = '<button class="srow" data-i="' + i + '">' + face + '<span><b>' + esc(r.name) + '</b>' + (r.kind === 'song' ? '<small>' + esc(r.sub) + '</small><small>' + esc(r.extra) + '</small>' : '<small>' + esc(r.sub) + '</small>' + (r.extra && r.kind !== 'artist' ? '<small>' + esc(r.extra) + '</small>' : '')) + '</span>' + (r.explicit ? '<em class="expl">E</em>' : '') + '<i class="pl">&#9654;</i></button>';
      return heart ? '<div class="arow">' + rowHtml2 + heart + '</div>' : rowHtml2;
    }).join('');
    const make = '<button type="button" class="srow make" data-make="1"><span><b>Make a playlist for “' + esc(d.q) + '”</b><small>Songs picked for this genre, mood or artist</small></span><i class="pl">+</i></button>';
    const live = searchTab === 'all' ? '<div id="searchShows" data-q="' + esc(d.q) + '"></div>' : '', dated = /\b(19|20)\d\d\b/.test(d.q);   // a year in the words means you want shows first
    box.innerHTML = tabs + (dated ? live : '') + (list || '<small>Nothing found in this tab.</small>') + ((searchTab === 'all' || searchTab === 'station') ? make : '') + (dated ? '' : live);
    if (searchTab === 'all') searchShowsInto(d.q);
  }
  // Apple's record of a song (album, year, genre...), remembered for this visit
  const appleMemo = {};
  async function findApple(t) {
    const k = C.trackKey(t.artist, t.title); if (k in appleMemo) return appleMemo[k];
    const r = await getJson(ITUNES + '?term=' + enc(t.artist + ' ' + t.title) + '&media=music&entity=song&limit=10', { timeout: 10000 });
    const want = C.norm(C.cleanTitle(t.title)), wa = C.norm(t.artist);
    const rows = (r.results || []).filter(function (x) { return x.collectionId && x.trackName; });
    return (appleMemo[k] = rows.find(function (x) { return C.norm(x.trackName) === want && C.norm(x.artistName).indexOf(wa) >= 0; }) || rows.find(function (x) { return C.norm(x.trackName).indexOf(want) >= 0; }) || null);
  }
  // Now Playing: song info (Apple) and lyrics (lrclib.net, free, no key) at the bottom of the screen
  const lyricMemo = {}; let infoFor = null;
  async function findLyrics(t) {
    const k = C.trackKey(t.artist, t.title); if (k in lyricMemo) return lyricMemo[k];
    const first = t.artist.split(/,|&| feat\.?| x /i)[0].trim(), title = C.cleanTitle(t.title) || t.title;
    let j = null;
    try { j = await getJson('https://lrclib.net/api/get?artist_name=' + enc(first) + '&track_name=' + enc(title), { timeout: 10000 }); } catch (e) { /* not found: try a search */ }
    if (!j || !(j.plainLyrics || j.instrumental)) { try { const rows = await getJson('https://lrclib.net/api/search?q=' + enc(first + ' ' + title), { timeout: 10000 }); j = (rows || []).find(function (x) { return x.plainLyrics || x.instrumental; }) || null; } catch (e) { j = null; } }
    return (lyricMemo[k] = j ? (j.instrumental ? 'Instrumental (no lyrics).' : j.plainLyrics) : null);
  }
  const npOpen = function (k, dflt) { const o = LS.get('npOpen', {}); return k in o ? !!o[k] : dflt; };
  $('#podAbout').addEventListener('toggle', function (e) { const d = e.target; if (d.dataset && d.dataset.k) { const o = LS.get('npOpen', {}); o[d.dataset.k] = d.open; LS.set('npOpen', o); } }, true);
  $('#songInfo').addEventListener('toggle', function (e) { const d = e.target; if (d.dataset && d.dataset.k) { const o = LS.get('npOpen', {}); o[d.dataset.k] = d.open; LS.set('npOpen', o); } }, true);
  async function loadSongInfo(t) {
    const box = $('#songInfo'); infoFor = t; if (podShowNow() || concertNow()) { box.innerHTML = ''; return; }   // episodes have no album or lyrics
    box.innerHTML = '<details class="infosec" data-k="info"' + (npOpen('info', true) ? ' open' : '') + '><summary>Song info</summary><p class="hint">Loading…</p></details>';
    await sleep(1200); if (infoFor !== t) return;           // skipping quickly should not hammer Apple's search
    const got = await Promise.all([findApple(t).catch(function () { return null; }), findLyrics(t).catch(function () { return null; })]);
    if (infoFor !== t) return;
    const a = got[0], ly = got[1]; { const al = $('#npAlbum'); if (al && a && a.collectionName) al.textContent = a.collectionName; }
    const line = function (k, v) { return v ? '<div><b>' + k + '</b> ' + esc(v) + '</div>' : ''; };
    box.innerHTML = '<details class="infosec" data-k="info"' + (npOpen('info', true) ? ' open' : '') + '><summary>Song info</summary>' + (a
      ? line('Artist', t.artist) + line('Album', a.collectionName) + line('Released', (a.releaseDate || '').slice(0, 4)) + line('Genre', a.primaryGenreName) + line('Track', a.trackNumber ? a.trackNumber + ' of ' + a.trackCount : '') + line('Length', a.trackTimeMillis ? fmtDur(a.trackTimeMillis) : '') + (a.trackExplicitness === 'explicit' ? line('Rating', 'Explicit') : '')
      : line('Artist', t.artist) + '<p class="hint">No album details found for this one.</p>') + '</details>'
      + '<details class="infosec" data-k="lyrics"' + (npOpen('lyrics', false) ? ' open' : '') + '><summary>Lyrics</summary>' + (ly ? '<pre class="lyrics">' + esc(ly) + '</pre>' : '<p class="hint">No lyrics found for this song.</p>') + '</details>';
  }

  // Now Playing > "Go to album": find this song's album on Apple, then open the album starting at this song
  async function goToAlbum() {
    if (!current) { toast('Play a song first.'); return; }
    const t = current; toast('Finding the album…');
    try {
      const hit = await findApple(t);
      if (!hit) { toast('I could not find the album for this song.'); return; }
      const j = await getJson('https://itunes.apple.com/lookup?id=' + enc(hit.collectionId) + '&entity=song', { timeout: 10000 });
      const tracks = albumTracks(j);
      if (!tracks.length) { if (a.fallback) { toast('That release is too new for a song list, so here is ' + a.artist + '.'); artistStack = []; openArtist(a.artist); return; } toast('I could not load that album.'); return; }
      openPlaylistPage({ id: 'tmp_' + hit.collectionId, name: hit.collectionName, source: 'Album by ' + hit.artistName + albumYear(j), tracks: tracks, info: albumInfo(j) });   // opens the song list; the music keeps playing
    } catch (e) { toast('Could not reach the album right now.'); }
  }
  $('#btnAlbum').addEventListener('click', goToAlbum);
  $('#btnBand').addEventListener('click', function () { if (!current) { toast('Play a song first.'); return; } const sh = podShowNow(); if (sh) { openPodcast(sh.id); return; } if (concertNow()) { coYear = ''; openConcerts(current.artist); return; } artistStack = []; openArtist(current.artist); });

  // an Apple album lookup -> its songs in album order (disc 1 first, then disc 2...)
  function albumYear(j) { const c = (j.results || []).find(function (x) { return x.wrapperType === 'collection'; }), y = c && String(c.releaseDate || '').slice(0, 4); return y ? ' · ' + y : ''; }
  // ------------------------------------------------------------------ your own playlists
  var plTarget = null, plPod = false, plShow = false;
  function listTouched(l) { return Math.max(l.touched || 0, l.lastPlayed || 0, l.added || 0); }
  function newPlaylist(name, pod, show) {
    name = String(name || '').trim(); if (!name) return null;
    const l = { id: 'pl_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), name: name, source: 'My playlist', tracks: [], added: Date.now(), touched: Date.now(), mine: true };
    if (pod) { l.pod = true; }
    if (show) { l.show = true; }
    lists.unshift(l); saveLists(); return l;
  }
  function addToList(l, t) {
    const k = C.trackKey(t.artist, t.title);
    if (l.tracks.some(function (x) { return C.trackKey(x.artist, x.title) === k; })) { toast('That ' + (l.pod ? 'episode' : 'song') + ' is already in “' + l.name + '”.'); return false; }
    const ep = { artist: t.artist, title: t.title, art: t.art || '' }; if (l.show) ep.vid = t.videoId || t.vid; if (l.pod) { ep.vid = t.videoId || t.vid; ep.sid = podShowNow() ? podShowNow().id : ''; if (!ep.vid || !ep.sid) { toast('I could not tell which podcast that is.'); return false; } ep.art = 'https://i.ytimg.com/vi/' + ep.vid + '/mqdefault.jpg'; }
    l.tracks.push(ep); l.touched = Date.now(); saveLists();
    toast('Added to “' + l.name + '”.'); return true;
  }
  function openAddDialog(t) {
    if (!t) { toast('Play a song first.'); return; }
    plTarget = t; plShow = concertNow(); plPod = podListNow() && !plShow; $('#plDlgSong').textContent = t.title + ' – ' + t.artist;
    const seen = {};   // most recently used playlist first
    $('#plDlgList').innerHTML = '<button type="button" class="srow" data-newpl="1"><span><b>' + (plShow ? '+ New concert playlist' : plPod ? '+ New podcast playlist' : '+ New playlist') + '</b></span></button>' + lists.filter(function (l) { return !!l.pod === plPod && !!l.show === plShow; }).sort(function (a, b) { return listTouched(b) - listTouched(a); }).map(function (l) {
      return '<button type="button" class="srow" data-addto="' + esc(l.id) + '"><span><b>' + esc(l.name) + '</b><small>' + l.tracks.length + (plShow ? ' parts' : plPod ? (l.tracks.length === 1 ? ' episode' : ' episodes') : ' songs') + '</small></span></button>';
    }).join('');
    $('#plDlg').showModal();
  }
  $('#btnAddPl').addEventListener('click', function () { openAddDialog(current); });
  $('#plDlgClose').addEventListener('click', function () { $('#plDlg').close(); });
  $('#plDlgList').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b || !plTarget) return;
    if (b.dataset.newpl) { const n = prompt('Name your new playlist'); if (!n || !n.trim()) return; const l = newPlaylist(n, plPod, plShow); if (l) addToList(l, plTarget); }
    else { const l = lists.find(function (x) { return x.id === b.dataset.addto; }); if (l) addToList(l, plTarget); }
    $('#plDlg').close();
  });
  $('#btnNewList').addEventListener('click', function () { const n = prompt('Name your new playlist'); const l = n && newPlaylist(n); if (l) openPlaylistPage(l); });
  // tools on a playlist you made: add songs (search), rename, delete
  async function searchForPlaylist(q) {
    const box = $('#plRes'); if (!box) return;
    if (q.length < 2) { box.innerHTML = ''; return; }
    box.innerHTML = '<small class="hint">Searching…</small>';
    try {
      const r = await getJson(ITUNES + '?term=' + enc(q) + '&media=music&entity=song&limit=15', { timeout: 10000 });
      plResults = (r.results || []).filter(function (x) { return x.trackName && x.artistName; }).map(function (x) { return { artist: x.artistName, title: x.trackName, art: (x.artworkUrl100 || '').replace('100x100', '300x300') }; });
      box.innerHTML = plResults.length ? plResults.map(function (t, i) { return '<button type="button" class="srow" data-padd="' + i + '">' + (t.art ? '<img src="' + esc(t.art) + '" alt="" loading="lazy">' : dface(t.title)) + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.artist) + '</small></span><i class="pl">+</i></button>'; }).join('') : '<small class="hint">Nothing found.</small>';
    } catch (e) { box.innerHTML = '<small class="hint">Search is busy. Try again in a moment.</small>'; }
  }
  $('#plTools').addEventListener('input', function (e) { if (e.target.id !== 'plQ') return; clearTimeout(plQTimer); const q = e.target.value.trim(); plQTimer = setTimeout(function () { searchForPlaylist(q); }, 600); });
  $('#plTools').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b || !plPage) return;
    if (b.dataset.pt === 'keep') { const k = upsertList({ name: plPage.name.replace(/^Pandora: /, 'My '), source: 'Pandora', tracks: plPage.tracks }); if (k) b.textContent = 'Saved ✓'; }
    else if (b.dataset.pt === 'radio') radioFromList(plPage);
    else if (b.dataset.pt === 'add') { const p = $('#plSearch'); p.hidden = !p.hidden; if (!p.hidden) $('#plQ').focus(); }
    else if (b.dataset.pt === 'rename') { const n = prompt('Rename playlist', plPage.name); if (n && n.trim()) { plPage.name = n.trim(); plPage.touched = Date.now(); saveLists(); $('#brTitle').textContent = plPage.name; } }
    else if (b.dataset.pt === 'del') { if (confirm('Delete the playlist “' + plPage.name + '”?')) { lists = lists.filter(function (x) { return x !== plPage; }); saveLists(); appBack(); } }
    else if (b.dataset.padd !== undefined) { const t = plResults[Number(b.dataset.padd)]; if (t && addToList(plPage, t)) { renderPlaylistRows(plPage); b.querySelector('.pl').textContent = '✓'; } }
  });

  // ------------------------------------------------------------------ full screen video
  function exitFull() {
    const w = document.querySelector('.playerWrap'); w.classList.remove('fs'); $('#btnFsExit').hidden = true;
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
  }
  function fakeFull() { document.querySelector('.playerWrap').classList.add('fs'); $('#btnFsExit').hidden = false; }
  $('#btnFull').addEventListener('click', function () {
    const w = document.querySelector('.playerWrap'), req = w.requestFullscreen || w.webkitRequestFullscreen;
    if (req) { try { const p = req.call(w); if (p && p.catch) p.catch(fakeFull); return; } catch (e) { /* use the fallback */ } }
    fakeFull();   // iPhone does not allow full screen for a page element, so fill the whole screen instead
  });
  $('#btnFsExit').addEventListener('click', exitFull);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') exitFull(); });

  // facts about an album for the bottom of its page
  function albumInfo(j) {
    const c = (j.results || []).find(function (x) { return x.wrapperType === 'collection'; }); if (!c) return null;
    const ms = (j.results || []).reduce(function (n, x) { return n + (x.wrapperType === 'track' ? (x.trackTimeMillis || 0) : 0); }, 0), min = Math.round(ms / 60000);
    const tr = (j.results || []).filter(function (x) { return x.wrapperType === 'track' && x.trackTimeMillis; }).sort(function (x, y) { return y.trackTimeMillis - x.trackTimeMillis; });
    const mmss = function (t) { const q = Math.round(t.trackTimeMillis / 1000); return t.trackName + ' (' + Math.floor(q / 60) + ':' + String(q % 60).padStart(2, '0') + ')'; };
    const discs = (j.results || []).reduce(function (n, x) { return Math.max(n, x.discCount || 1); }, 1);
    const yrs = c.releaseDate ? new Date().getUTCFullYear() - new Date(c.releaseDate).getUTCFullYear() : 0;
    return { name: c.collectionName, longest: tr.length > 2 ? mmss(tr[0]) : '', shortest: tr.length > 2 ? mmss(tr[tr.length - 1]) : '', discs: discs, age: yrs > 0 ? yrs + (yrs === 1 ? ' year ago' : ' years ago') : '', artist: c.artistName, released: c.releaseDate ? new Date(c.releaseDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '', genre: c.primaryGenreName || '', n: c.trackCount || 0,
      length: min ? (min >= 60 ? Math.floor(min / 60) + ' hr ' + (min % 60) + ' min' : min + ' min') : '', label: c.copyright || '', explicit: c.collectionExplicitness === 'explicit' };
  }
  function albumTracks(j) {
    return (j.results || []).filter(function (x) { return x.wrapperType === 'track' && x.trackName; }).sort(function (x, y) { return ((x.discNumber || 1) - (y.discNumber || 1)) || ((x.trackNumber || 0) - (y.trackNumber || 0)); }).map(function (x) { return { artist: x.artistName, title: x.trackName, art: (x.artworkUrl100 || '').replace('100x100', '300x300') }; });
  }
  async function playAlbum(a) {
    toast('Opening “' + a.name + '”…');
    try {
      const j = await getJson('https://itunes.apple.com/lookup?id=' + enc(a.cid) + '&entity=song', { timeout: 10000 });
      const tracks = albumTracks(j);
      if (!tracks.length) { if (a.fallback) { toast('That release is too new for a song list, so here is ' + a.artist + '.'); artistStack = []; openArtist(a.artist); return; } toast('I could not load that album.'); return; }
      openPlaylistPage({ id: 'tmp_' + a.cid, name: a.name, source: 'Album by ' + (a.artist || tracks[0].artist) + albumYear(j), tracks: tracks, info: albumInfo(j) });   // the song list, in album order; tap one to play from there
    } catch (e) { toast('Could not load that album right now.'); }
  }
  // recent searches (kept on this device): shown whenever the search box is empty
  function addRecent(q) { q = (q || '').trim(); if (q.length < 3) return; const a = LS.get('recentq', []).filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); }); a.unshift(q); LS.set('recentq', a.slice(0, 10)); }
  function showRecent() {
    const box = $('#choices'), a = LS.get('recentq', []);
    if (!a.length) { box.hidden = true; return; }
    box.dataset.q = ''; box.hidden = false;
    box.innerHTML = '<div class="rqhead"><b>Recent searches</b><button type="button" class="plain" data-rclear="1">Clear all</button></div>' + a.map(function (q, i) {
      return '<div class="rqrow"><button type="button" class="rq" data-rq="' + i + '">' + esc(q) + '</button><button type="button" class="del" data-rx="' + i + '" aria-label="Remove">&times;</button></div>';
    }).join('');
  }
  $('#choices').addEventListener('click', function (e) {
    const t = e.target.closest('[data-rq],[data-rx],[data-rclear]'); if (!t) return;
    const a = LS.get('recentq', []);
    if (t.dataset.rclear) { LS.set('recentq', []); showRecent(); }
    else if (t.dataset.rx !== undefined) { a.splice(Number(t.dataset.rx), 1); LS.set('recentq', a); showRecent(); }
    else { const q = a[Number(t.dataset.rq)]; if (q) { $('#seedInput').value = q; $('#seedClear').hidden = false; searchFor(q); } }
  });
  // one search box for all three: music searches as you type (below), podcasts and concerts filter what the app already has
  let searchKind = 'music';
  const SEARCH_HINT = { music: 'Search music', pod: 'Search podcasts', concerts: 'Artists, venues, cities, years' };
  function renderAlt() {
    const box = $('#searchAlt'), q = $('#seedInput').value.trim();
    box.hidden = searchKind === 'music';
    if (searchKind === 'pod') {
      if (!pods) { box.innerHTML = '<p class="hint">The podcast list is still loading. Type again in a moment.</p>'; return; }
      const n = C.norm(q), hit = (n ? pods.shows.filter(function (s) { return C.norm(s.n + ' ' + (s.d || '')).indexOf(n) >= 0; }) : pods.shows).slice(0, 60);
      box.innerHTML = hit.length ? '<h2>' + (n ? 'Shows' : 'Top podcasts') + '</h2><div class="dgrid">' + hit.map(podTile).join('') + '</div>' : '<p class="hint">No podcast by that name.</p>';
    } else if (searchKind === 'concerts') {
      if (!concerts) {
        box.innerHTML = '<p class="hint">Loading the shows…</p>';
        loadConcerts().then(renderAlt).catch(function () { box.innerHTML = '<p class="hint">Could not load the show list. Check your connection and try again.</p>'; });
        return;
      }
      findMine();
      const key = coKey(q), hit = key ? popular(concerts.filter(function (b) { return coKey(b[0]).indexOf(key) >= 0; }), 40) : popular(concerts, 24);
      const cards = hit.length ? '<h2>' + (key ? 'Artists' : 'Popular artists') + '</h2><div class="cogrid">' + hit.map(artistCard).join('') + '</div>' : '';
      box.innerHTML = cards + (key ? showList('Shows', searchShows(q)) : '') || '<p class="hint">Nothing by that name.</p>';
    }
  }
  function setSearchKind(k) {
    searchKind = k; document.body.dataset.sk = k;
    document.querySelectorAll('#skinds button').forEach(function (b) { b.classList.toggle('on', b.dataset.sk === k); b.setAttribute('aria-pressed', b.dataset.sk === k); });
    $('#seedInput').placeholder = SEARCH_HINT[k]; $('#seedInput').setAttribute('aria-label', SEARCH_HINT[k]);
    renderAlt(); onSearchInput();
  }
  $('#skinds').addEventListener('click', function (e) { const b = e.target.closest('[data-sk]'); if (b) setSearchKind(b.dataset.sk); });
  $('#searchAlt').addEventListener('click', function (e) {
    const a = e.target.closest('[data-band]');
    if (a) { openConcerts(a.dataset.band); window.scrollTo(0, 0); } else discoverClick(e);
  });
  function onSearchInput() {
    clearTimeout(searchTimer); const q = $('#seedInput').value.trim();
    $('#seedClear').hidden = !$('#seedInput').value;
    if (searchKind !== 'music') { searchSeq++; searchData = null; renderAlt(); return; }
    if (q.length < 3) { searchSeq++; searchData = null; if (!$('#seedInput').value) showRecent(); else $('#choices').hidden = true; return; }
    searchTimer = setTimeout(function () { searchFor(q); }, 800);
  }
  async function playSong(t) {
    toast('Starting “' + t.title + '”…');
    const lead = String(t.artist).split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0] || t.artist;   // collaborations: the first artist leads the radio
    let m = null; try { m = await artistToMb(lead); } catch (e) { /* artist directory busy: just play the song */ }
    if (m) { let s = C.newStation({ name: m.name, mbid: m.mbid }); s.name = t.title + ' Radio'; { const nk = s.name.trim().toLowerCase(), ak = C.norm(m.name), ex = stations.find(function (x) { return x.name.trim().toLowerCase() === nk && x.artists[ak]; }); if (ex) s = ex; else s.temp = true; /* not saved by itself (these piled up in My Collection); "Edit station" then Save keeps it */ } await openStation(s, t); }
    else await openList({ id: 'tmp_' + Date.now(), name: t.title, source: 'Search', tracks: [t] }, false);
  }
  async function songsFromArtists(names, per) {
    const got = await Promise.all(names.map(function (n) { return tracksFor({ key: C.norm(n), name: n, mbid: '' }).catch(function () { return []; }); }));
    const out = [];
    for (let i = 0; i < per; i++) got.forEach(function (l, k) { const t = l[i]; if (t) out.push({ artist: names[k], title: t.title, art: t.art || '' }); });   // tracksFor rows carry no artist name
    return out;
  }
  async function makePlaylistFor(text) {
    const q = String(text || '').trim(); if (!q) return;
    toast('Building a “' + q + '” playlist…', 8000);
    let tracks = [], title = q;
    try {
      const g = matchGenre(q), mi = matchMood(q);
      if (g) { title = g[0]; tracks = (await loadChart(g[1], 60)).map(function (t) { return { artist: t.artist, title: t.title, art: t.art }; }); }
      else if (mi >= 0) { title = MOODS[mi].n; tracks = MOODS[mi].songs ? MOODS[mi].songs.slice() : moodSongs(title); if (!tracks.length) tracks = await songsFromArtists(MOODS[mi].a, 12); }
      else {
        const tag = q.toLowerCase(), j = await mbGet('/artist?query=' + enc('tag:"' + tag + '"') + '&limit=25');
        const names = (j.artists || []).filter(function (a) { return a.name !== 'Various Artists'; }).map(function (a) { return { n: a.name, c: ((a.tags || []).find(function (t) { return t.name === tag; }) || {}).count || 0, s: a.score || 0 }; })
          .sort(function (x, y) { return y.c - x.c || y.s - x.s; }).slice(0, 8).map(function (a) { return a.n; });
        if (names.length) tracks = await songsFromArtists(names, 6);
        if (tracks.length < 5) { const t2 = await songsFromArtists([q], 25); if (t2.length >= 5) { tracks = t2; title = q; } }   // maybe they typed an artist
      }
    } catch (e) { toast('Could not build that right now (' + (e.message || e) + '). Try again.'); return; }
    if (tracks.length < 5) { toast('I could not find enough songs for “' + q + '”. Try a genre like Rock or a mood like Chill.', 7000); return; }
    const l = upsertList({ name: title + ' Mix', source: 'Made for you', tracks: tracks }, true);
    if (l) { toast('Made “' + l.name + '” (' + l.tracks.length + ' songs). It is saved in My Collection.', 6000); await openList(l, false); }
  }
  $('#choices').addEventListener('click', function (e) {
    const box = $('#choices'), tb = e.target.closest('[data-tab2]');
    if (tb) { searchTab = tb.dataset.tab2; renderSearch(); return; }
    const hf = e.target.closest('.hrt2'); if (hf) { toggleFav(hf.dataset.name); return; }
    const b = e.target.closest('button.srow'); if (!b || !searchData) return;
    addRecent(box.dataset.q);
    if (b.dataset.make) { box.hidden = true; makePlaylistFor(box.dataset.q); return; }
    const r = (searchData[searchTab] || [])[Number(b.dataset.i)]; if (!r) return;
    box.hidden = true;
    if (r.kind === 'song') playSong(r);
    else if (r.kind === 'artist') { artistStack = []; openArtist(r.name, r.id); }
    else if (r.kind === 'artistradio') startArtist(r.artist, '');
    else if (r.kind === 'album') playAlbum(r);
    else if (r.kind === 'genre') openGenre(r.gid, r.name);
    else if (r.kind === 'mood') openMood(MOODS[r.i].n);
    else if (r.kind === 'mystation') { const s = stations.find(function (x) { return x.id === r.id; }); if (s) openStation(s); }
    else if (r.kind === 'mylist') { const l = lists.find(function (x) { return x.id === r.id; }); if (l) openPlaylistPage(l); }
  });
  $('#seedInput').addEventListener('input', onSearchInput);
  $('#seedClear').addEventListener('click', function () { const i = $('#seedInput'); i.value = ''; onSearchInput(); i.focus(); });
  $('#brMake').addEventListener('click', function () {
    if (browseMakeFn) { browseMakeFn(); return; }
    const t = $('#brTitle').textContent;
    if (browseTracks && browseTracks.length >= 5) { const l = upsertList({ name: t + ' Mix', source: 'Made for you', tracks: browseTracks }, true); if (l) toast('Saved “' + l.name + '” (' + l.tracks.length + ' songs) to your Collection.', 5000); }
    else makePlaylistFor(t);
  });


  // ---- artist page: radio, latest release, top songs, top releases, similar artists
  let artistStack = [], artistSeq = 0, artistSongs = [], artistAlbums = [];
  const art600 = function (u) { return (u || '').replace(/\d+x\d+bb/, '600x600bb').replace('100x100', '600x600'); };
  function songRow(t, i) {
    return '<button class="srow" data-act="asong" data-i="' + i + '">' + (t.art ? '<img src="' + esc(t.art) + '" alt="" loading="lazy">' : dface(t.title)) + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.artist) + '</small>' + (t.dur ? '<small>' + esc(t.dur) + '</small>' : '') + '</span>' + (t.explicit ? '<em class="expl">E</em>' : '') + '<i class="pl">&#9654;</i></button>';
  }
  function albumRow(a, i, big) {
    return '<button class="srow" data-act="aalbum" data-i="' + i + '"><img class="' + (big ? 'bigart' : '') + '" src="' + esc(a.art) + '" alt="" loading="lazy"><span><b>' + esc(a.name) + '</b><small>' + esc(a.year) + '</small><small>Album — ' + a.n + ' songs</small></span><i class="pl">&#9654;</i></button>';
  }
  // ------------------------------------------------------------------ written descriptions (Wikipedia, free, no key)
  const WP_API = 'https://en.wikipedia.org/w/api.php?format=json&origin=*&redirects=1&';
  const WP_ACT = /\b(band|musical group|duo|trio|quartet|musician|singer|rapper|DJ|songwriter|vocalist|composer|ensemble|collective|producer|guitarist|drummer|bassist|keyboardist|pianist|instrumentalist|violinist|cellist|saxophonist|trumpeter)\b/i;
  const WP_ALB = /\b(album|EP|soundtrack|mixtape|compilation|extended play)\b/i;
  const wpNz = function (x) { return String(x).toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, ''); };
  async function wpGet(q) { try { return await getJson(WP_API + q, { timeout: 12000 }); } catch (e) { await sleep(1500); return getJson(WP_API + q, { timeout: 12000 }); } }
  async function wpPages(titles) {   // several guesses at once; back come only real, non-disambiguation pages
    const j = await wpGet('action=query&prop=extracts|pageprops&ppprop=disambiguation&exintro&explaintext&exlimit=max&titles=' + enc(titles.join('|')));
    const q = j.query || {}, map = {}; (q.normalized || []).forEach(function (r) { map[r.from] = r.to; }); (q.redirects || []).forEach(function (r) { map[r.from] = r.to; });
    const by = {}; Object.values(q.pages || {}).forEach(function (p) { if (!p.missing && !(p.pageprops && p.pageprops.disambiguation) && p.extract) by[p.title] = p; });
    return titles.map(function (t) { let x = t; for (let i = 0; i < 3; i++) x = map[x] || x; return by[x]; }).filter(Boolean);
  }
  function wpTrim(text, max) {   // the first paragraphs, cut at a sentence end
    const paras = String(text).split(/\n+/).map(function (p) { return p.trim(); }).filter(Boolean); let out = '';
    for (const p of paras) { if (out && out.length + p.length > max) break; out += (out ? '\n\n' : '') + p; if (out.length >= max * 0.6) break; }
    if (out.length > max * 1.25) { const cut = out.slice(0, max), i = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n')); out = i > 200 ? cut.slice(0, i + 1) : cut + '…'; }
    // drop pronunciation guides like "(; juh-NAY-EYE-kow; born 1988)" -> "(born 1988)"
    return out.replace(/\(([^()]*)\)/g, function (m, inner) {
      const parts = inner.split(';').map(function (x) { return x.trim(); }).filter(function (x) { return x && !(/-/.test(x) && /[A-Z]{2,}/.test(x) && !/\d/.test(x)) && !/[ˈˌəɪʊæɒɔʌθð]|^\/.*\/$|pronounced|listen/i.test(x); });
      return parts.length ? '(' + parts.join('; ') + ')' : '';
    }).replace(/ {2,}/g, ' ');
  }
  async function wikiArtist(name, hint) {
    const base = name.replace(/’/g, "'"), right = function (p) { return WP_ACT.test((p.extract || '').slice(0, 260)); };
    if (hint) {   // an article that mentions the artist AND one of their songs settles two artists with the same name
      try {
        const sr = await wpGet('action=query&list=search&srlimit=5&srsearch=' + enc('"' + base + '" "' + hint.replace(/’/g, "'") + '"'));
        const ts = ((sr.query && sr.query.search) || []).map(function (x) { return x.title; }).filter(function (t) { return wpNz(t).indexOf(wpNz(base).slice(0, 6)) === 0 && !/discography|album|song|tour|live|filmography|\bEP\b/i.test(t); });
        if (ts.length) { const g = (await wpPages(ts)).filter(right); if (g[0]) return g[0]; }
      } catch (e) { /* try the guesses below */ }
    }
    const tries = [base, base + ' (band)', base + ' (musician)', base + ' (singer)', base + ' (rapper)', base + ' (group)', base + ' (duo)'].concat(['American', 'English', 'British', 'Australian', 'Canadian', 'Irish'].map(function (c) { return base + ' (' + c + ' band)'; }));
    let g = (await wpPages(tries)).filter(right); if (g[0]) return g[0];
    const o = await wpGet('action=opensearch&limit=20&search=' + enc(base + ' ('));
    const t = (o[1] || []).filter(function (x) { return /\((?:[^)]*\s)?(band|musician|singer|rapper|group|duo|DJ|singer-songwriter|trio|producer|composer)\)/i.test(x) && !/discography/i.test(x); })[0];
    if (t) { g = (await wpPages([t])).filter(right); if (g[0]) return g[0]; }
    return null;
  }
  async function wikiAlbum(album, artist) {
    const clean = album.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/\s+-\s+(single|ep)$/i, '').trim().replace(/’/g, "'"), art = artist.replace(/’/g, "'");
    if (!clean || /various artists/i.test(art)) return null;
    const right = function (p) { const e = (p.extract || '').slice(0, 500); return WP_ALB.test(e) && wpNz(e).indexOf(wpNz(art)) >= 0; };
    const tries = [clean + ' (' + art + ' album)', clean + ' (album)', clean + ' (' + art + ' EP)', clean + ' (EP)', clean, clean + ' (soundtrack)', clean + ' (live album)', clean + ' (' + art + ' live album)'];
    let g = (await wpPages(tries)).filter(right); if (g[0]) return g[0];
    try {
      const sr = await wpGet('action=query&list=search&srlimit=5&srsearch=' + enc('"' + clean + '" "' + art + '" album'));
      const ts = ((sr.query && sr.query.search) || []).map(function (x) { return x.title; }).filter(function (t) { return wpNz(t).indexOf(wpNz(clean).slice(0, 6)) === 0 && !/discography|song|tour|filmography/i.test(t); });
      if (ts.length) { g = (await wpPages(ts)).filter(right); if (g[0]) return g[0]; }
    } catch (e) { /* no description */ }
    return null;
  }
  async function wpCached(key, fn) {   // remembered for 30 days (3 days when nothing was found)
    const hit = dcGet('wp_' + key, 30 * 864e5); if (hit) return hit.none ? null : hit;
    let r = null; try { const p = await fn(); if (p) r = { title: p.title, text: wpTrim(p.extract, 1400) }; } catch (e) { return null; }
    dcSet('wp_' + key, r || { none: 1 }); return r;
  }
  function wpHtml(r) { return '<p class="wptext">' + esc(r.text).replace(/\n\n/g, '</p><p class="wptext">') + '</p><p class="hint"><a href="https://en.wikipedia.org/wiki/' + enc(r.title.replace(/ /g, '_')) + '" target="_blank" rel="noopener">Read more on Wikipedia</a> · text under CC BY-SA</p>'; }
  async function loadArtistBio(name, hint, my) {
    const box = $('#arBioBox'); box.hidden = true;
    const r = await wpCached('a_' + wpNz(name), function () { return wikiArtist(name, hint); });
    if (!r || my !== artistSeq) return;
    $('#arBio').innerHTML = wpHtml(r); box.hidden = false;
  }
  async function loadAlbumBio(l) {
    const i = l.info; if (!i || i.bio !== undefined) return;
    const r = await wpCached('b_' + wpNz(i.artist) + '_' + wpNz(l.name), function () { return wikiAlbum(l.name, i.artist); });
    i.bio = r || null; const el = $('#albBio'); if (el && plPage === l) el.innerHTML = r ? wpHtml(r) : '';
  }

  var artistIdNow = null, discog = [], discogId = null, discogFilter = 'all';
  function renderDiscog() {
    const cnt = function (k) { return k === 'all' ? discog.length : discog.filter(function (x) { return x.kindOf === k; }).length; };
    const F = [['all', 'All'], ['album', 'Albums'], ['live', 'Live'], ['small', 'Singles & EPs'], ['comp', 'Best of & compilations'], ['deluxe', 'Deluxe & remasters']].filter(function (f) { return f[0] === 'all' || cnt(f[0]); });   // only groups this artist has
    $('#brChips').innerHTML = '<div class="chiprow">' + F.map(function (f) { return '<button class="chip' + (discogFilter === f[0] ? ' on' : '') + '" data-act="chip" data-ck="disc" data-f="' + f[0] + '">' + f[1] + ' (' + cnt(f[0]) + ')</button>'; }).join('') + '</div>';
    const rows = discog.filter(function (x) { return discogFilter === 'all' || x.kindOf === discogFilter; });
    $('#brSub').textContent = rows.length ? rows.length + ' releases. Tap one to see its songs.' : 'Nothing in this group.';
    $('#brGrid').className = 'slist';
    $('#brGrid').innerHTML = rows.map(function (x) {
      return '<button class="srow" data-act="album" data-cid="' + esc(x.collectionId) + '" data-name="' + esc(x.collectionName) + '" data-artist="' + esc(x.artistName) + '"><img src="' + esc(art600(x.artworkUrl100)) + '" alt="" loading="lazy"><span><b>' + esc(x.collectionName) + '</b><small>' + esc(String(x.releaseDate || '').slice(0, 4)) + ' · ' + x.trackCount + ' songs</small></span><i class="pl">&#9654;</i></button>';
    }).join('');
  }
  // the artist's whole discography (every album, EP and single Apple lists), newest first; tap one to open its song list
  async function openDiscography(name, id) {
    pushView('browse', 'disc' + id, function () { openDiscography(name, id); });
    browseKey = 'disc' + id; showBrowse(name + ' – all releases', 'Loading…', ''); $('#brStart').parentElement.hidden = true; browseTracks = null; plPage = null;
    try {
      const j = await getJson('https://itunes.apple.com/lookup?id=' + enc(id) + '&entity=album&limit=200', { timeout: 15000 });
      const seen = {};
      discog = (j.results || []).filter(function (x) { return x.wrapperType === 'collection' && x.collectionName && !seen[x.collectionId] && (seen[x.collectionId] = 1); })
        .sort(function (x, y) { return String(y.releaseDate).localeCompare(String(x.releaseDate)); })
        .map(function (x) { const n = x.collectionName; x.kindOf = /\blive\b/i.test(n) ? 'live' : (/ - (single|ep)$/i.test(n) || (x.trackCount || 0) <= 3) ? 'small' : /greatest hits|best of|anthology|collection|essential|very best|\bhits\b|rarities/i.test(n) ? 'comp' : /remaster|deluxe|expanded|anniversary|edition|reissue/i.test(n) ? 'deluxe' : 'album'; return x; });
      discogId = id; discogFilter = 'all'; if (browseKey !== 'disc' + id) return;
      renderDiscog();
    } catch (e) { $('#brSub').textContent = 'Could not load the releases right now. Try again in a moment.'; }
  }
  $('#arAll').addEventListener('click', function () { if (artistIdNow) openDiscography($('#arName').textContent, artistIdNow); else toast('No releases found for this artist.'); });
  async function openArtist(name, id) {
    pushView('artist', name, function () { openArtist(name, id); });
    $('#viewHome').hidden = true; $('#viewPlayer').hidden = true; $('#viewBrowse').hidden = true; $('#viewArtist').hidden = false;
    if (!artistStack.length || artistStack[artistStack.length - 1].name !== name) artistStack.push({ name: name, id: id });
    const my = ++artistSeq;
    $('#arName').textContent = name; $('#arGenre').textContent = ''; $('#arArt').removeAttribute('src'); updateFavBtn();
    $('#arSongs').innerHTML = '<small class="hint">Loading…</small>'; $('#arLatest').innerHTML = ''; $('#arAlbums').innerHTML = ''; $('#arSimilar').innerHTML = '';
    artistShows(name);
    $('#arLatestBox').hidden = $('#arAlbumsBox').hidden = $('#arSimilarBox').hidden = $('#arBioBox').hidden = true; artistSongs = []; artistAlbums = [];
    window.scrollTo(0, 0);
    try {
      if (!id) { const r = await getJson(ITUNES + '?term=' + enc(name) + '&media=music&entity=musicArtist&limit=1', { timeout: 10000 }); id = r.results && r.results[0] && r.results[0].artistId; }
      artistIdNow = id;
      if (!id) { $('#arSongs').innerHTML = '<small class="hint">I could not find songs for this artist, but you can still start their radio.</small>'; }
      else {
        const L = 'https://itunes.apple.com/lookup?id=' + enc(id);
        const got = await Promise.all([getJson(L + '&entity=song&limit=25', { timeout: 12000 }), getJson(L + '&entity=album&limit=40', { timeout: 12000 })]);
        if (my !== artistSeq) return;
        const head = got[0].results && got[0].results[0];
        if (head) { $('#arName').textContent = head.artistName || name; $('#arGenre').textContent = head.primaryGenreName || ''; updateFavBtn(); }
        const seen = {};
        artistSongs = (got[0].results || []).filter(function (x) { return x.wrapperType === 'track' && x.trackName; }).filter(function (x) { const k = x.trackName.toLowerCase(); return seen[k] ? false : (seen[k] = 1); }).map(function (x) { return { artist: x.artistName, title: x.trackName, art: (x.artworkUrl100 || '').replace('100x100', '300x300'), dur: fmtDur(x.trackTimeMillis), explicit: x.trackExplicitness === 'explicit' }; });
        const seenA = {};
        artistAlbums = (got[1].results || []).filter(function (x) { return x.wrapperType === 'collection' && x.collectionName; })
          .sort(function (x, y) { return String(y.releaseDate).localeCompare(String(x.releaseDate)); })
          .filter(function (x) { const k = x.collectionName.toLowerCase().replace(/\s*[\(\[].*$/, ''); return seenA[k] ? false : (seenA[k] = 1); })
          .map(function (x) { return { name: x.collectionName, cid: x.collectionId, artist: x.artistName, art: art600(x.artworkUrl100), year: String(x.releaseDate || '').slice(0, 4), n: x.trackCount }; });
        if (artistAlbums[0]) $('#arArt').src = artistAlbums[0].art;
        $('#arSongs').innerHTML = artistSongs.length ? artistSongs.map(songRow).join('') : '<small class="hint">No songs found.</small>';
        if (artistAlbums.length) {
          $('#arLatest').innerHTML = albumRow(artistAlbums[0], 0, true); $('#arLatestBox').hidden = false;
          $('#arAlbums').innerHTML = artistAlbums.map(function (a, i) { return '<button class="tb" data-act="aalbum" data-i="' + i + '"><img class="dimg" src="' + esc(a.art) + '" alt="" loading="lazy"><b>' + esc(a.name) + '</b><small>' + esc(a.year) + '</small></button>'; }).join(''); $('#arAlbumsBox').hidden = false;
        }
      }
    } catch (e) { if (my === artistSeq) $('#arSongs').innerHTML = '<small class="hint">Could not load this artist right now. Radio still works.</small>'; }
    loadArtistBio($('#arName').textContent || name, artistSongs[0] && artistSongs[0].title, my);
    try {
      const sims = await similarFor({ name: name, mbid: '' }); if (my !== artistSeq || !sims.length) return;
      $('#arSimilar').innerHTML = sims.map(function (x) { return tileBtn('data-act="artist" data-name="' + esc(x.name) + '"', x.name, 'Artist'); }).join(''); $('#arSimilarBox').hidden = false;
    } catch (e) { /* similar artists are a bonus */ }
  }
  $('#viewArtist').addEventListener('click', function (e) {
    const b = e.target.closest('button'); if (!b) return;
    const name = $('#arName').textContent, i = Number(b.dataset.i);
    if (b.id === 'arFav') toggleFav(name);
    else if (b.dataset.act === 'favtoggle') toggleFav(b.dataset.name);
    else if (b.id === 'arRadio') startArtist(name, '');
    else if (b.id === 'arTop') { if (artistSongs.length) openList({ id: 'tmp_' + Date.now(), name: name + ' – Top songs', source: 'Artist', tracks: artistSongs }, false); }
    else if (b.dataset.act === 'asong') { if (artistSongs[i]) openList({ id: 'tmp_' + Date.now(), name: name + ' – Top songs', source: 'Artist', tracks: artistSongs }, false, i); }   // play the list on from this song, no new station
    else if (b.dataset.act === 'aalbum') playAlbum(artistAlbums[i]);
    else if (b.dataset.act === 'artist') openArtist(b.dataset.name);
  });
  $('#btnArtistBack').addEventListener('click', appBack);
  $('#discover').addEventListener('click', discoverClick); $('#brGrid').addEventListener('click', discoverClick); $('#brChips').addEventListener('click', discoverClick);
  $('#brStart').addEventListener('click', function () { if (browseStart) browseStart(); });
  $('#btnBrowseBack').addEventListener('click', appBack);
  renderDiscover(); renderStations(); renderLists();   // again now that the artwork helpers exist



  // ------------------------------------------------------------------ pick up where you left off
  var pendingResume = null, lastResumeSave = 0, resumeMem = null;   // var: used before this line runs
  const idb = {
    open: function () { return idb.p || (idb.p = new Promise(function (res, rej) { const r = indexedDB.open('seedradio', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { r.result.onclose = function () { idb.p = null; }; res(r.result); }; r.onerror = function () { idb.p = null; rej(r.error); }; })); },   // one connection, reused (it used to open a new one every few seconds while playing)
    set: async function (k, v) { try { const db = await idb.open(); db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); } catch (e) { /* ignore */ } },
    get: async function (k) { try { const db = await idb.open(); return await new Promise(function (res) { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { res(q.result); }; q.onerror = function () { res(null); }; }); } catch (e) { return null; } }
  };
  function saveResume() {
    if (!current || !mode) return;
    trackShow(false);
    let t = 0; try { t = player && playerReady ? player.getCurrentTime() : 0; } catch (e) { /* ignore */ }
    const r = { saved: Date.now(), t: Math.floor(t || 0), song: { artist: current.artist, title: current.title, art: current.art || '', key: current.key, videoId: current.videoId } };
    if (mode.kind === 'station' && st) r.station = st.id;
    else if (mode.kind === 'list') { const l = mode.list; r.list = { id: l.id, name: l.name, tmp: lists.indexOf(l) < 0 ? l.tracks.slice(0, 300) : null, order: mode.shuffle ? mode.order : null, shuffle: !!mode.shuffle, pos: Math.max(0, (current.idx || 1) - 1) }; }
    resumeMem = r; LS.set('resume', r); idb.set('resume', r); lastResumeSave = Date.now();
    if (window.SRSync && SRSync.nowPush) SRSync.nowPush(r, document.visibilityState === 'hidden');
  }
  setInterval(function () { if (playerState === YT_STATE.PLAYING && Date.now() - lastResumeSave > 5000) saveResume(); }, 2000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') saveResume(); });
  window.addEventListener('pagehide', saveResume);
  function getResume() { let r = resumeMem; const l = LS.get('resume', null); if (l && (!r || l.saved > r.saved)) r = l; return r && r.song && Date.now() - r.saved < 14 * 864e5 ? r : null; }
  idb.get('resume').then(function (r) { if (r && r.song && (!getResume() || getResume().saved < r.saved)) { resumeMem = r; renderResume(); } });   // the backup copy, if the main one is missing
  function fmtT(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function renderResume() {
    const el = $('#dcResume'), r = getResume(); if (!el) return;
    if (!r || mode) { el.innerHTML = ''; return; }
    el.innerHTML = '';   // no card on Home: the bottom bar shows the song, paused, and its play button picks it up
    // the small player at the bottom shows it too, paused, like a music app
    paintSong(r.song.title, r.song.artist, r.song.art || ytThumb(r.song.videoId)); setPlayIcon(false);
  }
  async function doResume() {
    const r = getResume(); if (!r) return;
    const song = r.song; pendingResume = { key: song.key, t: Math.max(0, r.t - 1) };
    try {
      if (r.list) {
        let l = lists.find(function (x) { return x.id === r.list.id; }) || { id: r.list.id, name: r.list.name, source: 'Resumed', tracks: r.list.tmp || [] };
        const same = function (i) { const t = l.tracks[i]; return t && C.trackKey(t.artist, t.title) === song.key; };
        let pos = r.list.pos, order = r.list.order;
        if (order && order.length === l.tracks.length && same(order[pos])) { await openList(l, true, pos, order); return; }
        if (!order && same(pos)) { await openList(l, false, pos); return; }
        const at = l.tracks.findIndex(function (t) { return C.trackKey(t.artist, t.title) === song.key; });   // the playlist changed: find the song again
        if (at >= 0) { await openList(l, false, at); return; }
      } else if (r.station) {
        const s0 = stations.find(function (x) { return x.id === r.station; });
        if (s0) { await openStation(s0, { artist: song.artist, title: song.title, art: song.art }); return; }
      }
      await playSong({ artist: song.artist, title: song.title, art: song.art });
    } catch (e) { toast('Could not resume that right now.'); }
  }

  // opened from the car shortcut (?resume=1): carry on where you left off; if the phone refuses to start sound by itself, show one big button
  function showBigResume() {
    if ($('#bigResume')) return; const r = getResume(); if (!r) return;
    const b = document.createElement('button'); b.id = 'bigResume'; b.type = 'button'; b.className = 'primary';
    b.style.cssText = 'position:fixed;inset:20% 8% auto 8%;z-index:9997;padding:28px 12px;font-size:1.3rem;border-radius:18px;box-shadow:0 8px 30px rgba(0,0,0,.5)';
    b.textContent = '▶ Tap to resume: ' + r.song.title; b.addEventListener('click', function () { b.remove(); if (playerState !== YT_STATE.PLAYING) doResume(); }); document.body.appendChild(b);
  }
  function autoResumeFromLink() {
    if (!/[?&]resume=1\b/.test(location.search)) return;
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    if (!getResume()) return;
    doResume(); setTimeout(function () { if (playerState !== YT_STATE.PLAYING) showBigResume(); }, 6000);
  }
  setTimeout(autoResumeFromLink, 1500);

  // ------------------------------------------------------------------ night top-up: spend leftover look-ups on songs you will likely play
  const ptMin = function () { const p = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false }).split(':'); return (Number(p[0]) % 24) * 60 + Number(p[1]); };
  const hourPT = function () { return Number(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hour12: false })) % 24; };
  let prefetching = false, prefetchStop = false;
  function prefetchSay(msg) { const el = $('#prefetchMsg'); if (el) el.textContent = msg; }
  async function prefetchCandidates() {
    const out = [], seen = {};
    const add = function (artist, title) { const k = C.trackKey(artist, title); if (!k || seen[k] || ytCache[k]) return; seen[k] = 1; out.push({ artist: artist, title: title }); };
    lists.filter(function (l) { return !l.pod && !l.show; }).sort(function (a, b) { return (b.added || 0) - (a.added || 0); }).forEach(function (l) { l.tracks.slice(0, 300).forEach(function (t) { add(t.artist, t.title); }); });   // 1: songs already waiting in your playlists
    const aff = {};                                                                                                                                                              // 2: favorite artists' popular songs you have not played yet
    Object.keys(hist).forEach(function (k) { const h = hist[k], ak = C.norm(h.a); (aff[ak] = aff[ak] || { name: h.a, n: 0 }).n += heard(h); });
    stations.forEach(function (s) { Object.values(s.artists).filter(function (a) { return a.seed; }).forEach(function (a) { const ak = C.norm(a.name); (aff[ak] = aff[ak] || { name: a.name, n: 0 }).n += 2; }); });
    const fav = Object.values(aff).sort(function (a, b) { return b.n - a.n; }).slice(0, 8);
    for (const f of fav) {
      try { const tr = await tracksFor({ key: C.norm(f.name), name: f.name, mbid: '' }); tr.slice(0, 15).forEach(function (t) { if (!hist[C.trackKey(f.name, t.title)]) add(f.name, t.title); }); } catch (e) { /* skip this artist */ }
    }
    return out;
  }
  async function prefetchSongs(manual) {
    if (prefetching) return; if (!settings.ytKey) { prefetchSay('Add your YouTube key first.'); return; }
    prefetching = true; prefetchStop = false; let done = 0; const day0 = ptDate();
    const reserve = manual ? 2 : 0;                     // the late-night run spends everything; a quota error from YouTube is what stops it
    try {
      prefetchSay('Looking for songs to pre-load…');
      const cands = await prefetchCandidates();
      if (!cands.length) { prefetchSay('Nothing new to pre-load: your playlists and favorite artists are already covered.'); return; }
      for (const c of cands) {
        const u = usage();
        if (prefetchStop || u.out || u.n >= 100 - reserve || ptDate() !== day0) break;   // stop at midnight: tomorrow's look-ups are not leftovers
        if (!manual && document.visibilityState !== 'visible') break;
        const before = usage().n;
        try { const v = await resolveVideo(c.artist, c.title, 'night'); if (v) done++; } catch (e) { break; }
        prefetchSay('Pre-loaded ' + done + ' songs (' + usage().n + ' of about 100 look-ups used today)…');
        if (usage().n > before) await sleep(1200);
      }
      prefetchSay('Pre-loaded ' + done + ' songs. ' + usage().n + ' of about 100 look-ups used today.');
      LS.set('prefetchLast', { day: ptDate(), n: done });
    } finally { prefetching = false; }
  }
  function maybeAutoPrefetch() {
    if (settings.prefetch === false || !settings.ytKey || prefetching || document.visibilityState !== 'visible') return;
    if (ptMin() < 23 * 60 + 55) return;                // only in the last five minutes before the midnight Pacific reset, when the leftovers would otherwise be wasted
    const u = usage(); if (u.out || u.n >= 100) return;
    prefetchSongs(false);
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') setTimeout(maybeAutoPrefetch, 20000); });
  setTimeout(maybeAutoPrefetch, 30000); setInterval(maybeAutoPrefetch, 60000);
  $('#btnPrefetch').addEventListener('click', function () { prefetchSongs(true); });
  $('#btnPrefetchStop').addEventListener('click', function () { prefetchStop = true; });

  // ------------------------------------------------------------------ settings dialog
  function renderStorageInfo() {
    let bytes = 0; try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('sr.') === 0) bytes += (k.length + (localStorage.getItem(k) || '').length) * 2; }); } catch (e) { /* ignore */ }
    const r = getResume(), el = $('#storageInfo'); if (!el) return;
    let big = ''; try { big = Object.keys(localStorage).filter(function (k) { return k.indexOf('sr.') === 0; }).map(function (k) { return { k: k.slice(3), n: (localStorage.getItem(k) || '').length * 2 }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 3).map(function (o) { return o.k + ' ' + (o.n / 1048576).toFixed(2) + ' MB'; }).join(', '); } catch (e) { /* ignore */ }
    el.textContent = (big ? 'Biggest: ' + big + '. ' : '') + 'Storage on this device: about ' + (bytes / 1048576).toFixed(1) + ' MB of roughly 5 MB. ' + (r ? 'Saved place: “' + r.song.title + '” at ' + fmtT(r.t) + ' (' + Math.max(0, Math.round((Date.now() - r.saved) / 60000)) + ' min ago).' : 'No saved place yet. Play a song for a few seconds.');
  }
  const SET_TITLES = { import: 'Add a playlist', export: 'Export', youtube: 'Song look-ups', playback: 'Music & playback', appearance: 'Appearance', partner: 'Partner', shortcuts: 'Shortcuts (iPhone)', advanced: 'Advanced' };
  const THEME_NAMES = { system: 'Match my system', dark: 'Dark', light: 'Light' }, VARIETY_NAMES = { familiar: 'Familiar', balanced: 'Balanced', adventurous: 'Adventurous' };
  function setPage(name) {
    document.querySelectorAll('#settings .spage').forEach(function (p) { p.hidden = p.dataset.page !== (name || 'main'); });
    $('#setTitle').textContent = name ? SET_TITLES[name] : 'Settings'; $('#setBack').hidden = !name; $('#setScroll').scrollTop = 0;
    if (name === 'youtube') renderUsage();
    if (name === 'import' || name === 'export') fillExportPick();
    if (name === 'shortcuts' && !settings.phoneSeen) { settings.phoneSeen = true; LS.set('settings', settings); renderSetup(); }
    if (!name) renderSetup();
  }
  // "Get set up": the few things a new person needs, most important first; each opens the right page
  function renderSetup() {
    const card = $('#setupCard'); if (!card) return;
    const mine = lists.filter(function (l) { return l.source !== 'Made for you'; }), ios = /iPhone|iPad/.test(navigator.userAgent);
    const steps = [
      { k: 'youtube', t: 'Add your YouTube key', s: 'Needed to find and play songs', done: !!settings.ytKey },
      { k: 'import', t: 'Bring in your music', s: 'Playlists from Spotify, Pandora and more', done: mine.length > 0 || favs.length > 0 || stations.length > 0 },
      { k: 'playback', t: 'Choose your radio style', s: 'Familiar, balanced or adventurous', done: !!settings.styleSet }
    ];
    if (ios) steps.push({ k: 'shortcuts', t: 'Add Wavelength to your Home Screen', s: 'Shortcuts and Siri', done: !!navigator.standalone || !!settings.phoneSeen });
    const n = steps.filter(function (x) { return x.done; }).length;
    card.hidden = n === steps.length;
    card.innerHTML = '<div class="setuphead"><b>Get set up</b><small>' + n + ' of ' + steps.length + ' done</small></div><div class="setupbar"><i style="width:' + Math.round(100 * n / steps.length) + '%"></i></div>' +
      steps.map(function (x) { return '<button type="button" class="setrow' + (x.done ? ' done' : '') + '" data-go="' + x.k + '"><span class="check' + (x.done ? ' on' : '') + '">✓</span><span class="lab"><b>' + esc(x.t) + '</b><small>' + esc(x.s) + '</small></span></button>'; }).join('');
    const set = function (k, v) { const el = document.querySelector('[data-detail="' + k + '"]'); if (el) el.textContent = v; };
    set('import', mine.length ? mine.length + (mine.length === 1 ? ' playlist' : ' playlists') : '');
    set('youtube', settings.ytKey ? 'Key saved' : 'Needed');
    set('playback', VARIETY_NAMES[settings.variety] || '');
    set('appearance', THEME_NAMES[settings.theme || 'system'] || '');
    set('partner', window.SRPartner && SRPartner.linked && SRPartner.linked() ? 'Linked' : 'Not linked');
  }
  document.addEventListener('sr-account', function () { renderSetup(); });
  function openSettings(page) {
    $('#setYt').value = settings.ytKey; $('#setLf').value = settings.lfKey; $('#setAlg').value = settings.lbAlg;
    $('#setTheme').value = settings.theme || 'system';
    $('#setPre').checked = settings.prefetch !== false; $('#setVariety').value = settings.variety; $('#setWake').checked = !!settings.wakeLock;
    $('#diag').innerHTML = ''; renderUsage(); renderStorageInfo(); fillExportPick();
    setPage(typeof page === 'string' ? page : null);
    $('#settings').showModal();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // no auto-focus: it would pop the keyboard up on a phone
  }
  let savedTimer = 0;
  function saveSettings(quiet) {
    const oy = settings.ytKey, ol = settings.lfKey, oa = settings.lbAlg;
    settings.ytKey = $('#setYt').value.trim(); settings.lfKey = $('#setLf').value.trim(); settings.lbAlg = $('#setAlg').value.trim();
    if (oy !== settings.ytKey || ol !== settings.lfKey || oa !== settings.lbAlg) { settings.keysU = Date.now(); if (window.SRSync && SRSync.touch) SRSync.touch(); }
    settings.prefetch = $('#setPre').checked; settings.theme = $('#setTheme').value; settings.variety = $('#setVariety').value; settings.wakeLock = $('#setWake').checked;
    LS.set('settings', settings);
    const u = usage(); if (u.out && settings.ytKey) { u.out = false; LS.set('ytUsage', u); }
    if (!quiet) toast('Saved.');
    const tag = $('#setSaved'); if (tag) { tag.textContent = 'Saved'; tag.classList.add('on'); clearTimeout(savedTimer); savedTimer = setTimeout(function () { tag.classList.remove('on'); }, 1400); }
    renderStations(); renderUsage(); renderSetup();
  }
  // polished-app behavior: changes save themselves
  (function wireSettingsSheet() {
    const dlg = $('#settings'); let t = 0;
    dlg.addEventListener('click', function (e) {
      const g = e.target.closest('[data-go]'); if (g) { setPage(g.dataset.go); return; }
      if (e.target.closest('#setBack')) setPage(null);
      else if (e.target.closest('#setClose')) dlg.close();
    });
    dlg.addEventListener('input', function (e) { if (e.target.matches('#setYt,#setLf,#setAlg')) { clearTimeout(t); t = setTimeout(function () { saveSettings(true); }, 600); } });
    dlg.addEventListener('change', function (e) {
      if (!e.target.matches('#setYt,#setLf,#setAlg,#setTheme,#setVariety,#setWake,#setPre')) return;
      if (e.target.id === 'setVariety') settings.styleSet = true;
      saveSettings(true);
    });
    dlg.addEventListener('close', function () { clearTimeout(t); saveSettings(true); });
  })();

  async function runDiagnostics() {
    saveSettings(true);
    const ul = $('#diag'); ul.innerHTML = '';
    const line = function (ok, text) { const li = document.createElement('li'); li.className = ok ? 'ok' : 'bad'; li.textContent = (ok ? '✓ ' : '✗ ') + text; ul.appendChild(li); };
    const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
    try { const l = await searchArtists('Radiohead'); line(l.length > 0, 'Artist directory (MusicBrainz): ' + (l.length ? 'working' : 'no results')); } catch (e) { line(false, 'Artist directory (MusicBrainz): ' + (e.message || 'failed')); }
    try { const r = await similarArtists({ name: 'Radiohead', mbid: radiohead }); line(r.list.length > 0, 'Similar artists: ' + (r.list.length ? r.list.length + ' found via ' + r.source : 'none found')); } catch (e) { line(false, 'Similar artists: ' + (e.message || 'failed')); }
    try { const t = await tracksFor({ key: 'radiohead-diag', name: 'Radiohead', mbid: radiohead }); delete trackCache['radiohead-diag']; line(t.length > 0, 'Song lists (iTunes): ' + (t.length ? t.length + ' songs found' : 'none found')); } catch (e) { line(false, 'Song lists (iTunes): ' + (e.message || 'failed')); }
    if (settings.ytKey) {
      try { const r = await searchYouTubeApi('Radiohead Creep'); line(r.length > 0, 'YouTube key: ' + (r.length ? 'working' : 'valid but no results')); }
      catch (e) { const reason = (e.body && e.body.error && e.body.error.errors && e.body.error.errors[0] && e.body.error.errors[0].reason) || e.status || e.message; line(false, 'YouTube key: ' + reason); }
    } else line(false, 'YouTube key: not entered yet');
    try { const r = await searchPiped('Radiohead Creep'); line(r.length > 0, 'Keyless YouTube backup (Piped): ' + (r.length ? 'working right now' : 'not available right now (normal)')); } catch (e) { line(false, 'Keyless backup: unavailable'); }
    line(!!(window.YT && window.YT.Player) || true, 'Player: loads when you start a station');
    renderUsage();
  }

  function copySetupLink() {
    saveSettings();
    if (!settings.ytKey) { toast('Enter and save your YouTube key first.'); return; }
    const link = location.origin + location.pathname + '#setup=' + enc(btoa(JSON.stringify({ yt: settings.ytKey, lf: settings.lfKey })));
    (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(function () { toast('Link copied. Open it once on your phone to copy your setup there.'); }, function () { window.prompt('Copy this link:', link); });
  }

  // ------------------------------------------------------------------ wiring
  $('#seedForm').addEventListener('submit', function (e) {
    e.preventDefault(); clearTimeout(searchTimer); const q = $('#seedInput').value.trim(); if (!q) return;
    if (searchKind !== 'music') { renderAlt(); $('#seedInput').blur(); return; }
    addRecent(q); searchFor(q);
  });
  $('#btnTune').addEventListener('click', function () { if (st) openBuilder(st); });
  $('#stClose').addEventListener('click', function () { $('#stDlg').close(); });
  $('#stDlg').addEventListener('close', function () { sbOpen++; delete $('#stGo').dataset.busy; });
  $('#stGo').addEventListener('click', saveBuilder);
  $('#stQ').addEventListener('input', function (e) { clearTimeout(sbTimer); const q = e.target.value.trim(); sbTimer = setTimeout(function () { sbSearch(q); }, 500); });
  $('#stForm').addEventListener('submit', function (e) { e.preventDefault(); clearTimeout(sbTimer); sbSearch($('#stQ').value.trim()); });
  $('#stForm').addEventListener('click', function (e) { const b = e.target.closest('[data-name]'); if (b && !$('#stGo').dataset.busy) sbToggle(b.dataset.name); });
  $('#stationList').addEventListener('click', function (e) {
    const del = e.target.closest('[data-del]'), go = e.target.closest('[data-id]'), ed = e.target.closest('[data-edit]');
    if (ed) { const s = stations.find(function (x) { return x.id === ed.dataset.edit; }); if (s) openBuilder(s); }
    else if (del) {
      if (!confirm('Delete this station?')) return;
      stations = stations.filter(function (s) { return s.id !== del.dataset.del; }); LS.set('stations', stations); renderStations();
    } else if (go) { const s = stations.find(function (x) { return x.id === go.dataset.id; }); if (s) openStation(s); }
  });
  $('#btnBack').addEventListener('click', appBack);
  const likeBtn = $('#btnLike'); if (likeBtn) likeBtn.addEventListener('click', function () { toggleLike(current); });
  const favShuf = $('#favShuffle'); if (favShuf) favShuf.addEventListener('click', shuffleFavorites);
  const npFavBtn = $('#btnFavNp'); if (npFavBtn) npFavBtn.addEventListener('click', function () { const psh = podShowNow(); if (psh) { togglePodFollow(psh); return; } const n = ($('#npArtist').textContent || '').trim(); if (n) toggleFav(n); });
  $('#favList').addEventListener('click', function (e) {
    const un = e.target.closest('[data-unfav]'), go = e.target.closest('[data-fav]');
    if (un) { const f = favs.find(function (x) { return x.id === un.dataset.unfav; }); if (f) toggleFav(f.name); }
    else if (go) { const f = favs.find(function (x) { return x.id === go.dataset.fav; }); if (f) { artistStack = []; openArtist(f.name); } }
  });
  const onListClick = function (e) {
    const get = function (k) { const b = e.target.closest('[' + k + ']'); return b ? lists.find(function (l) { return l.id === b.getAttribute(k); }) : null; };
    let l;
    if ((l = get('data-pl'))) openPlaylistPage(l);
    else if ((l = get('data-shuf'))) openList(l, true);
    else if ((l = get('data-rad'))) radioFromList(l);
    else if ((l = get('data-dellist'))) { if (confirm('Delete the playlist “' + l.name + '”?')) { lists = lists.filter(function (x) { return x !== l; }); saveLists(); } }
  };
  $('#listList').addEventListener('click', onListClick); $('#podListList').addEventListener('click', onListClick); $('#showListList').addEventListener('click', onListClick);
  // import lives in Settings; once a playlist is added, close Settings so the result is visible
  // where a file came from: a TuneMyMusic export ends its header with e.g. 'Spotify - id'; else look in the file name
  function detectSource(text, fileName) {
    const m = /,\s*"?([A-Za-z][\w .&']*?) - id"?\s*(\r?\n|$)/i.exec(String(text).slice(0, 600));
    if (m) return m[1].trim();
    const n = /(spotify|pandora|apple music|youtube music|youtube|tidal|amazon music|deezer|soundcloud|napster|lastfm|last\.fm)/i.exec(fileName || '');
    return n ? n[1].replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : 'Imported';
  }
  // export: one CSV in the same layout TuneMyMusic uses, so other services can read it
  const csvCell = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
  function libraryCsv(which) {
    const rows = ['Track name,Artist name,Album,Playlist name,Type,ISRC'];
    lists.filter(function (l) { return which === 'all' ? l.source !== 'Made for you' && !l.pod && !l.show : l.id === which; }).forEach(function (l) { l.tracks.forEach(function (t) { rows.push([t.title, t.artist, '', l.name, l.liked ? 'Favorite' : 'Playlist', ''].map(csvCell).join(',')); }); });
    if (which === 'all') favs.forEach(function (f) { rows.push([f.name, '', '', 'Favorite Artists', 'Artist', ''].map(csvCell).join(',')); });
    if (which === 'all') stations.forEach(function (s) { Object.values(s.artists).filter(function (a) { return a.seed; }).forEach(function (a) { rows.push([a.name, '', '', 'Stations', 'Artist', ''].map(csvCell).join(',')); }); });
    return rows.join('\r\n') + '\r\n';
  }
  function fillExportPick() {
    const sel = $('#expPick'); if (!sel) return;
    sel.innerHTML = '<option value="all">Everything (playlists, favorite artists, stations)</option>' + lists.map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.name) + ' (' + l.tracks.length + ')</option>'; }).join('');
  }
  // after an import, close Settings and show the new playlist in My Collection > Playlists (it used to be easy to miss)
  const importDone = function (l) {
    if (!l) return l;
    $('#settings').close(); setTab('collection');
    const chip = document.querySelector('#chips [data-f="' + (l.favs ? 'artists' : 'lists') + '"]'); if (chip) chip.click();
    if (l.id) setTimeout(function () { const b = document.querySelector('[data-pl="' + l.id + '"]'); if (b) { b.scrollIntoView({ block: 'center' }); b.classList.add('flash'); } }, 150);
    return l;
  };
  const onEl = function (sel, ev, fn) { const el = $(sel); if (el) el.addEventListener(ev, fn); };   // a stale page missing a new element must not stop the tabs working
  onEl('#impSave', 'click', function () {
    const txt = $('#impText').value; if (!txt.trim()) { toast('Paste your songs into the box first.'); return; }
    importFromText(txt, $('#impName').value.trim(), 'Pasted').then(function (l) { if (l) { $('#impText').value = ''; $('#impName').value = ''; } return importDone(l); });
  });
  onEl('#expCsv', 'click', function () {
    const which = $('#expPick').value, one = lists.find(function (l) { return l.id === which; });
    if (!lists.length && !stations.length) { toast('Nothing to export yet.'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([libraryCsv(which)], { type: 'text/csv;charset=utf-8' }));
    a.download = (one ? one.name.replace(/[^\w\- ]+/g, '').trim() || 'playlist' : 'Wavelength Library') + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('Saved ' + a.download + '. Look in your Downloads folder (on an iPhone, the Files app).', 7000);
  });
  onEl('#impPick', 'click', function () { $('#impFile').click(); });
  onEl('#impFile', 'change', function (e) {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    f.text().then(function (t) { return importFromText(t, '', detectSource(t, f.name), f.name.replace(/\.[^.]+$/, '')); }).then(importDone).catch(function () { toast('Could not read that file.'); });
    e.target.value = '';
  });
  $('#expLink').addEventListener('click', exportLink);
  $('#expJson').addEventListener('click', function () { download(exportList.name, PIO.toJSON(exportList), 'application/json'); });
  $('#expTxt').addEventListener('click', function () { download(exportList.name, PIO.toText(exportList), 'text/plain'); });
  $('#expCopy').addEventListener('click', function () { copyText(PIO.toText(exportList), 'List copied.', 'Copy this list:'); });
  $('#expClose').addEventListener('click', function () { $('#exportDlg').close(); });
  // left/right arrows on rows that scroll sideways (for mouse users; phones just swipe)
  (function rowArrows() {
    function wrap(el) {
      el.dataset.rs = '1';
      const w = document.createElement('div'), l = document.createElement('button'), r = document.createElement('button');
      w.className = 'rswrap'; l.className = 'rsbtn l'; r.className = 'rsbtn r'; l.type = r.type = 'button';
      const ch = function (d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'; };
      l.innerHTML = ch('M15 4 L7 12 L15 20'); r.innerHTML = ch('M9 4 L17 12 L9 20'); l.setAttribute('aria-label', 'Scroll left'); r.setAttribute('aria-label', 'Scroll right');
      el.replaceWith(w); w.append(el, l, r);
      const upd = function () { const max = el.scrollWidth - el.clientWidth; l.hidden = el.scrollLeft < 8; r.hidden = max < 8 || el.scrollLeft > max - 8; };
      l.addEventListener('click', function () { el.scrollBy({ left: -el.clientWidth * 0.8, behavior: 'smooth' }); });
      r.addEventListener('click', function () { el.scrollBy({ left: el.clientWidth * 0.8, behavior: 'smooth' }); });
      el.addEventListener('scroll', upd, { passive: true });
      if (window.ResizeObserver) new ResizeObserver(upd).observe(el);
      upd(); setTimeout(upd, 600);
    }
    let pending = false;
    function scan() { pending = false; document.querySelectorAll('.rowscroll:not([data-rs]), .chiprow:not([data-rs])').forEach(wrap); }
    new MutationObserver(function () { if (!pending) { pending = true; requestAnimationFrame(scan); } }).observe(document.body, { childList: true, subtree: true });
    scan();
  })();
  $('#btnSettings').addEventListener('click', function () { openSettings(); });
  $('#nudgeOpen').addEventListener('click', function () { openSettings('youtube'); });
  // theme and layout apply the moment you change them
  $('#setTheme').addEventListener('change', function (e) { settings.theme = e.target.value; LS.set('settings', settings); applyTheme(); });
  $('#btnTest').addEventListener('click', runDiagnostics);
  $('#btnCopyLink').addEventListener('click', copySetupLink);
  $('#btnFree').addEventListener('click', function () { Object.keys(localStorage).filter(function (k) { return /^sr\.(dc_|artc$|tracks$|gscore$)/.test(k); }).forEach(function (k) { localStorage.removeItem(k); }); toast('Freed up space. Suggestions will rebuild.'); renderStorageInfo(); });
  $('#btnClear').addEventListener('click', function () { Object.keys(ytCache).forEach(function (k) { delete ytCache[k]; }); Object.keys(trackCache).forEach(function (k) { delete trackCache[k]; }); LS.del('ytc'); LS.del('tracks'); LS.del('badIds'); toast('Cleared.'); });
  $('#btnNext').addEventListener('click', skip);
  $('#colSort').value = colSort;
  $('#colSort').addEventListener('change', function (e) { colSort = e.target.value; localStorage.setItem('sr.colSort', JSON.stringify(colSort)); renderStations(); renderLists(); });
  $('#btnCreate').addEventListener('click', function () { openBuilder(null); });
  $('#btnShuffleSt').addEventListener('click', function () { if (!stations.length) { toast('You do not have any stations yet. Tap New station.'); return; } openStation(stations[Math.floor(Math.random() * stations.length)]); });
  onEl('#homeLink', 'click', function (e) { e.preventDefault(); setTab('home'); window.scrollTo(0, 0); });
  $('#tabs').addEventListener('click', function (e) { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  $('#chips').addEventListener('click', function (e) { const b = e.target.closest('[data-f]'); if (!b) return; document.body.dataset.filter = b.dataset.f; $('#chips').querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); }); $('#btnNewList').hidden = b.dataset.f !== 'lists'; $('#btnCreate').hidden = b.dataset.f === 'lists'; });
  $('#miniOpen').addEventListener('click', function () { if (!mode && getResume()) doResume(); else setTab('now'); });
  $('#miniPlay').addEventListener('click', function () { if (!mode && getResume()) doResume(); else playPause(); }); $('#miniNext').addEventListener('click', skip);
  $('#btnPrev').addEventListener('click', prev);
  $('#btnPlay').addEventListener('click', playPause);
  $('#btnDown').addEventListener('click', function () { thumbs('down'); });

  renderStations(); renderLists(); renderUsage(); renderShowsEverywhere();
  if (homeTab() === 'concerts') setHomeTab('concerts');   // the app can open straight onto Concerts
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline shell is optional */ });
  }
  // optional account + sync (see sync.js); merged data comes back through apply()
  if (window.SRSync && SRSync.init) SRSync.init({
    getCache: function () { return ytCache; },
    freeSpace: freeStorage,
    saveFailed: function () { return !!(LS.bad.lists || LS.bad.stations || LS.bad.favs || LS.bad.shows); },
    onRemoteNow: function (d) { if (mode) return; const mine = getResume(); if (!mine || d.saved > mine.saved + 5000) { resumeMem = d; renderResume(); } },
    getHist: function () { return hist; },
    applyHist: function (h) { hist = h; LS.set('hist', hist); },
    cacheMerge: function (rows) { let n = 0; rows.forEach(function (r) { if (String(r.key).indexOf('co|') === 0) { addShared(r); return; } if (!ytCache[r.key] && !badIds[r.video_id]) { ytCache[r.key] = { id: r.video_id, alts: r.alts || [], t: Date.now() }; n++; } }); if (n) saveYtCache(); },
    get: function () { return { lists: lists, stations: stations, favs: favs, shows: shows }; },
    getKeys: function () { return { yt: settings.ytKey || '', lf: settings.lfKey || '', alg: settings.lbAlg || '', u: settings.keysU || 0 }; },
    applyKeys: function (k) {
      if (settings.ytKey === (k.yt || '') && settings.lfKey === (k.lf || '') && settings.lbAlg === (k.alg || '') && settings.keysU === k.u) return;
      settings.ytKey = k.yt || ''; settings.lfKey = k.lf || ''; settings.lbAlg = k.alg || ''; settings.keysU = k.u || 0; LS.set('settings', settings);
      if ($('#setYt')) { $('#setYt').value = settings.ytKey; $('#setLf').value = settings.lfKey; $('#setAlg').value = settings.lbAlg; }
      renderSetup(); renderStations();
    },
    apply: function (d) {
      LS.quiet = true; lists = d.lists; stations = d.stations; if (d.favs) { favs = d.favs; LS.set('favs', favs); } if (d.shows) { shows = d.shows; LS.set('shows', shows); } LS.set('lists', lists); LS.set('stations', stations); LS.quiet = false;
      if (st && !st.temp) { const s = stations.find(function (x) { return x.id === st.id; }); if (s) st = s; }
      if (plPage) { const p = lists.find(function (x) { return x.id === plPage.id; }); if (p && p !== plPage) { plPage = p; if (browseKey === 'pl' + p.id) renderPlaylistRows(p); } }   // the open playlist page must edit the copy that gets saved
      pruneOldStations();
      renderLists(); renderStations(); renderFavs(); renderDiscover(); renderShowsEverywhere();
    }
  });
  if (window.SRPartner) SRPartner.init({
    norm: C.norm, today: ptDate, hash: hashStr, seededRand: seededRand, pickWeighted: pickWeighted, getHist: function () { return hist; },
    lists: function () { return lists; }, current: function () { return current; }, playSong: playSong, openList: openPlaylistPage, openArtist: function (n) { artistStack = []; openArtist(n); },
    saveMix: saveMix, MIXES: MIXES, toast: toast, rerenderHome: function () { renderMixRow(); }, rerenderMixOnly: function () { renderMixRow(); renderLists(); }
  });
  window.__seedRadio = { get st() { return st; }, get mode() { return mode; }, get lists() { return lists; }, get queue() { return queue; }, get current() { return current; }, skip: skip, addShared: addShared };
  pruneOldStations();
  try {
    const npUrl = function () { const t = localStorage.getItem('sr.npToken'); return t ? SR_SYNC.url + '/functions/v1/nowplaying?t=' + t : ''; };
    const here = location.origin + location.pathname;
    const fillPrompts = function () {
      const siri = npUrl();
      $('#pr1').value = 'Make a shortcut named Wavelength that opens this link: brave://open-url?url=' + encodeURIComponent(here) + '  Then add it to my Home Screen.';
      $('#pr2').value = 'Make a personal automation that runs immediately, with no asking, when my car\'s Bluetooth connects. It should open this link: brave://open-url?url=' + encodeURIComponent(here + '?resume=1');
      $('#pr3').value = siri ? 'Make a shortcut named Wavelength that gets the contents of this URL: ' + siri + '  and then speaks the text it returns out loud.' : '';
      $('#siriOff').hidden = !!siri; $('#siriOn').hidden = !siri;
    };
    fillPrompts();
    $('#btnSiriOn').addEventListener('click', function () {
      if (!(window.SRSync && SRSync.user && SRSync.user())) { toast('Sign in first (Settings > Account & sync).'); return; }
      const a = new Uint8Array(18); crypto.getRandomValues(a); localStorage.setItem('sr.npToken', Array.from(a, function (x) { return x.toString(16).padStart(2, '0'); }).join(''));
      fillPrompts(); const r = getResume(); if (SRSync.nowPush) SRSync.nowPush(r || {}, true);
      $('#siriMsg').textContent = 'Turned on. Tap Test it.';
    });
    document.querySelectorAll('[data-copy]').forEach(function (b) { b.addEventListener('click', function () { const el = $('#' + b.dataset.copy); (navigator.clipboard ? navigator.clipboard.writeText(el.value) : Promise.reject()).then(function () { toast('Copied. Paste it into Shortcuts.'); }, function () { el.select(); toast('Select and copy the text shown.'); }); }); });
    $('#btnSiriTest').addEventListener('click', async function () { $('#siriMsg').textContent = 'Asking…'; try { const r = await fetch(npUrl()); $('#siriMsg').textContent = r.ok ? (function (t) { return 'Siri would say: ' + t + (/^Nothing is playing/.test(t) ? ' (Play a song for 15 seconds, then tap Test it again. The answer updates as songs play.)' : ''); })(await r.text()) : r.status === 404 ? 'The nowplaying function is not in Supabase yet (error 404). Add it under Edge Functions, name it exactly nowplaying.' : 'Something went wrong (error ' + r.status + ').'; } catch (e) { $('#siriMsg').textContent = 'Could not reach Supabase. Check your connection.'; } });
  } catch (e) { /* ignore */ }
  try { var av = document.getElementById('appVer'); if (av) av.textContent = 'v' + APP_VER; } catch (e) { /* ignore */ }
})();
