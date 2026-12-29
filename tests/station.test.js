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
// ---- song picking: skips, finishes, replays, thumbs, era
const first = () => 0, trk = (a, ...t) => t.map(x => ({ title: x, key: C.trackKey(a, x) }));
// a song you heard to the end comes back after a rest; one you skipped early does not
s = mk('Beck'); s.artists.eels = { key: 'eels', name: 'Eels', weight: 0.5, plays: 0, ups: 0, downs: 0 };
let tr = trk('Beck', 'Loser', 'Devils Haircut');
C.markPlayed(s, s.artists.beck, tr[0]); C.feedback(s, 'beck', 'finish', tr[0].key);
C.markPlayed(s, s.artists.beck, tr[1]); C.feedback(s, 'beck', 'skip', tr[1].key);
assert.strictEqual(C.pickTrack(s, tr, first, 'balanced'), null);                       // both just played: nothing yet
for (let i = 0; i < C.VARIETY.balanced.rest; i++) C.markPlayed(s, s.artists.eels, { key: 'eels|x' + i });
assert.strictEqual(C.pickTrack(s, tr, first, 'balanced').title, 'Loser');               // rested favorite returns, the skipped one stays away
assert.strictEqual(s.artists.beck.weight, 1);                                           // skips and finishes never move a starting artist
// skips nudge an artist down a little, finishes up a little; neither can remove it
const w0 = s.artists.eels.weight; C.feedback(s, 'eels', 'skip', 'eels|a'); assert.ok(s.artists.eels.weight < w0 && s.artists.eels.weight > w0 * 0.8);
for (let i = 0; i < 80; i++) C.feedback(s, 'eels', 'skip', 'eels|a'); assert.ok(s.artists.eels.weight > 0 && !s.artists.eels.banned);
// thumbs down bans the song and only nudges the artist, however many times; banning the artist is its own choice
s.artists.eels.weight = 0.5; for (let i = 0; i < 3; i++) C.feedback(s, 'eels', 'down', 'eels|d' + i);
assert.ok(s.banned.indexOf('eels|d2') >= 0 && !s.artists.eels.banned && s.artists.eels.weight > 0.2);
C.feedback(s, 'eels', 'ban'); assert.ok(s.artists.eels.banned && s.artists.eels.weight === 0);
// an artist that ran out of songs is tried again later instead of being retired for good
s.artists.beck.exhausted = true; for (let i = 0; i < 20; i++) C.markPlayed(s, s.artists.beck, { key: 'beck|y' + i }); assert.strictEqual(s.artists.beck.exhausted, false);
// a station saved before this change: what it already played may return, oldest first
s = mk('Beck'); delete s.keep; delete s.n; s.played = tr.map(t => t.key);
for (let i = 0; i < C.VARIETY.balanced.rest; i++) C.markPlayed(s, s.artists.beck, { key: 'beck|z' + i });
assert.strictEqual(C.pickTrack(s, tr, first, 'balanced').title, 'Loser');
// your thumbs on other stations carry over a little (never to the station itself, never past the limits)
const a1 = mk('Beck'), a2 = mk('Cake'); sim(a1, 'beck', 'Eels', 'Ween'); a1.artists.eels.ups = 9; a1.artists.ween.downs = 9;
const ta = C.taste([a1, a2], a2.id); assert.ok(ta.eels === 1.6 && ta.ween === 0.5); assert.deepStrictEqual(C.taste([a1, a2], a1.id), {});
sim(a2, 'cake', 'Eels', 'Ween'); let eels = 0; const rr = C.taste([a1, a2], a2.id);
let seedN = 7; const rnd = () => (seedN = (seedN * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 400; i++) { a2.recent = []; if (C.pickNextArtist(a2, rnd, 'adventurous', rr).key === 'eels') eels++; }
assert.ok(eels > 205,'liked elsewhere is picked more often here: ' + eels);
// an artist close to two of your starting artists counts for more than one close to just one
s = mk('Beck', 'Cake'); sim(s, 'beck', 'Eels', 'Ween'); const one = s.artists.eels.weight; sim(s, 'cake', 'Eels');
assert.ok(s.artists.eels.weight > one && s.artists.ween.weight === one); const two = s.artists.eels.weight; sim(s, 'cake', 'Eels'); assert.strictEqual(s.artists.eels.weight, two);
// era and genre: the starting artist sets the years; other artists' songs from far outside them, and holiday songs, are rarely picked
const rows = [1994, 1994, 1996, 1996, 1998, 1999, 2002, 2005].map((y, i) => ({ title: 'B' + i, artist: 'Beck', year: String(y), genre: 'Alternative' }));
s = mk('Beck'); const bt = C.cleanTrackList('Beck', rows); assert.strictEqual(bt[0].y, 1994); C.pickTrack(s, bt, first, 'balanced', s.artists.beck); assert.deepStrictEqual(s.artists.beck.era, [1994, 2002]);
const et = C.cleanTrackList('Eels', [{ title: 'New One', artist: 'Eels', year: '2022', genre: 'Alternative' }, { title: 'Xmas', artist: 'Eels', year: '1998', genre: 'Holiday' }, { title: 'Old One', artist: 'Eels', year: '1996', genre: 'Alternative' }]);
assert.ok(et[1].o && !et[0].o); let old = 0; for (let i = 0; i < 300; i++) if (C.pickTrack(s, et, rnd, 'balanced', { key: 'eels' }).title === 'Old One') old++;
assert.ok(old > 150, 'the in-era song wins most of the time: ' + old);
// self-adjusting variety: your setting is the centre; skips pull toward familiar, listening through reaches further, never all the way
const B = C.VARIETY.balanced, F = C.VARIETY.familiar, A = C.VARIETY.adventurous;
assert.deepStrictEqual(C.lean('balanced', 0), B); assert.deepStrictEqual(C.lean('familiar', -1), F); assert.deepStrictEqual(C.lean('adventurous', 1), A);
const lo = C.lean('balanced', -1), hi = C.lean('balanced', 1);
assert.ok(lo.seedP > B.seedP && lo.seedP < F.seedP && lo.topN < B.topN && lo.topN > F.topN && hi.seedP < B.seedP && hi.seedP > A.seedP && hi.topN > B.topN && hi.topN < A.topN);
assert.ok(lo.rest === B.rest && lo.recent === B.recent);
// two early skips in a row is as familiar as it gets; a skip cancels any reaching; finishes climb back slowly
assert.strictEqual(C.nudge(C.nudge(0, 'skip'), 'skip'), -1); assert.strictEqual(C.nudge(0.75, 'skip'), -0.5); assert.strictEqual(C.nudge(undefined, 'finish'), 0.25);
let x = -1; for (let i = 0; i < 4; i++) x = C.nudge(x, 'finish'); assert.strictEqual(x, 0); for (let i = 0; i < 9; i++) x = C.nudge(x, 'finish'); assert.strictEqual(x, 1); assert.strictEqual(C.nudge(0.5, ''), 0.5);
// the pickers take the adjusted settings: after skips the starting artist plays more often
s = mk('Beck'); sim(s, 'beck', 'Eels', 'Ween'); const seedShare = cfg => { let n = 0; for (let i = 0; i < 400; i++) { s.recent = []; if (C.pickNextArtist(s, rnd, cfg).seed) n++; } return n; };
const calm = seedShare(C.lean('balanced', 0)), wary = seedShare(C.lean('balanced', -1)); assert.ok(wary > calm + 40, 'after skips: ' + wary + ' vs ' + calm);
assert.ok(C.pickTrack(s, trk('Beck', 'Loser'), first, C.lean('balanced', 1)).title === 'Loser');
// two "Because you listen to" rows never share an artist
const shown = {}, names = (...n) => n.map(x => ({ name: x })), got = r => r.map(x => x.name);
assert.strictEqual(C.freshRow(shown, 'King Gizzard', names('Pond', 'A', 'B', 'C', 'D')).length, 5);
assert.deepStrictEqual(C.freshRow(shown, 'Justice, Tame Impala & King Gizzard', names('E', 'F', 'G', 'H', 'I')), []);
assert.deepStrictEqual(C.freshRow(shown, 'Phish', names('pond', 'A', 'E', 'F', 'G', 'H')), []);
assert.deepStrictEqual(got(C.freshRow(shown, 'Phish', names('Pond', 'E', 'F', 'G', 'H', 'I'))), ['E', 'F', 'G', 'H', 'I']);
console.log('station tests ok');
