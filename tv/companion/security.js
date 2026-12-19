'use strict';
// Local-network checks, pairing codes and device tokens for the companion server.
// Node 8 (webOS 5): ES2017 and CommonJS only.
const crypto = require('crypto');

const PAIR_CODE_TTL_MS = 120000;
const PAIR_MAX_ATTEMPTS = 5;
const PAIR_START_INTERVAL_MS = 10000;
const MAX_DEVICES = 20;

function ipv4(address) {
  const value = String(address || '').replace(/^::ffff:/i, '');
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const bytes = parts.map(Number);
  if (bytes.some((byte, i) => !/^\d{1,3}$/.test(parts[i]) || byte > 255)) return null;
  return bytes;
}

// Private, loopback and link-local addresses only: the companion never answers the internet.
function isLocalAddress(address) {
  const value = String(address || '').toLowerCase();
  const v4 = ipv4(value);
  if (v4) {
    const [a, b] = v4;
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  return value === '::1' || /^f[cd][0-9a-f]{2}:/.test(value) || /^fe[89ab][0-9a-f]:/.test(value);
}

// The Host header must name this TV by a local IP address (or localhost). A DNS name is
// refused, which blocks DNS-rebinding pages on the internet from reaching the server
// through a browser on the local network.
function isAllowedHost(host) {
  if (typeof host !== 'string' || host.length > 64) return false;
  let name = host.toLowerCase();
  const bracket = /^\[([0-9a-f:]+)\](?::\d{1,5})?$/.exec(name);
  if (bracket) return isLocalAddress(bracket[1]);
  name = name.replace(/:\d{1,5}$/, '');
  if (name === 'localhost') return true;
  return ipv4(name) !== null && isLocalAddress(name);
}

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim() : '';
  return name.slice(0, 40) || 'Device';
}

// state: { devices: [{ id, name, tokenHash, created, lastSeen }] }, persisted by the caller.
class Pairing {
  constructor(state, options) {
    this.state = state;
    this.state.devices = Array.isArray(state.devices) ? state.devices : [];
    this.now = (options && options.now) || Date.now;
    this.random = (options && options.random) || crypto.randomBytes;
    this.pending = null;
    this.lastStart = -Infinity;
  }

  // Returns the new code to show on the TV, or null while rate-limited.
  start() {
    const now = this.now();
    if (now - this.lastStart < PAIR_START_INTERVAL_MS) return null;
    this.lastStart = now;
    const code = String(this.random(4).readUInt32BE(0) % 1000000).padStart(6, '0');
    this.pending = { code, expires: now + PAIR_CODE_TTL_MS, attempts: 0 };
    return code;
  }

  // Returns { token, device } on success, or { error } (the code is void after 5 tries).
  finish(code, name) {
    const pending = this.pending;
    if (!pending || this.now() > pending.expires) {
      this.pending = null;
      return { error: 'expired' };
    }
    if (!safeEqual(String(code || '').trim(), pending.code)) {
      pending.attempts += 1;
      if (pending.attempts >= PAIR_MAX_ATTEMPTS) this.pending = null;
      return { error: 'wrong-code' };
    }
    this.pending = null;
    const token = this.random(32).toString('hex');
    const device = {
      id: this.random(8).toString('hex'),
      name: cleanName(name),
      tokenHash: hash(token),
      created: this.now(),
      lastSeen: this.now(),
    };
    this.state.devices.push(device);
    this.state.devices.sort((a, b) => b.lastSeen - a.lastSeen);
    this.state.devices.length = Math.min(this.state.devices.length, MAX_DEVICES);
    return { token, device };
  }

  // The paired device for an Authorization header value, or null.
  authorize(header) {
    const match = /^Bearer ([0-9a-f]{64})$/.exec(String(header || ''));
    if (!match) return null;
    const digest = hash(match[1]);
    const device = this.state.devices.find((entry) => safeEqual(entry.tokenHash, digest));
    if (device) device.lastSeen = this.now();
    return device || null;
  }

  revoke(id) {
    const before = this.state.devices.length;
    this.state.devices = this.state.devices.filter((device) => device.id !== id);
    return this.state.devices.length !== before;
  }

  list() {
    return this.state.devices.map((device) => ({
      id: device.id,
      name: device.name,
      created: device.created,
      lastSeen: device.lastSeen,
    }));
  }
}

module.exports = { isLocalAddress, isAllowedHost, Pairing, cleanName, PAIR_CODE_TTL_MS };
