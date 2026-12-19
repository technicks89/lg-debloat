'use strict';
// Companion page for phones and computers on the local network. No dependencies, no
// outside requests: everything goes to the TV that served this page.
(() => {
  const TOKEN_KEY = 'lg-debloat-companion-token';
  const $ = (id) => document.getElementById(id);
  let token = localStorage.getItem(TOKEN_KEY) || '';
  let previewOn = false;
  let previewUrl = '';

  const setStatus = (text) => {
    $('status').textContent = text;
  };

  async function call(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    if (response.status === 401) {
      forget(false);
      throw new Error('This device is no longer paired.');
    }
    const type = response.headers.get('Content-Type') || '';
    const value = type.startsWith('image/') ? await response.blob() : await response.json();
    if (!response.ok) throw new Error((value && value.error) || `Error ${response.status}`);
    return value;
  }

  function show(paired) {
    $('pair').hidden = paired;
    $('remote').hidden = !paired;
    if (!paired) stopPreview();
  }

  function forget(clearServer) {
    if (clearServer && token)
      call('GET', '/api/devices')
        .then((list) => call('DELETE', `/api/devices/${list.current}`))
        .catch(() => undefined);
    token = '';
    localStorage.removeItem(TOKEN_KEY);
    show(false);
    setStatus('Not paired');
  }

  async function refresh() {
    if (!token) {
      show(false);
      setStatus('Not paired');
      return;
    }
    try {
      const status = await call('GET', '/api/status');
      show(true);
      setStatus(`Paired as ${status.device.name}`);
      loadDevices();
    } catch (error) {
      setStatus(error.message);
    }
  }

  // Pairing
  $('pair-start').addEventListener('click', async () => {
    $('pair-message').textContent = '';
    try {
      await call('POST', '/api/pair/start', {});
      $('pair-message').textContent = '';
      setStatus('Code shown on the TV');
      $('pair-code').focus();
    } catch (error) {
      $('pair-message').textContent = error.message;
    }
  });
  $('pair-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const result = await call('POST', '/api/pair/finish', {
        code: $('pair-code').value,
        name: $('pair-name').value || navigator.platform || 'Device',
      });
      token = result.token;
      localStorage.setItem(TOKEN_KEY, token);
      $('pair-code').value = '';
      refresh();
    } catch (error) {
      $('pair-message').textContent = error.message;
    }
  });

  // Buttons
  const press = (name) =>
    call('POST', '/api/button', { name }).catch((error) => setStatus(error.message));
  document.querySelectorAll('[data-button]').forEach((button) => {
    button.addEventListener('click', () => press(button.dataset.button));
  });
  const keys = {
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
    Enter: 'ENTER',
    Escape: 'BACK',
    Backspace: 'BACK',
  };
  document.addEventListener('keydown', (event) => {
    if ($('remote').hidden || event.target instanceof HTMLInputElement) return;
    if (event.target instanceof HTMLButtonElement && event.key === 'Enter') return;
    const name = keys[event.key];
    if (!name) return;
    event.preventDefault();
    press(name);
  });

  // Touchpad: drag moves the pointer, a short tap clicks.
  const pad = $('touchpad');
  let last = null;
  let moved = 0;
  let pending = { dx: 0, dy: 0 };
  let sending = false;
  const flush = () => {
    if (sending || (!pending.dx && !pending.dy)) return;
    const step = pending;
    pending = { dx: 0, dy: 0 };
    sending = true;
    call('POST', '/api/pointer', { type: 'move', dx: step.dx, dy: step.dy })
      .catch(() => undefined)
      .then(() => {
        sending = false;
        flush();
      });
  };
  pad.addEventListener('pointerdown', (event) => {
    pad.setPointerCapture(event.pointerId);
    last = { x: event.clientX, y: event.clientY };
    moved = 0;
  });
  pad.addEventListener('pointermove', (event) => {
    if (!last) return;
    const dx = Math.round((event.clientX - last.x) * 1.6);
    const dy = Math.round((event.clientY - last.y) * 1.6);
    last = { x: event.clientX, y: event.clientY };
    moved += Math.abs(dx) + Math.abs(dy);
    pending = { dx: pending.dx + dx, dy: pending.dy + dy };
    flush();
  });
  pad.addEventListener('pointerup', () => {
    if (last && moved < 6) call('POST', '/api/pointer', { type: 'click' }).catch(() => undefined);
    last = null;
  });

  // Typing
  $('type-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('type-text').value;
    if (!text) return;
    call('POST', '/api/text', { text })
      .then(() => {
        $('type-text').value = '';
      })
      .catch((error) => setStatus(error.message));
  });
  $('type-delete').addEventListener('click', () =>
    call('POST', '/api/text', { action: 'delete' }).catch((error) => setStatus(error.message)),
  );
  $('type-enter').addEventListener('click', () =>
    call('POST', '/api/text', { action: 'enter' }).catch((error) => setStatus(error.message)),
  );

  // Live preview: one request at a time, paused while the page is hidden.
  async function previewLoop() {
    while (previewOn && !document.hidden) {
      try {
        const image = await call('GET', '/api/screen?w=960');
        const next = URL.createObjectURL(image);
        $('screen').src = next;
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = next;
        $('screen').hidden = false;
        $('screen-off').hidden = true;
      } catch (error) {
        setStatus(error.message);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  function stopPreview() {
    previewOn = false;
    $('preview-toggle').setAttribute('aria-pressed', 'false');
    $('preview-toggle').textContent = 'Show TV screen';
    $('screen').hidden = true;
    $('screen-off').hidden = false;
  }
  $('preview-toggle').addEventListener('click', () => {
    if (previewOn) return stopPreview();
    previewOn = true;
    $('preview-toggle').setAttribute('aria-pressed', 'true');
    $('preview-toggle').textContent = 'Hide TV screen';
    previewLoop();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && previewOn) previewLoop();
  });

  // Devices and power
  async function loadDevices() {
    try {
      const { devices, current } = await call('GET', '/api/devices');
      const list = $('devices');
      list.textContent = '';
      for (const device of devices) {
        const item = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = device.id === current ? `${device.name} (this device)` : device.name;
        item.append(name);
        if (device.id !== current) {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = 'Remove';
          remove.addEventListener('click', () =>
            call('DELETE', `/api/devices/${device.id}`).then(loadDevices, (error) =>
              setStatus(error.message),
            ),
          );
          item.append(remove);
        }
        list.append(item);
      }
    } catch (error) {
      setStatus(error.message);
    }
  }
  $('forget').addEventListener('click', () => forget(true));
  $('power-off').addEventListener('click', () => {
    if (window.confirm('Turn the TV off?'))
      call('POST', '/api/power', { action: 'off' }).catch((error) => setStatus(error.message));
  });

  refresh();
})();
