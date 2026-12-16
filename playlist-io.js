/* Seed Radio – playlist import/export helpers (no network, no page access).
   Used by the web app AND copied into the Brave extension (extension/lib/playlist-io.js). Keep both identical. */
(function (root) {
  'use strict';
  var MAX = 5000;

  function clean(tracks) {
    var seen = new Set(), out = [];
    for (var i = 0; i < (tracks || []).length; i++) {
      var t = tracks[i] || {};
      var artist = String(t.artist == null ? '' : t.artist).replace(/\s+/g, ' ').trim();
      var title = String(t.title == null ? '' : t.title).replace(/\s+/g, ' ').trim();
      if (!artist || !title) continue;
      var k = (artist + '|' + title).toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k); out.push({ artist: artist, title: title });
      if (out.length >= MAX) break;
    }
    return out;
  }

  // ---------- text / CSV / JSON in ----------
  function splitCsvLine(line) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  }

  function parseText(text) {
    var s = String(text || '').replace(/^﻿/, '').trim();
    if (!s) return { name: '', tracks: [] };
    if (s[0] === '{' || s[0] === '[') {
      try {
        var j = JSON.parse(s);
        if (Array.isArray(j)) return { name: '', tracks: clean(j.map(function (x) { return { artist: x.artist || x.artistName, title: x.title || x.name || x.track || x.songTitle }; })) };
        if (j && j.v === 1 && j.a && j.t) return fromCompact(j);
        if (j && Array.isArray(j.tracks)) return { name: j.name || '', source: j.source || '', tracks: clean(j.tracks) };
      } catch (e) { /* fall through to line parsing */ }
    }
    var lines = s.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var out = [];
    // CSV with a header row?
    var head = lines[0].toLowerCase();
    if (lines[0].indexOf(',') >= 0 && /artist/.test(head) && /(title|track|song|name)/.test(head)) {
      var cols = splitCsvLine(lines[0]).map(function (c) { return c.trim().toLowerCase(); });
      var ai = cols.findIndex(function (c) { return /artist/.test(c); });
      var ti = cols.findIndex(function (c) { return /(^title$|track name|^track$|^song$|^name$|song title|track title)/.test(c); });
      if (ti < 0) ti = cols.findIndex(function (c, i) { return i !== ai && /(title|track|song|name)/.test(c); });
      // exports of several playlists / favourites at once (TuneMyMusic, Soundiiz...) have a playlist-name and/or type column: keep them apart
      var pi = cols.findIndex(function (c, i) { return i !== ai && i !== ti && /(playlist|collection|folder)/.test(c); });
      var yi = cols.findIndex(function (c) { return /^(type|kind|item type)$/.test(c); });
      var groups = {}, order = [], artists = [];
      for (var r = 1; r < lines.length; r++) {
        var f = splitCsvLine(lines[r]);
        var row = { artist: String(f[ai] == null ? '' : f[ai]).split(';')[0], title: f[ti] };
        if (yi >= 0 && /^artist$/i.test(String(f[yi] || '').trim()) && !row.artist && row.title) { artists.push(String(row.title).trim()); continue; }   // a followed artist, not a song
        out.push(row);
        var g = pi >= 0 ? String(f[pi] || '').trim() : '';
        var ty = yi >= 0 ? String(f[yi] || '').trim() : '';
        if (!g && /^(favou?rite|liked|loved|like)/i.test(ty)) g = 'Liked songs';
        else if (!g && ty && !/^playlist$/i.test(ty)) g = ty;
        if (!groups[g]) { groups[g] = []; order.push(g); }
        groups[g].push(row);
      }
      var lists = order.map(function (k) { return { name: k, tracks: clean(groups[k]) }; }).filter(function (x) { return x.tracks.length; });
      if (lists.length > 1) return { name: '', tracks: clean(out), lists: lists, artists: artists };
      return { name: lists.length === 1 ? lists[0].name : '', tracks: clean(out), artists: artists };
    }
    for (var n = 0; n < lines.length; n++) {
      var line = lines[n].replace(/^\s*\d+[\.\)]\s+/, '');
      var parts = null;
      if (line.indexOf('\t') >= 0) parts = line.split('\t');
      else {
        var m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(line);
        if (m) parts = [m[1], m[2]];
      }
      if (parts && parts.length >= 2) out.push({ artist: parts[0], title: parts[1] });
    }
    return { name: '', tracks: clean(out) };
  }

  // ---------- out ----------
  function toText(list) { return clean(list.tracks).map(function (t) { return t.artist + ' - ' + t.title; }).join('\n') + '\n'; }
  function toJSON(list) { return JSON.stringify({ name: list.name || 'Playlist', source: list.source || '', tracks: clean(list.tracks) }, null, 1); }

  // ---------- compact link code ----------
  function toCompact(list) {
    var artists = [], idx = new Map();
    var t = clean(list.tracks).map(function (x) {
      var i = idx.get(x.artist);
      if (i == null) { i = artists.length; idx.set(x.artist, i); artists.push(x.artist); }
      return [i, x.title];
    });
    return { v: 1, n: list.name || 'Playlist', s: list.source || '', a: artists, t: t };
  }
  function fromCompact(o) {
    if (!o || o.v !== 1 || !Array.isArray(o.a) || !Array.isArray(o.t)) throw new Error('Unrecognised playlist link');
    return { name: o.n || 'Playlist', source: o.s || '', tracks: clean(o.t.map(function (p) { return { artist: o.a[p[0]], title: p[1] }; })) };
  }
  function b64u(bytes) {
    var s = ''; for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var s = str.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
  }
  async function gzip(str) {
    var cs = new CompressionStream('gzip'), w = cs.writable.getWriter();
    w.write(new TextEncoder().encode(str)); w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }
  async function gunzip(bytes) {
    var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter();
    w.write(bytes); w.close();
    return new TextDecoder().decode(await new Response(ds.readable).arrayBuffer());
  }
  async function encode(list) {
    var json = JSON.stringify(toCompact(list));
    if (typeof CompressionStream !== 'undefined') { try { return 'z1.' + b64u(await gzip(json)); } catch (e) { /* fall back */ } }
    return 'j1.' + b64u(new TextEncoder().encode(json));
  }
  async function decode(code) {
    var m = /^(z1|j1)\.(.+)$/.exec(String(code || '').trim());
    if (!m) throw new Error('Unrecognised playlist link');
    var bytes = unb64u(m[2]);
    var json = m[1] === 'z1' ? await gunzip(bytes) : new TextDecoder().decode(bytes);
    return fromCompact(JSON.parse(json));
  }
  async function makeLink(base, list) { return String(base).split('#')[0] + '#pl=' + await encode(list); }

  var api = { clean: clean, parseText: parseText, toText: toText, toJSON: toJSON, encode: encode, decode: decode, makeLink: makeLink };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PlaylistIO = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
