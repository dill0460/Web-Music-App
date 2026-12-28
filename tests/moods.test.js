// run: node tests/moods.test.js   (every playlist named under a mood really exists in pandora-stations.json)
const assert = require('assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const map = eval('(' + src.match(/const MOOD_STATIONS = (\{[\s\S]*?\r?\n  \});/)[1] + ')');
const P = require('../pandora-stations.json');
const names = new Set(Object.values(P.st).map(s => s.n)), cats = new Set(P.cats.filter(c => c.k === 'mood').map(c => c.n));
for (const [mood, v] of Object.entries(map)) {
  if (typeof v === 'string') assert(cats.has(v), mood + ': no category ' + v);
  else v.forEach(n => assert(names.has(n), mood + ': no station "' + n + '"'));
}
console.log('moods ok');
