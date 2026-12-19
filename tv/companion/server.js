'use strict';
// lg-debloat companion: a local-network page for phones and computers to pair with the TV,
// use it as a remote, type on it and watch a live preview. Node 8 (webOS 5): ES2017,
// CommonJS, built-in modules only. Started by companion.sh from a Homebrew boot hook.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { isLocalAddress, isAllowedHost, Pairing, PAIR_CODE_TTL_MS } = require('./security');

const PORT = 8686;
const MAX_BODY = 16 * 1024;
const SCREEN_SIZES = { 640: 360, 960: 540, 1280: 720 };
// Remote buttons the TV's pointer socket accepts; anything else is refused.
const BUTTONS = new Set(
  (
    'LEFT RIGHT UP DOWN ENTER BACK HOME EXIT MENU INFO QMENU DASH ASTERISK CC ' +
    'VOLUMEUP VOLUMEDOWN MUTE CHANNELUP CHANNELDOWN PLAY PAUSE STOP REWIND FASTFORWARD ' +
    'RED GREEN YELLOW BLUE 0 1 2 3 4 5 6 7 8 9'
  ).split(' '),
);
const PAGE_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; " +
    "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};

function send(res, status, body, type) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(
    status,
    Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': type || 'application/json',
      'Content-Length': data.length,
    }),
  );
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
      else if (size > 64 * MAX_BODY) req.destroy(); // Discard, but do not read forever.
    });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(Object.assign(new Error('Request too large'), { status: 413 }));
      try {
        const value = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
        resolve(value && typeof value === 'object' && !Array.isArray(value) ? value : {});
      } catch (error) {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, Math.round(Number(value) || 0)));

// deps: { pairing, ssap, tv: { toast, screen, foregroundApp }, page: { [file]: Buffer }, save }
function createHandler(deps) {
  const { pairing, ssap, tv, page, save } = deps;

  async function api(req, res, route) {
    if (route === 'POST /api/pair/start') {
      const code = pairing.start();
      if (!code) return send(res, 429, { error: 'Wait a few seconds before asking for a new code.' });
      await tv.toast(`Companion pairing code: ${code}`);
      return send(res, 200, { expiresIn: PAIR_CODE_TTL_MS / 1000 });
    }
    if (route === 'POST /api/pair/finish') {
      const body = await readJson(req);
      const result = pairing.finish(body.code, body.name);
      if (result.error)
        return send(res, 403, {
          error: result.error === 'expired' ? 'That code expired. Ask for a new one.' : 'Wrong code.',
        });
      save();
      return send(res, 200, { token: result.token, device: { id: result.device.id, name: result.device.name } });
    }
    const device = pairing.authorize(req.headers.authorization);
    if (!device) return send(res, 401, { error: 'Pair this device first.' });
    if (route === 'GET /api/status') {
      const app = await tv.foregroundApp().catch(() => '');
      return send(res, 200, { device: { id: device.id, name: device.name }, app });
    }
    if (route.indexOf('GET /api/screen') === 0) {
      const width = Number(/[?&]w=(\d+)/.exec(req.url) ? /[?&]w=(\d+)/.exec(req.url)[1] : 960);
      const height = SCREEN_SIZES[width];
      if (!height) return send(res, 400, { error: 'Unsupported size' });
      return send(res, 200, await tv.screen(width, height), 'image/jpeg');
    }
    if (route === 'GET /api/devices') return send(res, 200, { devices: pairing.list(), current: device.id });
    if (route.indexOf('DELETE /api/devices/') === 0) {
      const id = route.slice('DELETE /api/devices/'.length);
      if (!/^[0-9a-f]{16}$/.test(id) || !pairing.revoke(id)) return send(res, 404, { error: 'No such device' });
      save();
      return send(res, 200, {});
    }
    const body = await readJson(req);
    if (route === 'POST /api/button') {
      if (!BUTTONS.has(body.name)) return send(res, 400, { error: 'Unknown button' });
      await ssap.button(body.name);
      return send(res, 200, {});
    }
    if (route === 'POST /api/pointer') {
      if (body.type === 'move') await ssap.move(clamp(body.dx, 200), clamp(body.dy, 200), false);
      else if (body.type === 'click') await ssap.click();
      else if (body.type === 'scroll') await ssap.scroll(clamp(body.dx, 200), clamp(body.dy, 200));
      else return send(res, 400, { error: 'Unknown pointer action' });
      return send(res, 200, {});
    }
    if (route === 'POST /api/text') {
      if (body.action === 'enter') await ssap.request('ssap://com.webos.service.ime/sendEnterKey');
      else if (body.action === 'delete')
        await ssap.request('ssap://com.webos.service.ime/deleteCharacters', { count: 1 });
      else if (typeof body.text === 'string' && body.text.length > 0 && body.text.length <= 500)
        await ssap.request('ssap://com.webos.service.ime/insertText', { text: body.text, replace: 0 });
      else return send(res, 400, { error: 'Nothing to type' });
      return send(res, 200, {});
    }
    if (route === 'POST /api/power') {
      if (body.action !== 'off') return send(res, 400, { error: 'Unknown power action' });
      await ssap.request('ssap://system/turnOff');
      return send(res, 200, {});
    }
    return send(res, 404, { error: 'Not found' });
  }

  return function handle(req, res) {
    // Local network only: refuse other clients and Host names outright.
    if (!isLocalAddress(req.socket.remoteAddress)) {
      req.socket.destroy();
      return;
    }
    if (!isAllowedHost(req.headers.host)) return send(res, 403, { error: 'Open this page by the TV’s IP address.' });
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return send(res, 403, { error: 'Cross-origin request refused' });
    const pathname = req.url.split('?')[0];
    if (req.method === 'GET' && PAGE_FILES[pathname]) {
      const [file, type] = PAGE_FILES[pathname];
      return send(res, 200, page[file], type);
    }
    // JSON bodies force a CORS preflight that this server never approves, so other web
    // pages cannot send these requests from a browser on the local network.
    if ((req.method === 'POST' || req.method === 'DELETE') && !/^application\/json\b/.test(req.headers['content-type'] || ''))
      return send(res, 415, { error: 'Send JSON' });
    if (pathname.indexOf('/api/') !== 0) return send(res, 404, { error: 'Not found' });
    api(req, res, `${req.method} ${pathname}`).catch((error) => {
      if (!res.headersSent) send(res, error.status || 502, { error: error.status ? error.message : `The TV refused: ${error.message}` });
    });
  };
}

function loadState(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch (error) {
    return {};
  }
}

function saveState(file, state) {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function main() {
  const { Ssap } = require('./ssap');
  const tvCalls = require('./tv');
  const dir = __dirname;
  const stateFile = path.join(dir, 'state.json');
  const state = loadState(stateFile);
  const save = () => saveState(stateFile, state);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'ssap-manifest.json'), 'utf8'));
  const ssap = new Ssap(manifest, {
    get: () => state.ssapKey || '',
    set: (key) => {
      state.ssapKey = key;
      save();
    },
  });
  const page = {};
  for (const name of ['index.html', 'app.js', 'app.css']) page[name] = fs.readFileSync(path.join(dir, 'page', name));
  const handler = createHandler({
    pairing: new Pairing(state),
    ssap,
    tv: { toast: tvCalls.toast, screen: tvCalls.screenCapturer(), foregroundApp: tvCalls.foregroundApp },
    page,
    save,
  });
  http.createServer(handler).listen(PORT, '0.0.0.0', () => console.log(`companion listening on ${PORT}`));
  // Register early so LG's one-time prompt appears while someone is at the TV.
  ssap.ready().catch((error) => console.log(`remote control not ready: ${error.message}`));
}

if (require.main === module) main();

module.exports = { createHandler, BUTTONS, PORT };
