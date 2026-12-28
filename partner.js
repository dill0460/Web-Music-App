/* Wavelength – partner features: link two accounts, a daily Blend of both tastes, and "send to partner".
   Needs supabase-setup-3.sql; until that has been run everything here quietly stays hidden. */
(function (root) {
  'use strict';
  var A = null, partner = null, inbox = [], off = false, me = null;
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var missing = function (e) { return /42P01|PGRST205|does not exist|schema cache/.test(JSON.stringify(e || '')); };
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  function myName() { var n = localStorage.getItem('sr.myName'); if (n) return n; return me ? cap(String(me.email).split('@')[0]) : 'Me'; }
  function say(msg, bad) { var el = $('#partnerMsg'); if (el) { el.textContent = msg; el.classList.toggle('err', !!bad); } }
  var api = { linked: function () { return !!partner; } };

  async function sb() { return root.SRSync.client(); }

  api.refresh = async function () {
    if (!A || !root.SRSync || !root.SRSync.user) return;
    me = root.SRSync.user();
    if (!me) { partner = null; inbox = []; api.render(); return; }
    try {
      var c = await sb();
      var w = await c.from('seed_radio_profiles').upsert({ user_id: me.id, email: me.email, name: myName() }, { onConflict: 'user_id' });
      if (w.error) { if (missing(w.error)) { off = true; api.render(); return; } throw w.error; }
      var p = await c.from('seed_radio_partners').select('partner_id').eq('user_id', me.id).maybeSingle();
      if (p.data) {
        var pr = await c.from('seed_radio_profiles').select('user_id,email,name').eq('user_id', p.data.partner_id).maybeSingle();
        var back = await c.from('seed_radio_partners').select('user_id').eq('user_id', p.data.partner_id).eq('partner_id', me.id).maybeSingle();
        partner = { id: p.data.partner_id, email: pr.data ? pr.data.email : '', name: (pr.data && pr.data.name) || (pr.data ? cap(String(pr.data.email).split('@')[0]) : 'Partner'), mutual: !!back.data };
      } else partner = null;
      // only from the person you linked: anyone else's "shares" are ignored
      var s = partner ? await c.from('seed_radio_shares').select('id,kind,payload,note,from_id,created_at').eq('to_id', me.id).eq('from_id', partner.id).eq('seen', false).order('created_at', { ascending: false }).limit(12) : { data: [] };
      inbox = s.data || [];
    } catch (e) { console.warn('partner', e); }
    api.render();
    if (partner && partner.mutual) api.buildBlend(false);
  };

  api.link = async function () {
    me = me || (root.SRSync && root.SRSync.user && root.SRSync.user());
    var email = ($('#partnerEmail').value || '').trim().toLowerCase();
    var nm = ($('#myName').value || '').trim(); if (nm) { localStorage.setItem('sr.myName', nm); if (window.SRSync && window.SRSync.refreshUi) window.SRSync.refreshUi(); }
    if (!me) { say('Sign in first (Account section above).', true); return; }
    if (!email) { if (nm) { await api.refresh(); say('Saved your name.'); } return; }
    try {
      var c = await sb(), f = await c.from('seed_radio_profiles').select('user_id,email').eq('email', email).maybeSingle();
      if (f.error) { say(missing(f.error) ? 'The extra setup (supabase-setup-3.sql) has not been run yet.' : f.error.message, true); return; }
      if (!f.data) { say('No Wavelength account uses that email yet. Ask them to create their account and open the app once, then try again.', true); return; }
      if (f.data.user_id === me.id) { say('That is your own email.', true); return; }
      var r = await c.from('seed_radio_partners').upsert({ user_id: me.id, partner_id: f.data.user_id }, { onConflict: 'user_id' });
      if (r.error) { say(r.error.message, true); return; }
      $('#partnerEmail').value = ''; await api.refresh();
    } catch (e) { say(e.message || String(e), true); }
  };
  api.unlink = async function () {
    if (!me || !partner) return;
    try { await (await sb()).from('seed_radio_partners').delete().eq('user_id', me.id); } catch (e) { /* ignore */ }
    partner = null; api.render(); A.rerenderHome();
  };

  // ---- the Blend: songs from both of your histories, favoring artists you share
  function weighted(h, shared) {
    var now = Date.now();
    return Object.keys(h || {}).map(function (k) { var x = h[k], w = Math.max(0, (x.n || 1) - (x.s || 0)) * Math.pow(0.5, (now - (x.l || now)) / (14 * 864e5)) + 0.05; if (shared[A.norm(x.a)]) w *= 2; return { artist: x.a, title: x.t, w: w }; });
  }
  api.buildBlend = async function (force) {
    if (!partner || !partner.mutual) return null;
    var day = A.today(); if (!force && localStorage.getItem('sr.blendDay') === day && A.lists().some(function (l) { return l.id === 'pl_blend'; })) return null;
    try {
      var c = await sb(), got = await c.from('seed_radio_history').select('data').eq('user_id', partner.id).maybeSingle();
      var theirs = (got.data && got.data.data) || {}, mine = A.getHist();
      var sharedA = {}, mineA = {}; Object.keys(mine).forEach(function (k) { mineA[A.norm(mine[k].a)] = 1; });
      Object.keys(theirs).forEach(function (k) { var n = A.norm(theirs[k].a); if (mineA[n]) sharedA[n] = 1; });
      var a = weighted(mine, sharedA), b = weighted(theirs, sharedA);
      if (a.length < 5 || b.length < 5) { say('The Blend needs a few more songs played by both of you.'); return null; }
      var rnd = A.seededRand(A.hash(day + 'blend')), pa = A.pickWeighted(a, 16, rnd), pb = A.pickWeighted(b, 16, rnd), out = [], seen = {};
      for (var i = 0; i < 16; i++) [pa[i], pb[i]].forEach(function (t) { if (!t) return; var k = A.norm(t.artist) + '|' + A.norm(t.title); if (!seen[k]) { seen[k] = 1; out.push({ artist: t.artist, title: t.title }); } });
      var l = A.saveMix({ id: 'pl_blend', name: myName() + ' & ' + partner.name + ' Blend' }, out);
      if (l) localStorage.setItem('sr.blendDay', day);
      A.rerenderHome(); return l;
    } catch (e) { console.warn('blend', e); return null; }
  };
  root.renderBlendCard = function (card) {
    if (!partner) return '';
    var spec = { id: 'pl_blend', name: myName() + ' & ' + partner.name + ' Blend', h: 330, blurb: partner.mutual ? 'Both your tastes in one mix' : 'Waiting for ' + partner.name + ' to link you back' };
    A.MIXES.blend = spec; return card('blend', spec);
  };

  // ---- sending things
  api.send = async function (kind, payload, label) {
    if (!partner) { A.toast('Link your partner in Settings first.'); return; }
    try { var r = await (await sb()).from('seed_radio_shares').insert({ from_id: me.id, to_id: partner.id, kind: kind, payload: payload, note: label || '' }); if (r.error) throw r.error; A.toast('Sent to ' + partner.name + '.'); }
    catch (e) { A.toast('Could not send that right now.'); console.warn('send', e); }
  };
  api.render = function () {
    var box = $('#partnerBox');
    if (box) {
      $('#myName').value = localStorage.getItem('sr.myName') || (me ? myName() : '');
      var st = off ? 'Partner features need one more setup step (see supabase-setup-3.sql).' : !me ? 'Sign in under Account first.' : !partner ? 'Not linked yet. Type your partner\'s email below.' : (partner.mutual ? 'Linked with ' + partner.name + '. You can send songs to each other and use the Blend.' : 'You linked ' + partner.name + '. The Blend turns on once they link you back.');
      $('#partnerStatus').textContent = st; $('#btnUnlink').hidden = !partner;
    }
    var bs = $('#btnSend'); if (bs) { bs.hidden = !partner; if (partner) bs.textContent = 'Send this song to ' + partner.name; }
    var as = $('#arSend'); if (as) as.hidden = !partner;
    var el = $('#dcInbox'); if (!el) return;
    el.innerHTML = inbox.length ? '<h2>Sent to you</h2><div class="rowscroll">' + inbox.map(function (s) {
      var p = s.payload || {}, ic = s.kind === 'song' ? '🎵' : s.kind === 'list' ? '📃' : '🎤', t = s.kind === 'song' ? p.title : s.kind === 'list' ? p.name : p.name, sub = s.kind === 'song' ? p.artist : s.kind === 'list' ? (p.tracks || []).length + ' songs' : 'Artist';
      return '<button class="tb mix" data-act="inbox" data-id="' + esc(s.id) + '">' + (p.art ? '<img class="dimg" src="' + esc(p.art) + '" alt="" loading="lazy">' : '<span class="dtile" style="--h:330"><b class="ico">' + ic + '</b></span>') + '<b>' + esc(t) + '</b><small>' + esc(sub) + ' · from ' + esc(partner ? partner.name : 'your partner') + '</small></button>';
    }).join('') + '</div>' : '';
    if (A && A.rerenderMixOnly) A.rerenderMixOnly();
  };
  api.open = async function (id) {
    var s = inbox.filter(function (x) { return x.id === id; })[0]; if (!s) return;
    try { await (await sb()).from('seed_radio_shares').update({ seen: true }).eq('id', id); } catch (e) { /* ignore */ }
    inbox = inbox.filter(function (x) { return x.id !== id; }); api.render();
    var p = s.payload || {};
    if (s.kind === 'song') A.playSong({ artist: p.artist, title: p.title, art: p.art || '' });
    else if (s.kind === 'artist') A.openArtist(p.name);
    else if (s.kind === 'list') { var l = A.saveMix({ id: 'pl_share_' + s.id.slice(0, 8), name: p.name || 'Shared playlist' }, p.tracks || [], 'Shared with you'); if (l) A.openList(l, false); }
  };

  api.init = function (app) {
    A = app;
    var link = $('#btnLinkPartner'); if (link) link.addEventListener('click', api.link);
    var un = $('#btnUnlink'); if (un) un.addEventListener('click', api.unlink);
    document.addEventListener('click', function (e) {
      var b = e.target.closest('#btnSend, #arSend, [data-sendlist]'); if (!b || !partner) return;
      if (b.id === 'btnSend') { var cur = A.current(); if (cur) api.send('song', { artist: cur.artist, title: cur.title, art: cur.art || '' }, cur.title); else A.toast('Play a song first.'); }
      else if (b.id === 'arSend') api.send('artist', { name: $('#arName').textContent }, $('#arName').textContent);
      else { var l = A.lists().filter(function (x) { return x.id === b.getAttribute('data-sendlist'); })[0]; if (l) api.send('list', { name: l.name, tracks: l.tracks.slice(0, 200) }, l.name); }
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') api.refresh(); });
    api.render();
    setTimeout(api.refresh, 1500);
  };
  root.SRPartner = api;
})(window);
