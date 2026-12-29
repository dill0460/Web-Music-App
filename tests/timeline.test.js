const assert = require('assert'), { inTime, upTime, isAudio, nugsShow } = require('../timeline.js');
assert(inTime('1977-05-08', '1977-05') && inTime('1977-05-08', '1977') && !inTime('1977-05-08', '1978'));
assert(inTime('1977', '1977-u') && !inTime('1977-05-08', '1977-u'));
assert(inTime('1977-05', '1977-05-u') && !inTime('1977-05-08', '1977-05-u'));
for (const [t, up] of [['1977', 'all'], ['1977-05', '1977'], ['1977-05-08', '1977-05'], ['1977-u', '1977'], ['1977-05-u', '1977-05'], ['0000', 'all']]) assert.strictEqual(upTime(t), up, t);
assert(isAudio('Phish 1997 full show SBD') && isAudio('moe. live (Audio Only)') && !isAudio('Goose 4K multicam, SBD audio') && !isAudio('Goose live at Red Rocks'));
assert.deepStrictEqual(nugsShow('Goose - 11/08/26 - "Jive Lee"'), { band: 'Goose', date: '2026-11-08' });
assert.strictEqual(nugsShow('Goose - Interview'), null);
console.log('ok');
