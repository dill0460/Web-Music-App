// run: node tests/station.test.js   (station editor rules)
const assert = require('assert');
const C = require('../radio-core.js');
const mk = (...n) => n.slice(1).reduce((s, x) => (C.addSeed(s, { name: x }), s), C.newStation({ name: n[0] }));
const sim = (s, k, ...n) => C.addSimilar(s, k, n.map(x => ({ name: x, match: 0.8 })), 1);
// adding an artist keeps the similar ones, and an automatic name follows
let s = mk('Daft Punk'); sim(s, 'daft punk', 'Justice');
C.setSeeds(s, [{ name: 'Daft Punk' }, { name: 'Beck' }]);
assert.deepStrictEqual(C.seedNames(s), ['Daft Punk', 'Beck']); assert.ok(s.artists.justice); assert.strictEqual(s.name, 'Daft Punk + Beck Radio');
// removing one keeps it out for good, clears similar artists you never rated, and the rest are looked up again
sim(s, 'beck', 'Eels', 'Cake'); s.artists.cake.ups = 1; s.artists.justice.downs = 1;
C.setSeeds(s, [{ name: 'Beck' }]);
assert.deepStrictEqual(Object.keys(s.artists).sort(), ['beck', 'cake', 'daft punk', 'justice']); sim(s, 'beck', 'Daft Punk'); assert.ok(s.artists['daft punk'].banned); s.artists.beck.expanded = false; C.setSeeds(s, [{ name: 'Beck' }]); assert.strictEqual(s.artists.beck.expanded, false); assert.strictEqual(s.name, 'Beck Radio');
// a name that was not automatic stays; a hand-picked pool is not emptied
s = mk('Phish', 'Goose'); s.name = 'Jam Band Radio'; s.pool = true; sim(s, 'phish', 'Lotus');
C.setSeeds(s, [{ name: 'Phish' }]);
assert.strictEqual(s.name, 'Jam Band Radio'); assert.deepStrictEqual(Object.keys(s.artists).sort(), ['goose', 'lotus', 'phish']); assert.ok(s.artists.goose.banned);
// picking it again brings it back
C.setSeeds(s, [{ name: 'Phish' }, { name: 'Goose' }]); assert.ok(!s.artists.goose.banned && s.artists.goose.seed);
// "(2)" was added by the app, so it still counts as automatic
s = mk('Beck'); s.name = 'Beck Radio (2)'; C.setSeeds(s, [{ name: 'Beck' }, { name: 'Eels' }]); assert.strictEqual(s.name, 'Beck + Eels Radio');
// video picker: the official upload wins; covers, karaoke and videos already known to be broken are dropped; a title that really contains "live" is not punished
const pick = C.rankCandidates([
  { id: 'cover', title: 'Live Forever (Oasis cover)', channel: 'Some Guy' }, { id: 'karaoke', title: 'Oasis - Live Forever (Karaoke Version)', channel: 'KaraFun' },
  { id: 'official', title: 'Oasis - Live Forever (Official Video)', channel: 'OasisVEVO' }, { id: 'broken', title: 'Oasis - Live Forever', channel: 'Oasis' }], { artist: 'Oasis', title: 'Live Forever' }, { broken: 1 });
assert.deepStrictEqual(pick.map(c => c.id), ['official']);
// song lists: live takes, repeats (a remaster of the same song) and other artists are left out
const songs = C.cleanTrackList('Radiohead', [{ title: 'Creep', artist: 'Radiohead' }, { title: 'Creep (Live)', artist: 'Radiohead' }, { title: 'Creep (Remastered)', artist: 'Radiohead' }, { title: 'Karma Police', artist: 'Vitamin String Quartet' }, { title: 'No Surprises', artist: 'The Radiohead' }]);
assert.deepStrictEqual(songs.map(s => s.title), ['Creep', 'No Surprises']);
console.log('station tests ok');
