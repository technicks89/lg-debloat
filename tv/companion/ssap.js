'use strict';
// Minimal client for the TV's own remote-control API (SSAP) on ws://127.0.0.1:3000, the API
// LG's phone apps use. The companion connects to it on the TV itself; nothing leaves the TV.
// The first registration shows LG's "allow this device" prompt; the client key it returns
// is kept so later connections are silent. Node 8: ES2017, CommonJS, no dependencies.
const net = require('net');
const crypto = require('crypto');
const url = require('url');

const REQUEST_TIMEOUT_MS = 8000;
const PROMPT_TIMEOUT_MS = 60000;

function frame(text) {
  const data = Buffer.from(text);
  const mask = crypto.randomBytes(4);
  const len = data.length;
  let head;
  if (len < 126) head = Buffer.from([0x81, 0x80 | len]);
  else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x81;
    head[1] = 0x80 | 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x81;
    head[1] = 0x80 | 127;
    head.writeUInt32BE(0, 2);
    head.writeUInt32BE(len, 6);
  }
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) body[i] = data[i] ^ mask[i % 4];
  return Buffer.concat([head, mask, body]);
}

// A tiny text-only WebSocket client for a trusted local server.
function connect(address, onText, onClose) {
  const target = url.parse(address);
  const socket = net.connect(Number(target.port) || 80, target.hostname);
  let buffer = Buffer.alloc(0);
  let open = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    socket.destroy();
    onClose();
  };
  const ready = new Promise((resolve, reject) => {
    socket.on('connect', () => {
      socket.write(
        `GET ${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nUpgrade: websocket\r\n` +
          `Connection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n` +
          'Sec-WebSocket-Version: 13\r\n\r\n',
      );
    });
    socket.on('error', (error) => {
      if (!open) reject(error);
      close();
    });
    socket.on('close', () => {
      if (!open) reject(new Error('Connection closed'));
      close();
    });
    socket.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      if (!open) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        if (!/^HTTP\/1\.1 101 /.test(buffer.slice(0, end).toString())) {
          reject(new Error('WebSocket upgrade refused'));
          close();
          return;
        }
        buffer = buffer.slice(end + 4);
        open = true;
        resolve();
      }
      while (buffer.length >= 2) {
        let len = buffer[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) return;
          len = buffer.readUInt32BE(6);
          offset = 10;
        }
        if (buffer.length < offset + len) return;
        const opcode = buffer[0] & 0x0f;
        const payload = buffer.slice(offset, offset + len);
        buffer = buffer.slice(offset + len);
        if (opcode === 1) onText(payload.toString());
        else if (opcode === 8) close();
      }
    });
  });
  return {
    ready,
    send: (text) => socket.write(frame(text)),
    close,
  };
}

class Ssap {
  // manifest: LG's registration message; store: { get(), set(key) } for the client key.
  constructor(manifest, store, options) {
    this.manifest = manifest;
    this.store = store;
    this.address = (options && options.address) || 'ws://127.0.0.1:3000/';
    this.connectImpl = (options && options.connect) || connect;
    this.main = null;
    this.pointer = null;
    this.waiting = new Map();
    this.nextId = 1;
    this.registering = null;
  }

  // Connect and register once; concurrent callers share the attempt.
  ready() {
    if (this.main) return Promise.resolve();
    if (this.registering) return this.registering;
    this.registering = this.register().then(
      () => {
        this.registering = null;
      },
      (error) => {
        this.registering = null;
        throw error;
      },
    );
    return this.registering;
  }

  async register() {
    const connection = this.connectImpl(
      this.address,
      (text) => this.receive(text),
      () => this.dropped(connection),
    );
    await connection.ready;
    const message = JSON.parse(JSON.stringify(this.manifest));
    const key = this.store.get();
    if (key) message.payload['client-key'] = key;
    message.id = 'register';
    const registered = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete('register');
        reject(new Error('The TV did not allow the companion. Accept the prompt on the TV.'));
      }, PROMPT_TIMEOUT_MS);
      this.waiting.set('register', (reply) => {
        if (reply.type === 'response') return false; // Prompt shown; keep waiting.
        clearTimeout(timer);
        this.waiting.delete('register');
        if (reply.type === 'registered' && reply.payload && reply.payload['client-key']) {
          resolve(reply.payload['client-key']);
        } else reject(new Error((reply.error || 'Registration refused').toString()));
        return true;
      });
    });
    connection.send(JSON.stringify(message));
    try {
      const clientKey = await registered;
      if (clientKey !== key) this.store.set(clientKey);
    } catch (error) {
      connection.close();
      throw error;
    }
    this.main = connection;
  }

  receive(text) {
    let reply;
    try {
      reply = JSON.parse(text);
    } catch (error) {
      return;
    }
    const handler = this.waiting.get(reply.id);
    if (handler) handler(reply);
  }

  dropped(connection) {
    if (this.main === connection) this.main = null;
    for (const [id, handler] of this.waiting) {
      if (id !== 'register') handler({ type: 'error', error: 'Connection to the TV closed' });
    }
  }

  async request(uri, payload) {
    await this.ready();
    const id = `r${this.nextId++}`;
    const main = this.main;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error('The TV did not answer'));
      }, REQUEST_TIMEOUT_MS);
      this.waiting.set(id, (reply) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        if (reply.type === 'response' && reply.payload && reply.payload.returnValue !== false)
          resolve(reply.payload);
        else reject(new Error(String(reply.error || (reply.payload && reply.payload.errorText) || 'Refused')));
      });
      main.send(JSON.stringify({ type: 'request', id, uri, payload: payload || {} }));
    });
  }

  // The pointer socket carries buttons, pointer moves, clicks and scrolls.
  async sendPointer(message) {
    if (!this.pointer) {
      const reply = await this.request('ssap://com.webos.service.networkinput/getPointerInputSocket');
      const connection = this.connectImpl(
        reply.socketPath,
        () => undefined,
        () => {
          if (this.pointer === connection) this.pointer = null;
        },
      );
      await connection.ready;
      this.pointer = connection;
    }
    this.pointer.send(message);
  }

  button(name) {
    return this.sendPointer(`type:button\nname:${name}\n\n`);
  }

  move(dx, dy, down) {
    return this.sendPointer(`type:move\ndx:${dx}\ndy:${dy}\ndown:${down ? 1 : 0}\n\n`);
  }

  click() {
    return this.sendPointer('type:click\n\n');
  }

  scroll(dx, dy) {
    return this.sendPointer(`type:scroll\ndx:${dx}\ndy:${dy}\n\n`);
  }

  close() {
    if (this.pointer) this.pointer.close();
    if (this.main) this.main.close();
  }
}

module.exports = { Ssap, connect, frame };
