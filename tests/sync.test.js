const assert = require('assert');
require('../sync.js'); const { merge, _strip } = globalThis.SRSync;
const L = (id, n, u) => ({ id, name: n, tracks: [], u });
const snapOf = (...its) => Object.fromEntries(its.map(i => [i.id, _strip(i)]));
// 1. phone adds a list, computer has another: both end up with both
let r = merge({ lists: [L('pl_a', 'A', 1)], stations: [], gone: {} }, { lists: [L('pl_b', 'B', 2)], stations: [] }, snapOf(L('pl_a', 'A', 1)), 10);
assert.deepStrictEqual(r.lists.map(x => x.id).sort(), ['pl_a', 'pl_b']);
// 2. delete on one device sticks (does not come back from the other)
const a = L('pl_a', 'A', 1);
r = merge({ lists: [], stations: [], gone: {} }, { lists: [a], stations: [] }, snapOf(a), 10);
assert.deepStrictEqual(r.lists, []); assert.strictEqual(r.gone.pl_a, 10);
// 3. edit wins over older copy
const edited = L('pl_a', 'A renamed', 1);
r = merge({ lists: [edited], stations: [], gone: {} }, { lists: [L('pl_a', 'A', 5)], stations: [] }, snapOf(L('pl_a', 'A', 1)), 10);
assert.strictEqual(r.lists[0].name, 'A renamed');
// 4. unchanged local copy loses to newer remote edit
const same = L('pl_a', 'A', 1);
r = merge({ lists: [same], stations: [], gone: {} }, { lists: [L('pl_a', 'A edited elsewhere', 7)], stations: [] }, snapOf(same), 10);
assert.strictEqual(r.lists[0].name, 'A edited elsewhere');
// 5. re-adding after delete (newer than the delete) survives
r = merge({ lists: [L('pl_a', 'A', 20)], stations: [], gone: {} }, { lists: [], stations: [], gone: { pl_a: 10 } }, {}, 30);
assert.strictEqual(r.lists.length, 1);
// 6. stations too
r = merge({ lists: [], stations: [{ id: 'st_1', name: 'X' }], gone: {} }, { lists: [], stations: [{ id: 'st_2', name: 'Y' }] }, {}, 5);
assert.strictEqual(r.stations.length, 2);
// 7. fingerprints (the compact snapshot form) behave like full copies
const fp = Object.fromEntries([L('pl_a', 'A', 1)].map(i => [i.id, globalThis.SRSync._h32(_strip(i))]));
r = merge({ lists: [L('pl_a', 'A', 1)], stations: [], gone: {} }, { lists: [L('pl_a', 'A edited elsewhere', 7)], stations: [] }, fp, 10);
assert.strictEqual(r.lists[0].name, 'A edited elsewhere');
// 8. favorite artists sync the same way: both devices' follows end up together, an unfollow sticks
r = merge({ lists: [], stations: [], favs: [{ id: 'fa_primus', name: 'Primus' }], gone: {} }, { lists: [], stations: [], favs: [{ id: 'fa_rage', name: 'Rage' }] }, {}, 5);
assert.deepStrictEqual(r.favs.map(x => x.id).sort(), ['fa_primus', 'fa_rage']);
r = merge({ lists: [], stations: [], favs: [], gone: {} }, { lists: [], stations: [], favs: [{ id: 'fa_x', name: 'X' }] }, { fa_x: globalThis.SRSync._h32(_strip({ id: 'fa_x', name: 'X' })) }, 9);
assert.deepStrictEqual(r.favs, []);
// 9. only playing or opening a playlist (lastPlayed / touched) is not an edit: the other device's newer songs survive
const played = Object.assign(L('pl_p', 'P', 1), { lastPlayed: 999, touched: 999 });
r = merge({ lists: [played], stations: [], gone: {} }, { lists: [Object.assign(L('pl_p', 'P', 5), { tracks: [{ artist: 'y', title: 'new song' }] })], stations: [] }, snapOf(L('pl_p', 'P', 1)), 10);
assert.strictEqual(r.lists[0].tracks.length, 1);
// 10. a snapshot saved by an older version (lastPlayed inside the fingerprint) still reads as "unchanged"
const oldItem = Object.assign(L('pl_o', 'O', 1), { lastPlayed: 5 }), oldFp = (function (c) { delete c.u; return globalThis.SRSync._h32(JSON.stringify(c)); })(Object.assign({}, oldItem));
r = merge({ lists: [oldItem], stations: [], gone: {} }, { lists: [Object.assign(L('pl_o', 'O edited elsewhere', 7))], stations: [] }, { pl_o: oldFp }, 10);
assert.strictEqual(r.lists[0].name, 'O edited elsewhere');
// 11. an old deletion note on this device must not undo a newer delete made on another device
const back = { id: 'st_d', name: 'Came back', u: 50 };
r = merge({ lists: [], stations: [back], gone: { st_d: 20 } }, { lists: [], stations: [], gone: { st_d: 90 } }, snapOf(back), 100);
assert.deepStrictEqual(r.stations, []); assert.strictEqual(r.gone.st_d, 90);
// 12. deleting again something that was deleted once and had come back: its note is refreshed, so the cloud's copy goes too
r = merge({ lists: [], stations: [], gone: { st_d: 20 } }, { lists: [], stations: [back], gone: { st_d: 20 } }, snapOf(back), 100);
assert.deepStrictEqual(r.stations, []); assert.strictEqual(r.gone.st_d, 100);
console.log('sync merge: 13 checks passed');
