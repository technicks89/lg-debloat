'use strict';
// Root-side TV calls for the companion, through luna-send. Node 8: ES2017, CommonJS.
const childProcess = require('child_process');
const fs = require('fs');

const SCREEN_FILE = '/tmp/lg-debloat-companion-screen.jpg';
const MIN_CAPTURE_INTERVAL_MS = 200;

function luna(uri, payload, timeout) {
  return new Promise((resolve, reject) => {
    childProcess.execFile(
      '/usr/bin/luna-send',
      ['-n', '1', '-w', String(timeout || 5000), uri, JSON.stringify(payload || {})],
      { timeout: (timeout || 5000) + 2000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          const reply = JSON.parse(stdout);
          if (reply.returnValue === false) reject(new Error(reply.errorText || 'Refused'));
          else resolve(reply);
        } catch (parseError) {
          reject(new Error('Unreadable reply'));
        }
      },
    );
  });
}

function toast(message) {
  return luna('luna://com.webos.notification/createToast', {
    sourceId: 'io.github.technicks89.home',
    message,
  }).catch(() => luna('luna://com.webos.notification/createToast', { message }));
}

// One capture at a time, at most five a second; concurrent viewers share the latest image.
function screenCapturer(options) {
  const capture = (options && options.luna) || luna;
  const read = (options && options.read) || ((path) => fs.readFileSync(path));
  const now = (options && options.now) || Date.now;
  let running = null;
  let last = { at: -Infinity, image: null };
  return function screen(width, height) {
    if (last.image && now() - last.at < MIN_CAPTURE_INTERVAL_MS) return Promise.resolve(last.image);
    if (running) return running;
    running = capture(
      'luna://com.webos.service.capture/executeOneShot',
      { path: SCREEN_FILE, method: 'DISPLAY', format: 'JPG', width, height },
      8000,
    )
      .then(() => {
        last = { at: now(), image: read(SCREEN_FILE) };
        running = null;
        return last.image;
      })
      .catch((error) => {
        running = null;
        throw error;
      });
    return running;
  };
}

async function foregroundApp() {
  const reply = await luna('luna://com.webos.applicationManager/getForegroundAppInfo', {});
  return typeof reply.appId === 'string' ? reply.appId : '';
}

module.exports = { luna, toast, screenCapturer, foregroundApp };
