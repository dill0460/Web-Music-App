/* Wavelength – optional account + sync (Supabase). Keeps each person's playlists and stations in their own
   private row, so they follow you between computer and phone. Does nothing until sync-config.js is filled in. */
(function (root) {
  'use strict';
  var KINDS = ['lists', 'stations', 'favs', 'shows'], PREFIX = { lists: 'pl_', stations: 'st_', favs: 'fa_', shows: 'sh_' };

  // ---------- pure merge (tested in tests/sync.test.js) ----------
  // local/remote: {lists:[], stations:[], gone:{id:ts}}   snap: {id: jsonString} from the last successful sync
  // lastPlayed / touched change when you merely play or open something, so they must not count as an edit ("all" = the older fingerprint, which included them)
  function strip(it, all) { var c = Object.assign({}, it); delete c.u; if (!all) { delete c.lastPlayed; delete c.touched; } return JSON.stringify(c); }
  // the snapshot keeps a short fingerprint of each item instead of a full copy (full copies filled up phones' storage)
  function h32(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  // shortcut: "o" accepts snapshots saved before v140, drop it once every device has synced on v140
  function same(snapVal, it) { var s = strip(it), o = strip(it, true); return snapVal === s || snapVal === h32(s) || snapVal === o || snapVal === h32(o); }
  function merge(local, remote, snap, now) {
    // deletion notes: the newest one wins (an old note left on one device must not undo a newer delete made on another)
    var gone = Object.assign({}, remote.gone || {}), lg = local.gone || {};
    Object.keys(lg).forEach(function (id) { if (!(gone[id] > lg[id])) gone[id] = lg[id]; });
    var out = { gone: gone };
    KINDS.forEach(function (k) {
      var byId = {};
      (remote[k] || []).forEach(function (it) { byId[it.id] = it; });
      (local[k] || []).forEach(function (it) {
        if (!same(snap[it.id], it)) it.u = now;                       // changed (or new) on this device since the last sync
        var r = byId[it.id];
        if (!r || (it.u || 0) >= (r.u || 0)) byId[it.id] = it;
      });
      var localIds = {}; (local[k] || []).forEach(function (it) { localIds[it.id] = 1; });
      Object.keys(snap).forEach(function (id) {                         // was here at the last sync, gone now: deleted on this device
        if (id.indexOf(PREFIX[k]) === 0 && !localIds[id]) gone[id] = now;   // also when an older note exists: this is a new delete of something that had come back
      });
      out[k] = Object.keys(byId).map(function (id) { return byId[id]; }).filter(function (it) { return !(gone[it.id] && gone[it.id] >= (it.u || 0)); });
    });
    return out;
  }

  var api = { merge: merge, _strip: strip, _h32: h32 };
  root.SRSync = api;
  if (typeof document === 'undefined') return;                         // node test: stop here

  // ---------- the live part ----------
  var cfg = root.SR_SYNC || {}, hooks = null, sb = null, session = null, timer = null, busy = false, again = false;
  var $ = function (s) { return document.querySelector(s); };
  var quotaTried = false;
  function isQuota(e) { return !!e && (e.name === 'QuotaExceededError' || /quota/i.test(String(e.message || e))); }
  function safeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { try { if (hooks && hooks.freeSpace) hooks.freeSpace(); localStorage.setItem(k, v); return true; } catch (e2) { return false; } } }
  function snapGet() { try { return JSON.parse(localStorage.getItem('sr.syncSnap') || '{}'); } catch (e) { return {}; } }
  function goneGet() { try { return JSON.parse(localStorage.getItem('sr.syncGone') || '{}'); } catch (e) { return {}; } }
  function say(msg, bad) { var el = $('#syncMsg'); if (el) { el.textContent = msg; el.classList.toggle('err', !!bad); } }
  function configured() { return !!(cfg.url && cfg.anonKey); }

  function loadLib() {
    return new Promise(function (resolve, reject) {
      if (root.supabase) return resolve();
      var s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';
      s.onload = resolve; s.onerror = function () { reject(new Error('Could not load the sign-in library (a blocker may be stopping it).')); };
      document.head.appendChild(s);
    });
  }

  async function client() {
    if (sb) return sb;
    await loadLib();
    var mem = {};
    var store = {
      getItem: function (k) { var v = null; try { v = localStorage.getItem(k); } catch (e) { /* ignore */ } return v != null ? v : (mem[k] == null ? null : mem[k]); },
      setItem: function (k, v) { mem[k] = v; safeSet(k, v); },
      removeItem: function (k) { delete mem[k]; try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
    };
    sb = root.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'sr.sb', storage: store } });
    return sb;
  }

  async function syncNow(quiet) {
    if (!configured() || !hooks) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      var c = await client();
      var u = (await c.auth.getUser()).data.user;
      if (!u) { renderAccount(); return; }
      // another account's library is still on this device: never mix the two (it would copy their playlists, stations and key into this account)
      var prev = localStorage.getItem('sr.syncUser'), swap = !!prev && prev !== u.id;
      if (swap && !confirm('This device still holds the playlists and stations of a different account. If you continue, they are replaced here by your own (the other account keeps its copy online). Continue?')) { try { await c.auth.signOut(); } catch (e) { /* ignore */ } session = null; renderAccount(); say('Signed out. Nothing on this device was changed.'); return; }
      for (var attempt = 0; attempt < 3; attempt++) {
        var got = await c.from('seed_radio_data').select('data,updated_at').eq('user_id', u.id).maybeSingle();
        if (got.error) throw got.error;
        var remote = (got.data && got.data.data) || {}, stamp = got.data && got.data.updated_at;
        var cur = swap ? { lists: [], stations: [] } : hooks.get(), local = { lists: cur.lists, stations: cur.stations, favs: cur.favs || [], shows: cur.shows || [], gone: swap ? {} : goneGet() };
        var merged = merge(local, remote, swap ? {} : snapGet(), Date.now());
        // API keys travel with the account: newest save wins; a key typed on one device fills in the others
        var lk = !swap && hooks.getKeys && hooks.getKeys(), rk = remote.keys;
        if (rk && lk && (rk.u || 0) > (lk.u || 0)) merged.keys = rk;
        else if (lk && (lk.yt || lk.lf || lk.alg)) merged.keys = (rk && rk.yt === lk.yt && rk.lf === lk.lf && rk.alg === lk.alg) ? rk : { yt: lk.yt, lf: lk.lf, alg: lk.alg, u: lk.u || Date.now() };
        else if (rk) merged.keys = rk;
        var same = JSON.stringify(merged) === JSON.stringify(remote);
        var ok = true;
        if (!same) {
          var row = { data: merged, updated_at: new Date().toISOString() };
          var res = stamp
            ? await c.from('seed_radio_data').update(row).eq('user_id', u.id).eq('updated_at', stamp).select('user_id')
            : await c.from('seed_radio_data').insert(Object.assign({ user_id: u.id }, row)).select('user_id');
          ok = !res.error && res.data && res.data.length > 0;     // someone else wrote first: look again
        }
        if (ok) {
          // hand the library back (which rewrites storage and redraws Home) only when the merge changed something on this device
          if (swap || KINDS.some(function (k) { return JSON.stringify(merged[k]) !== JSON.stringify(cur[k] || []); })) hooks.apply({ lists: merged.lists, stations: merged.stations, favs: merged.favs, shows: merged.shows });
          if (swap) { if (hooks.applyKeys) hooks.applyKeys(merged.keys || { yt: '', lf: '', alg: '', u: 0 }); if (hooks.applyHist) hooks.applyHist({}); try { localStorage.removeItem('sr.syncSnap'); } catch (e) { /* ignore */ } }
          if (merged.keys && hooks.applyKeys) hooks.applyKeys(merged.keys);
          // if this device could not save the library (storage full), do not write the snapshot: after a reload the unsaved items would look deleted here and be removed everywhere
          var snap = {}, saved = !(hooks.saveFailed && hooks.saveFailed()); KINDS.forEach(function (k) { merged[k].forEach(function (it) { snap[it.id] = h32(strip(it)); }); });
          if (saved) safeSet('sr.syncSnap', JSON.stringify(snap)); safeSet('sr.syncGone', JSON.stringify(merged.gone)); safeSet('sr.syncUser', u.id); quotaTried = false;
          if (!quiet) say('Synced ' + new Date().toLocaleTimeString() + '. ' + merged.lists.length + ' playlists, ' + merged.stations.length + ' stations.');
          return;
        }
      }
      say('Sync is busy; it will try again soon.', true);
    } catch (e) {
      if (isQuota(e) && !quotaTried) { quotaTried = true; say('This device is low on room, so I am clearing old caches and trying again…'); if (hooks.freeSpace) hooks.freeSpace(); setTimeout(function () { syncNow(quiet); }, 500); }
      else if (isQuota(e)) say('This device is out of room for the app’s saved data. Open Settings, Advanced, and tap “Free up space”.', true);
      else say('Sync problem: ' + (e.message || e), true);
      console.warn('sync', e);
    }
    finally { busy = false; if (again) { again = false; touch(); } }
  }

  function touch() { if (!configured() || !session) return; clearTimeout(timer); timer = setTimeout(function () { syncNow(true); }, 8000); }

  var cap = function (t) { return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; };
  var hueOf = function (t) { var h = 0; String(t).split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) % 360; }); return h; };
  function accountChanged() { try { document.dispatchEvent(new Event('sr-account')); } catch (e) { /* ignore */ } }
  async function renderAccount() {
    var box = $('#syncBox'); if (!box) return;
    var so = $('#signOutRow');
    if (!configured()) { box.querySelector('#syncForm').hidden = true; box.querySelector('#syncIn').hidden = true; if (so) so.hidden = true; say('Sync is not set up yet.'); accountChanged(); return; }
    var u = null; try { u = (await (await client()).auth.getUser()).data.user; } catch (e) { /* offline */ }
    session = u;
    box.querySelector('#syncForm').hidden = !!u; box.querySelector('#syncIn').hidden = !u; if (so) so.hidden = !u;
    if (u) {
      var nm = (localStorage.getItem('sr.myName') || '').trim() || cap(String(u.email || '').split('@')[0]) || 'Me';
      $('#syncWho').textContent = u.email;
      var av = $('#avatar'); if (av) { av.textContent = (nm.charAt(0) || '?').toUpperCase(); av.style.setProperty('--h', hueOf(u.email || nm)); }
      var an = $('#acctName'); if (an) an.textContent = nm;
    }
    accountChanged();
  }

  async function auth(kind) {
    var email = $('#syncEmail').value.trim(), pw = $('#syncPw').value;
    if (!email || pw.length < 6) { say('Type your email and a password of at least 6 characters.', true); return; }
    try {
      var c = await client();
      var r = kind === 'up' ? await c.auth.signUp({ email: email, password: pw }) : await c.auth.signInWithPassword({ email: email, password: pw });
      if (r.error) { say(r.error.message, true); return; }
      if (!r.data.session) { say('Account created. Check your email once to confirm it, then press Sign in.'); return; }
      $('#syncPw').value = ''; await renderAccount(); say('Signed in. Syncing…'); await syncNow(); api.afterLogin();
    } catch (e) { say(e.message || String(e), true); }
  }

  // ---- shared song memory (which YouTube video belongs to which song) so nobody spends a look-up twice
  var cacheOff = false, putQ = {}, putTimer = null;
  var missing = function (e) { return /42P01|PGRST205|does not exist|schema cache/.test(JSON.stringify(e || '')); };
  api.cacheGet = async function (key) {
    if (!session || cacheOff) return null;
    try { var r = await (await client()).from('yt_cache').select('video_id,alts').eq('key', key).maybeSingle(); if (r.error) { if (missing(r.error)) cacheOff = true; return null; } return r.data ? { id: r.data.video_id, alts: r.data.alts || [] } : null; } catch (e) { return null; }
  };
  api.cachePut = function (key, id, alts) { if (!session || cacheOff) return; putQ[key] = { key: key, video_id: id, alts: alts || [] }; if (key.indexOf('co|') === 0) putQ[key].updated_at = new Date().toISOString(); clearTimeout(putTimer); putTimer = setTimeout(flushPut, 4000); };
  async function flushPut() {
    var rows = Object.keys(putQ).map(function (k) { return putQ[k]; }); putQ = {}; if (!rows.length) return;
    try { var r = await (await client()).from('yt_cache').upsert(rows, { onConflict: 'key' }); if (r.error && missing(r.error)) cacheOff = true; } catch (e) { /* try again with the next song */ }
  }
  async function cachePull() {
    if (!session || cacheOff || !hooks.cacheMerge) return;
    try {
      var c = await client(), since = localStorage.getItem('sr.cacheSince') || '1970-01-01T00:00:00Z', last = '';
      for (var page = 0; page < 50; page++) {   // pages are cut by position, and "since" moves only at the end, so rows sharing one time stamp are never skipped
        var r = await c.from('yt_cache').select('key,video_id,alts,updated_at').gt('updated_at', since).order('updated_at', { ascending: true }).order('key', { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (r.error) { if (missing(r.error)) cacheOff = true; return; }
        if (r.data.length) { hooks.cacheMerge(r.data); last = r.data[r.data.length - 1].updated_at; }
        if (r.data.length < 1000) { if (last) safeSet('sr.cacheSince', last); return; }
      }
    } catch (e) { /* offline */ }
  }
  // ---- per-account listening history (what each person has played), merged by taking the larger count
  var histOff = false, histDirty = false;
  function mergeHist(a, b) {
    var out = Object.assign({}, a);
    Object.keys(b || {}).forEach(function (k) { var x = out[k], y = b[k]; if (!x) out[k] = y; else { out[k] = { a: x.a, t: x.t, n: Math.max(x.n || 0, y.n || 0), l: Math.max(x.l || 0, y.l || 0) }; var sk = Math.max(x.s || 0, y.s || 0); if (sk) out[k].s = sk; } });   // s: times skipped early
    var keys = Object.keys(out); if (keys.length > 3000) keys.sort(function (p, q) { return (out[q].l || 0) - (out[p].l || 0); }).slice(3000).forEach(function (k) { delete out[k]; });
    return out;
  }
  api.historyChanged = function () { histDirty = true; };
  async function historySync() {
    if (!session || histOff || !hooks.getHist) return;
    var pu = localStorage.getItem('sr.syncUser'); if (pu && pu !== session.id) return;   // another account's history is still here: wait until the library sync has swapped it out
    try {
      var c = await client(), got = await c.from('seed_radio_history').select('data').eq('user_id', session.id).maybeSingle();
      if (got.error) { if (missing(got.error)) histOff = true; return; }
      var local = hooks.getHist(), merged = mergeHist(local, (got.data && got.data.data) || {});
      if (JSON.stringify(merged) !== JSON.stringify((got.data && got.data.data) || {})) {
        var row = { user_id: session.id, data: merged, updated_at: new Date().toISOString() };
        var w = await c.from('seed_radio_history').upsert(row, { onConflict: 'user_id' }); if (w.error) { if (missing(w.error)) histOff = true; return; }
      }
      hooks.applyHist(merged); histDirty = false;
    } catch (e) { /* offline */ }
  }
  api._mergeHist = mergeHist;
  // one time per device: send everything this device already remembers up to the shared memory
  async function seedCache() {
    if (!session || cacheOff || !hooks.getCache || localStorage.getItem('sr.cacheSeeded') === '1') return;
    try {
      var all = hooks.getCache(), keys = Object.keys(all), c = await client();
      for (var i = 0; i < keys.length; i += 400) {
        var rows = keys.slice(i, i + 400).map(function (k) { return { key: k, video_id: all[k].id, alts: all[k].alts || [] }; });
        var r = await c.from('yt_cache').upsert(rows, { onConflict: 'key' });
        if (r.error) { if (missing(r.error)) cacheOff = true; return; }
      }
      safeSet('sr.cacheSeeded', '1');
    } catch (e) { /* try again next time */ }
  }
  // ---- hand-off: the other device can offer to continue what this one was playing
  var nowOff = false, nowTimer = 0, devId = localStorage.getItem('sr.deviceId') || (function () { var d = Math.random().toString(36).slice(2, 10); localStorage.setItem('sr.deviceId', d); return d; })();
  function devLabel() { var u = navigator.userAgent; return /iPhone/.test(u) ? 'your iPhone' : /iPad/.test(u) ? 'your iPad' : /Android/.test(u) ? 'your Android phone' : 'your computer'; }
  api.nowPush = async function (r, force) {
    if (!session || nowOff) return; var t = Date.now(); if (!force && t - nowTimer < 15000) return; nowTimer = t;
    try {
      var row = { user_id: session.id, data: Object.assign({}, r, { dev: { id: devId, label: devLabel() } }), updated_at: new Date().toISOString() }, tok = localStorage.getItem('sr.npToken'); if (tok) row.np_token = tok;   // lets the Siri shortcut find this row
      var c = await client(), w = await c.from('seed_radio_now').upsert(row, { onConflict: 'user_id' });
      if (w.error && tok && /np_token/.test(w.error.message || '')) { delete row.np_token; w = await c.from('seed_radio_now').upsert(row, { onConflict: 'user_id' }); }   // the SQL step has not been run yet: keep hand-off working
      if (w.error && missing(w.error)) nowOff = true;
    } catch (e) { /* offline */ }
  };
  api.nowPull = async function () {
    if (!session || nowOff || !hooks.onRemoteNow) return;
    try { var g = await (await client()).from('seed_radio_now').select('data').eq('user_id', session.id).maybeSingle(); if (g.error) { if (missing(g.error)) nowOff = true; return; } var d = g.data && g.data.data; if (d && d.dev && d.dev.id !== devId) hooks.onRemoteNow(d); } catch (e) { /* offline */ }
  };
  // daily YouTube look-up log: one row per person, day and device (table seed_radio_usage; see supabase-setup-6.sql)
  var usageOff = false, usageTimer = 0;
  api.usagePush = function (day, by) {
    if (!session || usageOff) return; clearTimeout(usageTimer);
    usageTimer = setTimeout(async function () {
      try { var r = await (await client()).from('seed_radio_usage').upsert({ user_id: session.id, day: day, dev: devId, who: session.email || '', pick: by.pick | 0, station: by.station | 0, night: by.night | 0, pod: by.pod | 0, updated_at: new Date().toISOString() }, { onConflict: 'user_id,day,dev' }); if (r.error && missing(r.error)) usageOff = true; } catch (e) { /* the next look-up tries again */ }
    }, 15000);
  };
  api.client = client; api.user = function () { return session; };
  api.afterLogin = function () { cachePull().then(seedCache); historySync(); api.nowPull(); if (root.SRPartner) setTimeout(root.SRPartner.refresh, 800); };
  setInterval(function () { if (histDirty && document.visibilityState === 'visible') historySync(); }, 180000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { if (histDirty) historySync(); flushPut(); } else { cachePull(); api.nowPull(); } });

  api.init = function (h) {
    hooks = h;
    var up = $('#btnSyncUp'), inn = $('#btnSyncIn'), out = $('#btnSyncOut'), now = $('#btnSyncNow');
    if (up) up.addEventListener('click', function () { auth('up'); });
    if (inn) inn.addEventListener('click', function () { auth('in'); });
    if (now) now.addEventListener('click', function () { syncNow(); });
    if (out) out.addEventListener('click', async function () { try { await (await client()).auth.signOut(); } catch (e) { /* ignore */ } session = null; renderAccount(); say('Signed out. Your playlists stay on this device.'); });
    renderAccount().then(function () { if (session) { syncNow(true); api.afterLogin(); } });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && session) syncNow(true); });
  };
  api.touch = touch;
  api.refreshUi = renderAccount;
})(typeof window !== 'undefined' ? window : globalThis);
