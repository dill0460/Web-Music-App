// run: node tests/sync-live.test.js   (the live part of sync.js against a pretend Supabase and a pretend page)
const assert = require('assert'), path = require('path');
const FILE = path.resolve(process.env.SYNC_FILE || path.join(__dirname, '..', 'sync.js'));
const wait = ms => new Promise(r => setTimeout(r, ms));

function fakeSupabase(tables, userId) {
  const out = { signedOut: 0 };
  out.client = {
    auth: { getUser: async () => ({ data: { user: out.signedOut ? null : { id: userId, email: userId + '@x.test' } } }), signOut: async () => { out.signedOut++; } },
    from(t) {
      const q = { f: [], o: [], op: 'select' }, T = tables[t] || (tables[t] = []);
      const run = () => {
        let rows = T.filter(r => q.f.every(f => f(r)));
        if (q.op === 'update') { rows.forEach(r => Object.assign(r, q.row)); return { data: rows, error: null }; }
        if (q.op === 'insert') { T.push(q.row); return { data: [q.row], error: null }; }
        if (q.op === 'upsert') { [].concat(q.row).forEach(n => { const i = T.findIndex(r => (r.key || r.user_id) === (n.key || n.user_id)); if (i >= 0) Object.assign(T[i], n); else T.push(n); }); return { data: null, error: null }; }
        rows = rows.slice().sort((a, b) => { for (const c of q.o) { if (a[c] < b[c]) return -1; if (a[c] > b[c]) return 1; } return 0; });
        rows = q.r ? rows.slice(q.r[0], Math.min(q.r[1] + 1, q.r[0] + 1000)) : rows.slice(0, 1000);   // like Supabase: never more than 1000 rows per answer
        return { data: q.single ? (rows[0] || null) : rows, error: null };
      };
      const b = { select: () => b, eq: (c, v) => (q.f.push(r => r[c] === v), b), gt: (c, v) => (q.f.push(r => r[c] > v), b), order: c => (q.o.push(c), b), range: (a, z) => (q.r = [a, z], b), limit: n => (q.r = [0, n - 1], b),
        maybeSingle: () => (q.single = true, b), update: row => (q.op = 'update', q.row = row, b), insert: row => (q.op = 'insert', q.row = row, b), upsert: rows => (q.op = 'upsert', q.row = rows, b), then: (res, rej) => Promise.resolve().then(run).then(res, rej) };
      return b;
    }
  };
  return out;
}
// loads a fresh copy of sync.js into a pretend page, signs in as `user`, lets the first sync finish, and reports what happened
async function boot(o) {
  const store = Object.assign({}, o.store), el = { hidden: false, textContent: '', value: '', classList: { toggle() {} }, style: { setProperty() {} }, addEventListener() {}, querySelector: () => el };
  const sb = fakeSupabase(o.tables, o.user), got = { applied: null, keys: [], hist: [], cache: 0 };
  Object.assign(globalThis, {
    document: { querySelector: () => el, addEventListener() {}, dispatchEvent() {}, visibilityState: 'visible' },
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    SR_SYNC: { url: 'https://x.test', anonKey: 'k' }, supabase: { createClient: () => sb.client }, confirm: () => (got.asked = true, !!o.confirm), setInterval: () => 0
  });
  delete require.cache[FILE]; require(FILE);
  globalThis.SRSync.init({
    get: () => ({ lists: o.lists || [], stations: [], favs: [] }), apply: d => { got.applied = d; }, saveFailed: () => !!o.saveFailed,
    getKeys: () => ({ yt: 'LOCALKEY', lf: '', alg: '', u: 1 }), applyKeys: k => got.keys.push(k), getHist: () => ({}), applyHist: h => got.hist.push(h),
    getCache: () => ({}), cacheMerge: rows => { got.cache += rows.length; }
  });
  await wait(60);
  return Object.assign(got, { store, sb, row: (o.tables.seed_radio_data || [])[0] });
}
const L = (id, n) => ({ id, name: n, tracks: [], u: 1 });
const remoteB = () => ({ seed_radio_data: [{ user_id: 'B', data: { lists: [L('pl_b', 'B list')], stations: [], favs: [], gone: {} }, updated_at: 't0' }] });

(async function () {
  // 1. same person as last time: both libraries merge, snapshot and owner are saved
  let r = await boot({ user: 'B', tables: remoteB(), lists: [L('pl_mine', 'Mine')], store: { 'sr.syncUser': 'B' } });
  assert.deepStrictEqual(r.applied.lists.map(x => x.id).sort(), ['pl_b', 'pl_mine']); assert.ok(r.store['sr.syncSnap']); assert.strictEqual(r.store['sr.syncUser'], 'B');
  // 2. a different person signs in and agrees: their own library replaces what is here, nothing of the old account is uploaded
  r = await boot({ user: 'B', tables: remoteB(), lists: [L('pl_a', 'A list')], confirm: true, store: { 'sr.syncUser': 'A', 'sr.syncGone': JSON.stringify({ pl_b: 9e15 }) } });
  assert.ok(r.asked); assert.deepStrictEqual(r.applied.lists.map(x => x.id), ['pl_b']); assert.deepStrictEqual(r.row.data.lists.map(x => x.id), ['pl_b']);
  assert.ok(!r.row.data.keys); assert.strictEqual(r.keys[0].yt, ''); assert.deepStrictEqual(r.hist[0], {}); assert.strictEqual(r.store['sr.syncUser'], 'B');
  // 3. ...and declines: signed out again, nothing touched
  r = await boot({ user: 'B', tables: remoteB(), lists: [L('pl_a', 'A list')], confirm: false, store: { 'sr.syncUser': 'A' } });
  assert.strictEqual(r.applied, null); assert.strictEqual(r.sb.signedOut, 1); assert.strictEqual(r.row.updated_at, 't0'); assert.strictEqual(r.store['sr.syncUser'], 'A');
  // 4. the device could not save its library (storage full): no snapshot is written, so nothing can later look "deleted here"
  r = await boot({ user: 'B', tables: remoteB(), lists: [L('pl_new', 'New')], saveFailed: true, store: { 'sr.syncUser': 'B' } });
  assert.ok(!r.store['sr.syncSnap']); assert.deepStrictEqual(r.row.data.lists.map(x => x.id).sort(), ['pl_b', 'pl_new']);
  // 5. shared song memory: 2,300 rows, 400 of them with one time stamp lying across the 1000-row page edge; every row arrives
  const rows = []; for (let i = 0; i < 2300; i++) rows.push({ key: 'k' + String(i).padStart(5, '0'), video_id: 'v' + i, alts: [], updated_at: i >= 900 && i < 1300 ? 't0900' : 't' + String(i).padStart(4, '0') });
  r = await boot({ user: 'B', tables: Object.assign(remoteB(), { yt_cache: rows }), store: { 'sr.syncUser': 'B', 'sr.cacheSeeded': '1' } });
  assert.strictEqual(r.cache, 2300); assert.strictEqual(r.store['sr.cacheSince'], 't2299');
  // 6. nothing differs between this device and the cloud: the library is not handed back, so Home is not redrawn
  r = await boot({ user: 'B', tables: remoteB(), lists: [L('pl_b', 'B list')], store: { 'sr.syncUser': 'B' } });
  assert.strictEqual(r.applied, null); assert.deepStrictEqual(r.row.data.lists.map(x => x.id), ['pl_b']);
  console.log('sync live: 6 scenarios passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
