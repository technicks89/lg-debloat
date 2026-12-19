// Companion server tests (desktop Node). The server itself targets the TV's Node 8.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'tv', 'companion');
const { isLocalAddress, isAllowedHost, Pairing } = require(path.join(dir, 'security.js'));
const { createHandler } = require(path.join(dir, 'server.js'));
const { Ssap, frame } = require(path.join(dir, 'ssap.js'));

test('TV-side files use only syntax Node 8 (webOS 5) runs', (t) => {
  let acorn;
  try {
    acorn = require(path.join(__dirname, '..', 'home', 'node_modules', 'acorn'));
  } catch {
    t.skip('home/node_modules not installed');
    return;
  }
  for (const name of ['server.js', 'security.js', 'ssap.js', 'tv.js'])
    acorn.parse(fs.readFileSync(path.join(dir, name), 'utf8'), { ecmaVersion: 2017, sourceType: 'script' });
});

test('only local addresses and IP-literal hosts are served', () => {
  for (const ok of ['10.0.1.191', '::ffff:192.168.1.5', '172.20.0.1', '127.0.0.1', '169.254.3.4', 'fd12:3456::1', 'fe80::1', '::1'])
    assert.ok(isLocalAddress(ok), ok);
  for (const bad of ['8.8.8.8', '172.32.0.1', '::ffff:1.1.1.1', '2001:db8::1', '', 'example.com', '10.0.0'])
    assert.ok(!isLocalAddress(bad), bad);
  for (const ok of ['10.0.20.60:8686', '10.0.20.60', 'localhost:8686', '[fe80::1]:8686'])
    assert.ok(isAllowedHost(ok), ok);
  for (const bad of ['evil.example:8686', 'tv.local', '8.8.8.8:8686', undefined, '10.0.20.60.nip.io'])
    assert.ok(!isAllowedHost(bad), String(bad));
});

function counter() {
  let n = 0;
  return (size) => {
    const bytes = Buffer.alloc(size);
    bytes.writeUInt32BE(n++ * 7919, 0);
    return bytes;
  };
}

test('pairing codes expire, lock after five tries, and tokens are stored hashed', () => {
  let now = 0;
  const state = {};
  const pairing = new Pairing(state, { now: () => now, random: counter() });
  const code = pairing.start();
  assert.match(code, /^\d{6}$/);
  assert.equal(pairing.start(), null, 'rate-limited');
  for (let i = 0; i < 5; i++) assert.equal(pairing.finish('999999x', 'x').error, 'wrong-code');
  assert.equal(pairing.finish(code, 'x').error, 'expired', 'locked after five tries');
  now += 10000;
  const next = pairing.start();
  now += 121000;
  assert.equal(pairing.finish(next, 'x').error, 'expired');
  now += 10000;
  const fresh = pairing.start();
  const result = pairing.finish(fresh, '  <b>Phone</b>\u0007 ');
  assert.ok(result.token && result.token.length === 64);
  assert.equal(result.device.name, 'bPhone/b');
  assert.ok(!JSON.stringify(state).includes(result.token), 'token never stored');
  assert.equal(pairing.authorize(`Bearer ${result.token}`).id, result.device.id);
  assert.equal(pairing.authorize(`Bearer ${'0'.repeat(64)}`), null);
  assert.equal(pairing.authorize(result.token), null);
  assert.ok(pairing.revoke(result.device.id));
  assert.equal(pairing.authorize(`Bearer ${result.token}`), null);
});

function fakes() {
  const calls = [];
  const ssap = {
    button: async (name) => calls.push(['button', name]),
    move: async (dx, dy) => calls.push(['move', dx, dy]),
    click: async () => calls.push(['click']),
    scroll: async (dx, dy) => calls.push(['scroll', dx, dy]),
    request: async (uri, payload) => {
      calls.push(['request', uri, payload]);
      return {};
    },
  };
  let shown = '';
  const tv = {
    toast: async (message) => {
      shown = message;
    },
    screen: async (w, h) => Buffer.from(`jpeg ${w}x${h}`),
    foregroundApp: async () => 'io.github.technicks89.home',
  };
  const page = { 'index.html': Buffer.from('<!doctype html>'), 'app.js': Buffer.from(''), 'app.css': Buffer.from('') };
  let saves = 0;
  const handler = createHandler({ pairing: new Pairing({}), ssap, tv, page, save: () => saves++ });
  return { handler, calls, shown: () => shown, saves: () => saves };
}

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server));
  });
}

function request(server, method, url, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const port = server.address().port;
    const req = http.request(
      { host: '127.0.0.1', port, method, path: url, headers: Object.assign({ Host: `127.0.0.1:${port}` }, headers) },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

const json = { 'Content-Type': 'application/json' };

test('the server pairs, then accepts only allowed actions from paired devices', async () => {
  const f = fakes();
  const server = await listen(f.handler);
  try {
    const page = await request(server, 'GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal((await request(server, 'GET', '/', { headers: { Host: 'evil.example:8686' } })).status, 403);
    assert.equal(
      (await request(server, 'POST', '/api/pair/start', { body: {}, headers: Object.assign({ Origin: 'http://evil.example' }, json) })).status,
      403,
    );
    assert.equal((await request(server, 'POST', '/api/pair/start', { body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await request(server, 'GET', '/api/status')).status, 401);
    assert.equal((await request(server, 'POST', '/api/button', { body: { name: 'UP' }, headers: json })).status, 401);

    assert.equal((await request(server, 'POST', '/api/pair/start', { body: {}, headers: json })).status, 200);
    const code = /(\d{6})/.exec(f.shown())[1];
    assert.equal((await request(server, 'POST', '/api/pair/finish', { body: { code: '000000x' }, headers: json })).status, 403);
    const paired = await request(server, 'POST', '/api/pair/finish', { body: { code, name: 'Phone' }, headers: json });
    assert.equal(paired.status, 200);
    assert.equal(f.saves(), 1);
    const auth = Object.assign({ Authorization: `Bearer ${paired.json.token}` }, json);

    const status = await request(server, 'GET', '/api/status', { headers: auth });
    assert.deepEqual(status.json, { device: paired.json.device, app: 'io.github.technicks89.home' });
    assert.equal((await request(server, 'POST', '/api/button', { body: { name: 'UP' }, headers: auth })).status, 200);
    assert.equal((await request(server, 'POST', '/api/button', { body: { name: 'POWER; rm' }, headers: auth })).status, 400);
    await request(server, 'POST', '/api/pointer', { body: { type: 'move', dx: 9999, dy: -3.4 }, headers: auth });
    await request(server, 'POST', '/api/text', { body: { text: 'jellyfin' }, headers: auth });
    assert.equal((await request(server, 'POST', '/api/text', { body: { text: 'x'.repeat(501) }, headers: auth })).status, 400);
    await request(server, 'POST', '/api/power', { body: { action: 'off' }, headers: auth });
    assert.deepEqual(f.calls, [
      ['button', 'UP'],
      ['move', 200, -3],
      ['request', 'ssap://com.webos.service.ime/insertText', { text: 'jellyfin', replace: 0 }],
      ['request', 'ssap://system/turnOff', undefined],
    ]);

    const screen = await request(server, 'GET', '/api/screen?w=960', { headers: auth });
    assert.equal(screen.headers['content-type'], 'image/jpeg');
    assert.equal(screen.text, 'jpeg 960x540');
    assert.equal((await request(server, 'GET', '/api/screen?w=4000', { headers: auth })).status, 400);
    assert.equal((await request(server, 'POST', '/api/button', { body: '{', headers: auth })).status, 400);
    assert.equal((await request(server, 'POST', '/api/button', { body: 'x'.repeat(20000), headers: auth })).status, 413);

    const devices = await request(server, 'GET', '/api/devices', { headers: auth });
    assert.equal(devices.json.devices.length, 1);
    assert.equal((await request(server, 'DELETE', `/api/devices/${devices.json.current}`, { headers: auth })).status, 200);
    assert.equal((await request(server, 'GET', '/api/status', { headers: auth })).status, 401);
  } finally {
    server.close();
  }
});

test('clients outside the local network are disconnected without a reply', () => {
  const { handler } = fakes();
  let destroyed = false;
  handler({ socket: { remoteAddress: '203.0.113.9', destroy: () => (destroyed = true) }, headers: {} }, {});
  assert.ok(destroyed);
});

test('the remote-control client pairs once, keeps the key and matches replies', async () => {
  assert.equal(frame('x'.repeat(10))[1] & 0x7f, 10);
  assert.equal(frame('x'.repeat(300))[1] & 0x7f, 126);
  assert.equal(frame('x'.repeat(70000))[1] & 0x7f, 127);
  let key = '';
  const sent = [];
  let receive;
  const connect = (address, onText) => {
    receive = onText;
    return {
      ready: Promise.resolve(),
      send: (text) => {
        const message = JSON.parse(text);
        sent.push(message);
        if (message.type === 'register') {
          receive(JSON.stringify({ type: 'response', id: message.id, payload: { pairingType: 'PROMPT' } }));
          setTimeout(() => receive(JSON.stringify({ type: 'registered', id: message.id, payload: { 'client-key': 'abc' } })), 5);
        } else receive(JSON.stringify({ type: 'response', id: message.id, payload: { returnValue: true, value: message.uri } }));
      },
      close: () => undefined,
    };
  };
  const ssap = new Ssap({ type: 'register', payload: { manifest: {} } }, { get: () => key, set: (k) => (key = k) }, { connect });
  const reply = await ssap.request('ssap://system/turnOff');
  assert.equal(reply.value, 'ssap://system/turnOff');
  assert.equal(key, 'abc');
  assert.equal(sent[0].payload['client-key'], undefined);
  await ssap.request('ssap://x');
  assert.equal(sent.filter((m) => m.type === 'register').length, 1);
});
