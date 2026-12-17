const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let now = 100, calls = [];
const filter = {
  Date: {now: () => now}, Qt: {Key_Super_L: 1}, KeyPolicy: {NextPolicy: 0, Accepted: 1},
  applicationManager: {launch: id => calls.push(id)}
};
vm.createContext(filter);
vm.runInContext(fs.readFileSync('tv/home/home-keyfilter.js', 'utf8'), filter);
assert.equal(filter.handleMinimalHome(2, true, false), 0);
filter.handleMinimalHome(1, true, false); now += 100;
assert.equal(filter.handleMinimalHome(1, false, false), 1);
assert.equal(calls.pop(), 'io.github.technicks89.home');
filter.handleMinimalHome(1, true, false); now += 1600;
filter.handleMinimalHome(1, false, false);
assert.equal(calls.pop(), 'com.webos.app.home');
filter.applicationManager.launch = () => { throw Error('simulated failure'); };
assert.equal(filter.handleMinimalHome(1, false, false), 0);
