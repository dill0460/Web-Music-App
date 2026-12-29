const assert = require('assert'), festOf = require('../fests.js');
assert.strictEqual(festOf('Lockn’ Festival, Arrington, VA'), 'Lockn’');
assert.strictEqual(festOf('Jazz Fest Rewind The Subdudes'), 'Jazz Fest (New Orleans)');
assert.strictEqual(festOf('SweetWater 420 Festival Rewind'), 'SweetWater 420');
assert.strictEqual(festOf('Red Rocks, Morrison, CO'), '');
console.log('ok');
