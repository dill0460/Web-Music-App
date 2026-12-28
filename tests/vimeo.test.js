const assert = require('assert'), V = require('../vimeo.js');
assert(V.isVimeo('v:123')); assert(!V.isVimeo('dQw4w9WgXcQ'));
assert.strictEqual(V.url('v:123/abc'), 'https://vimeo.com/123/abc');
const calls = [], yt = {}; ['loadVideoById', 'playVideo', 'getCurrentTime', 'stopVideo'].forEach(n => { yt[n] = () => { calls.push(n); return 7; }; });
const p = V.wrap(yt, { classList: { add() {}, remove() {} } }, () => {}, () => {});
p.loadVideoById('dQw4w9WgXcQ'); p.playVideo();
assert.strictEqual(p.getCurrentTime(), 7);
assert.deepStrictEqual(calls, ['loadVideoById', 'playVideo', 'getCurrentTime']);
console.log('vimeo tests ok');
