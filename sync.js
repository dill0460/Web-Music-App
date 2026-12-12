/* Seed Radio – optional account + sync (Supabase). Keeps each person's playlists and stations in their own
   private row, so they follow you between computer and phone. Does nothing until sync-config.js is filled in. */
(function (root) {
  'use strict';
  var KINDS = ['lists', 'stations'];

  // ---------- pure merge (tested in tests/sync.test.js) ----------
  // local/remote: {lists:[], stations:[], gone:{id:ts}}   snap: {id: jsonString} from the last successful sync
  function strip(it) { var c = Object.assign({}, it); delete c.u; return JSON.stringify(c); }
  function merge(local, remote, snap, now) {
    var gone = Object.assign({}, remote.gone || {}, local.gone || {});
    var out = { gone: gone };
    KINDS.forEach(function (k) {
      var byId = {};
      (remote[k] || []).forEach(function (it) { byId[it.id] = it; });
      (local[k] || []).forEach(function (it) {
        if (snap[it.id] !== strip(it)) it.u = now;                       // changed (or new) on this device since the last sync
        var r = byId[it.id];
        if (!r || (it.u || 0) >= (r.u || 0)) byId[it.id] = it;
      });
      var localIds = {}; (local[k] || []).forEach(function (it) { localIds[it.id] = 1; });
      Object.keys(snap).forEach(function (id) {                         // was here at the last sync, gone now: deleted on this device
        if (id.indexOf(k === 'lists' ? 'pl_' : 'st_') === 0 && !localIds[id] && !gone[id]) gone[id] = now;
      });
      out[k] = Object.keys(byId).map(function (id) { return byId[id]; }).filter(function (it) { return !(gone[it.id] && gone[it.id] >= (it.u || 0)); });
    });
    return out;
  }

  var api = { merge: merge, _strip: strip };
  root.SRSync = api;
  if (typeof document === 'undefined') return;                         // node test: stop here

  // ---------- the live part ----------
  var cfg = root.SR_SYNC || {}, hooks = null, sb = null, session = null, timer = null, busy = false, again = false;
  var $ = function (s) { return document.querySelector(s); };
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
    sb = root.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'sr.sb' } });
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
      for (var attempt = 0; attempt < 3; attempt++) {
        var got = await c.from('seed_radio_data').select('data,updated_at').eq('user_id', u.id).maybeSingle();
        if (got.error) throw got.error;
        var remote = (got.data && got.data.data) || {}, stamp = got.data && got.data.updated_at;
        var cur = hooks.get(), local = { lists: cur.lists, stations: cur.stations, gone: goneGet() };
        var merged = merge(local, remote, snapGet(), Date.now());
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
          hooks.apply({ lists: merged.lists, stations: merged.stations });
          var snap = {}; KINDS.forEach(function (k) { merged[k].forEach(function (it) { snap[it.id] = strip(it); }); });
          localStorage.setItem('sr.syncSnap', JSON.stringify(snap)); localStorage.setItem('sr.syncGone', JSON.stringify(merged.gone));
          if (!quiet) say('Synced ' + new Date().toLocaleTimeString() + '. ' + merged.lists.length + ' playlists, ' + merged.stations.length + ' stations.');
          return;
        }
      }
      say('Sync is busy; it will try again soon.', true);
    } catch (e) { say('Sync problem: ' + (e.message || e), true); console.warn('sync', e); }
    finally { busy = false; if (again) { again = false; touch(); } }
  }

  function touch() { if (!configured() || !session) return; clearTimeout(timer); timer = setTimeout(function () { syncNow(true); }, 8000); }

  async function renderAccount() {
    var box = $('#syncBox'); if (!box) return;
    if (!configured()) { box.querySelector('#syncForm').hidden = true; box.querySelector('#syncIn').hidden = true; say('Sync is not set up yet.'); return; }
    var u = null; try { u = (await (await client()).auth.getUser()).data.user; } catch (e) { /* offline */ }
    session = u;
    box.querySelector('#syncForm').hidden = !!u; box.querySelector('#syncIn').hidden = !u;
    if (u) $('#syncWho').textContent = u.email;
  }

  async function auth(kind) {
    var email = $('#syncEmail').value.trim(), pw = $('#syncPw').value;
    if (!email || pw.length < 6) { say('Type your email and a password of at least 6 characters.', true); return; }
    try {
      var c = await client();
      var r = kind === 'up' ? await c.auth.signUp({ email: email, password: pw }) : await c.auth.signInWithPassword({ email: email, password: pw });
      if (r.error) { say(r.error.message, true); return; }
      if (!r.data.session) { say('Account created. Check your email once to confirm it, then press Sign in.'); return; }
      $('#syncPw').value = ''; await renderAccount(); say('Signed in. Syncing…'); await syncNow();
    } catch (e) { say(e.message || String(e), true); }
  }

  api.init = function (h) {
    hooks = h;
    var up = $('#btnSyncUp'), inn = $('#btnSyncIn'), out = $('#btnSyncOut'), now = $('#btnSyncNow');
    if (up) up.addEventListener('click', function () { auth('up'); });
    if (inn) inn.addEventListener('click', function () { auth('in'); });
    if (now) now.addEventListener('click', function () { syncNow(); });
    if (out) out.addEventListener('click', async function () { try { await (await client()).auth.signOut(); } catch (e) { /* ignore */ } session = null; renderAccount(); say('Signed out. Your playlists stay on this device.'); });
    renderAccount().then(function () { if (session) syncNow(true); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && session) syncNow(true); });
  };
  api.touch = touch;
  api.refreshUi = renderAccount;
})(typeof window !== 'undefined' ? window : globalThis);
