/* Wavelength – station brain (pure logic, no network, no page access).
   It decides WHICH artist and WHICH song come next. app.js does the fetching and playing. */
(function (root) {
  'use strict';

  // ---------- text helpers ----------
  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/\s*[\(\[]\s*(feat|ft|featuring|with)\b[^\)\]]*[\)\]]/g, ' ')
      .replace(/\b(feat|ft|featuring)\.?\s.*$/, ' ')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function cleanTitle(t) {
    return String(t || '')
      .replace(/\s*[\(\[][^\)\]]*(remaster|version|edit|mono|stereo|deluxe|bonus|explicit|album)[^\)\]]*[\)\]]/gi, '')
      .replace(/\s+-\s+[^-]*(remaster|version|edit|mono|stereo|deluxe|bonus)[^-]*$/i, '')
      .trim();
  }

  function trackKey(artist, title) {
    return norm(artist) + '|' + norm(cleanTitle(title));
  }

  function stripThe(s) { return s.replace(/^the /, ''); }

  // Songs we do not want to queue (live takes, karaoke, remixes...). Only flagged when the word sits
  // in brackets or after a dash, so a song actually called "Live Forever" is kept.
  const FLAG_RE = /[\(\[][^\)\]]*\b(live|karaoke|tribute|instrumental|remix|demo|acoustic|unplugged|session|rehearsal|medley|sped up|slowed|cover)\b[^\)\]]*[\)\]]|\s-\s[^-]*\b(live|karaoke|instrumental|remix|demo|acoustic|unplugged|session)\b/i;

  // Takes raw iTunes-style rows [{title, artist, art}] and keeps only real studio songs by this artist.
  function cleanTrackList(artistName, rows) {
    const want = stripThe(norm(artistName));
    const seen = new Set();
    const out = [];
    for (const r of rows || []) {
      if (!r || !r.title || !r.artist) continue;
      const got = stripThe(norm(r.artist));
      if (!(got === want || got.startsWith(want + ' '))) continue;
      if (FLAG_RE.test(r.title)) continue;
      const key = trackKey(artistName, r.title);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title: cleanTitle(r.title) || r.title, art: r.art || '', key: key });
    }
    return out;
  }

  // ---------- picking the right YouTube video ----------
  const BAD_WORDS = ['cover', 'karaoke', 'tribute', 'reaction', 'tutorial', 'lesson', 'instrumental', 'remix',
    'live', 'parody', 'slowed', 'reverb', 'sped up', 'nightcore', 'mashup', 'full album', 'compilation',
    'greatest hits', 'playlist', 'hour', 'hours', 'lofi', 'piano version', 'guitar lesson', 'chords'];

  // "Flower In A Hurricane [From GTAVI: Original Score]" -> "flower in a hurricane" (drop bracketed bits and " - suffix")
  function coreTitle(t) { return norm(String(t || '').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, ' ').replace(/\s+-\s+.*$/, ' ')); }
  // "Justice, Tame Impala, SZA & King Gizzard" -> each artist on its own, so any one of them matching the video counts
  function artistParts(a) { return String(a || '').split(/\s*(?:,|&|\band\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b)\s*/i).map(norm).filter(function (x) { return x.length > 1; }); }

  function scoreCandidate(c, want) {
    const t = norm(c.title), ch = norm(c.channel);
    const a = norm(want.artist), w = norm(cleanTitle(want.title)), wFull = norm(want.title), core = coreTitle(want.title);
    let s = 0;
    const has = function (x) { return x && (' ' + t + ' ').includes(' ' + x + ' '); };
    if (has(w) || (core && has(core))) s += 4;
    if (a && (has(a) || ch.includes(a) || artistParts(want.artist).some(function (p) { return has(p) || ch.includes(p); }))) s += 3;
    if (/ topic$/.test(ch) || /vevo$/.test(ch.replace(/ /g, ''))) s += 2;
    if (/\bofficial\b/.test(t)) s += 1;
    for (const bw of BAD_WORDS) {
      const re = new RegExp('(^| )' + bw + '( |$)');
      if (re.test(t) && !re.test(wFull)) s -= 7;
    }
    return s;
  }

  // cands: [{id,title,channel}]. Returns usable ones, best first.
  function rankCandidates(cands, want, badIds) {
    const bad = badIds || {};
    return (cands || [])
      .filter(function (c) { return c && c.id && !bad[c.id]; })
      .map(function (c, i) { return { c: c, s: scoreCandidate(c, want), i: i }; })
      .filter(function (x) { return x.s >= 3; })
      .sort(function (x, y) { return y.s - x.s || x.i - y.i; })
      .map(function (x) { return x.c; });
  }

  // ---------- station ----------
  const VARIETY = {
    familiar:    { seedP: 0.70, alpha: 2.0, topN: 6,  recent: 3 },
    balanced:    { seedP: 0.35, alpha: 1.2, topN: 12, recent: 4 },
    adventurous: { seedP: 0.12, alpha: 0.6, topN: 30, recent: 5 }
  };
  const MAX_ARTISTS = 160;

  function newArtist(name, mbid, weight, isSeed) {
    return { key: norm(name), name: name, mbid: mbid || '', weight: weight, seed: !!isSeed,
      plays: 0, ups: 0, downs: 0, expanded: false, exhausted: false, banned: false };
  }

  function newStation(seed) {
    const st = {
      id: 'st_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      name: seed.name + ' Radio', created: Date.now(),
      artists: {}, played: [], banned: [], recent: [], sinceGrow: 0
    };
    st.artists[norm(seed.name)] = newArtist(seed.name, seed.mbid, 1, true);
    return st;
  }

  function addSeed(st, seed) {
    const k = norm(seed.name);
    if (st.artists[k]) { st.artists[k].seed = true; st.artists[k].weight = 1; st.artists[k].banned = false; st.artists[k].exhausted = false; }
    else st.artists[k] = newArtist(seed.name, seed.mbid, 1, true);
    st.name = seedName(st);
    return st.artists[k];
  }
  function seedNames(st) { return Object.values(st.artists).filter(function (a) { return a.seed; }).map(function (a) { return a.name; }); }
  function seedName(st) {
    const seeds = seedNames(st);
    return seeds.length <= 2 ? seeds.join(' + ') + ' Radio' : seeds.slice(0, 2).join(' + ') + ' + ' + (seeds.length - 2) + ' more Radio';
  }
  // The station editor's Save: these are now the starting artists. A name the app made up follows them; any other name stays.
  function setSeeds(st, seeds) {
    const name = st.name, auto = name.replace(/ \(\d+\)$/, '') === seedName(st), keep = {};
    seeds.forEach(function (s) { keep[norm(s.name)] = 1; });
    const dropped = Object.values(st.artists).filter(function (a) { return a.seed && !keep[a.key]; });
    dropped.forEach(function (a) { a.seed = false; a.banned = true; });   // banned, so it does not return as a "similar" artist
    // similar artists don't record who brought them in, so after a removal they are looked up again (your thumbs up/down stay; hand-picked pools are left alone)
    if (dropped.length && !st.pool) Object.values(st.artists).forEach(function (a) { if (a.seed) a.expanded = false; else if (!a.ups && !a.downs && !a.banned) delete st.artists[a.key]; });
    seeds.forEach(function (s) { addSeed(st, s); });
    if (!auto) st.name = name;
    return st;
  }

  // list: [{name, mbid, match 0..1}]
  function addSimilar(st, parentKey, list, parentWeight) {
    let added = 0;
    const pw = parentWeight == null ? 1 : parentWeight;
    // only the closest 15: the tail of the similar-artists list drifts (e.g. Jane's Addiction for Phish)
    const top = (list || []).slice().sort(function (a, b) { return (Number(b.match) || 0) - (Number(a.match) || 0); }).slice(0, 15);
    for (const it of top) {
      const k = norm(it.name);
      if (!k || st.artists[k]) continue;
      if (Object.keys(st.artists).length >= MAX_ARTISTS) break;
      const m = Math.min(1, Math.max(0, Number(it.match) || 0));
      const w = Math.max(0.04, pw * (0.15 + 0.85 * m) * 0.85);
      st.artists[k] = newArtist(it.name, it.mbid, w, false);
      added++;
    }
    if (st.artists[parentKey]) st.artists[parentKey].expanded = true;
    return added;
  }

  function choice(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }

  function weighted(items, wf, rng) {
    if (!items.length) return null;
    let tot = 0;
    const ws = items.map(function (i) { const w = Math.max(0, wf(i)); tot += w; return w; });
    if (tot <= 0) return choice(items, rng);
    let r = rng() * tot;
    for (let i = 0; i < items.length; i++) { r -= ws[i]; if (r <= 0) return items[i]; }
    return items[items.length - 1];
  }

  function pickNextArtist(st, rng, variety) {
    rng = rng || Math.random;
    const cfg = VARIETY[variety] || VARIETY.balanced;
    const all = Object.values(st.artists).filter(function (a) { return a.weight > 0 && !a.exhausted && !a.banned; });
    if (!all.length) return null;
    const win = Math.min(cfg.recent, Math.max(0, all.length - 1));
    const recent = new Set(win > 0 ? st.recent.slice(-win) : []);
    const seedRecent = new Set(st.recent.slice(-2));          // the seed artist may return after 2 other songs
    const others = all.filter(function (a) { return !a.seed && !recent.has(a.key); });
    const seeds = all.filter(function (a) { return a.seed && !seedRecent.has(a.key); });
    if (seeds.length && (!others.length || rng() < cfg.seedP)) return choice(seeds, rng);
    if (!others.length) {                                       // everything is "recent": relax and take anything
      const any = all.filter(function (a) { return a.key !== st.recent[st.recent.length - 1]; });
      return any.length ? choice(any, rng) : choice(all, rng);
    }
    return weighted(others, function (a) { return Math.pow(a.weight, cfg.alpha); }, rng);
  }

  // tracks: [{title, art, key}] for that artist. Returns one unplayed track or null.
  function pickTrack(st, tracks, rng, variety) {
    rng = rng || Math.random;
    const cfg = VARIETY[variety] || VARIETY.balanced;
    const played = new Set(st.played), banned = new Set(st.banned);
    const avail = (tracks || []).filter(function (t) { return !played.has(t.key) && !banned.has(t.key); });
    if (!avail.length) return null;
    const top = avail.slice(0, cfg.topN);
    const idx = top.map(function (_, i) { return i; });
    const pick = weighted(idx, function (i) { return 1 / Math.pow(i + 1, 0.6); }, rng);
    return top[pick];
  }

  function markPlayed(st, artist, track) {
    st.played.push(track.key); if (st.played.length > 600) st.played.shift();
    artist.plays++;
    st.recent.push(artist.key); if (st.recent.length > 20) st.recent.shift();
    st.sinceGrow++;
  }

  function feedback(st, artistKey, kind, tKey) {
    const a = st.artists[artistKey];
    if (kind === 'down') {
      if (tKey && st.banned.indexOf(tKey) < 0) st.banned.push(tKey);
      if (a) { a.downs++; a.weight *= 0.4; if (a.downs >= 2) { a.weight = 0; a.banned = true; } }
    } else if (kind === 'up' && a) {
      a.ups++; a.weight = Math.min(4, a.weight * 1.5 + 0.1);
    }
  }

  // Which already-played artist should we look up "more like this" for next? (the radio drifts that way)
  function pickExpansionCandidate(st, rng) {
    rng = rng || Math.random;
    const c = Object.values(st.artists).filter(function (a) { return a.plays > 0 && !a.expanded && a.weight > 0.05 && !a.banned && (a.seed || a.ups > 0); });   // grow only from the starting artists (or ones you thumbed up), so stations don't drift
    return weighted(c, function (a) { return a.weight * (1 + a.ups * 2); }, rng);
  }

  const api = {
    norm: norm, cleanTitle: cleanTitle, trackKey: trackKey, cleanTrackList: cleanTrackList,
    scoreCandidate: scoreCandidate, rankCandidates: rankCandidates,
    VARIETY: VARIETY, newStation: newStation, addSeed: addSeed, setSeeds: setSeeds, seedNames: seedNames, addSimilar: addSimilar,
    pickNextArtist: pickNextArtist, pickTrack: pickTrack, markPlayed: markPlayed,
    feedback: feedback, pickExpansionCandidate: pickExpansionCandidate,
    // ListenBrainz "similar artists" recipe names (found in other open-source apps; names can change)
    LB_ALGORITHMS: [
      'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30',
      'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30'
    ]
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RadioCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
