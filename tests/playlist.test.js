// run: node tests/playlist.test.js   (reading pasted songs, CSV and JSON files, and the playlist link)
const assert = require('assert');
const P = require('../playlist-io.js');
(async function () {
  // pasted lines: numbering, the three kinds of dash, tabs; repeats and lines that are not songs are dropped
  let r = P.parseText('1. Radiohead - Creep\n2) Pixies – Where Is My Mind?\nBeck\tLoser\nradiohead - creep\nnot a song line');
  assert.deepStrictEqual(r.tracks, [{ artist: 'Radiohead', title: 'Creep' }, { artist: 'Pixies', title: 'Where Is My Mind?' }, { artist: 'Beck', title: 'Loser' }]);
  // a TuneMyMusic-style CSV: several playlists in one file, a comma inside quotes, a second artist after ";", and a followed artist row
  r = P.parseText(['Track name,Artist name,Album,Playlist name,Type,ISRC',
    '"Creep","Radiohead;Thom Yorke","Pablo Honey","Road Trip","Playlist",""', '"Loser, Baby","Beck","","Road Trip","Playlist",""',
    '"Dreams","Fleetwood Mac","","Liked Songs","Favorite",""', '"Phish","","","Favorite Artists","Artist",""'].join('\r\n'));
  assert.deepStrictEqual(r.lists.map(l => l.name + ':' + l.tracks.length), ['Road Trip:2', 'Liked Songs:1']);
  assert.deepStrictEqual(r.lists[0].tracks, [{ artist: 'Radiohead', title: 'Creep' }, { artist: 'Beck', title: 'Loser, Baby' }]);
  assert.deepStrictEqual(r.artists, ['Phish']);
  // a JSON file keeps its name; rows without both an artist and a title are dropped
  r = P.parseText(JSON.stringify({ name: 'Mine', tracks: [{ artist: 'A', title: 'T' }, { artist: '', title: 'no artist' }] }));
  assert.strictEqual(r.name, 'Mine'); assert.deepStrictEqual(r.tracks, [{ artist: 'A', title: 'T' }]);
  // the phone link: what goes in comes back out, and an old "#..." part of the address is replaced
  const list = { name: 'Night Drive', tracks: [{ artist: 'Kavinsky', title: 'Nightcall' }, { artist: 'Kavinsky', title: 'Odd Look' }, { artist: 'M83', title: 'Midnight City' }] };
  const link = await P.makeLink('https://example.test/app/#old', list);
  assert.ok(link.startsWith('https://example.test/app/#pl='));
  const back = await P.decode(link.split('#pl=')[1]);
  assert.strictEqual(back.name, 'Night Drive'); assert.deepStrictEqual(back.tracks, list.tracks);
  await assert.rejects(P.decode('not a link'));
  assert.strictEqual(P.toText(list), 'Kavinsky - Nightcall\nKavinsky - Odd Look\nM83 - Midnight City\n');
  console.log('playlist tests ok');
})().catch(e => { console.error(e); process.exit(1); });
