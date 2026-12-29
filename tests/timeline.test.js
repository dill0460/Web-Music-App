const assert = require('assert'), { inTime, upTime } = require('../timeline.js');
assert(inTime('1977-05-08', '1977-05') && inTime('1977-05-08', '1977') && !inTime('1977-05-08', '1978'));
assert(inTime('1977', '1977-u') && !inTime('1977-05-08', '1977-u'));
assert(inTime('1977-05', '1977-05-u') && !inTime('1977-05-08', '1977-05-u'));
for (const [t, up] of [['1977', 'all'], ['1977-05', '1977'], ['1977-05-08', '1977-05'], ['1977-u', '1977'], ['1977-05-u', '1977-05'], ['0000', 'all']]) assert.strictEqual(upTime(t), up, t);
console.log('ok');
