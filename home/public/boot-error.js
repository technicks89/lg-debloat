// Shown only if the app fails before it draws anything, so a TV never sits on a blank screen.
// Plain ES5 on purpose: it must run even when app.js cannot be parsed by an older webOS browser.
// Loaded before app.js; a file, not an inline script, because the page CSP is script-src 'self'.
// React reports render failures through console.error rather than a window error, so those are
// recorded too and shown if nothing has appeared a few seconds after the page loads.
(function () {
  var shown = false;
  var errors = [];
  function remember(text) {
    if (errors.length < 5) errors.push(String(text).slice(0, 400));
  }
  function show() {
    var root = document.getElementById('root');
    if (shown || !root || root.childNodes.length) return;
    shown = true;
    var box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText =
      'position:fixed;top:0;right:0;bottom:0;left:0;display:flex;flex-direction:column;' +
      'align-items:center;justify-content:center;padding:4rem;background:#17191c;color:#f2f2f2;' +
      'font:24px/1.5 sans-serif;text-align:center';
    var title = document.createElement('p');
    title.style.cssText = 'margin:0 0 1rem;font-size:36px';
    title.textContent = 'Home could not start';
    var hint = document.createElement('p');
    hint.style.cssText = 'margin:0 0 2rem';
    hint.textContent = 'Hold the Home button to open LG Home.';
    box.appendChild(title);
    box.appendChild(hint);
    for (var i = 0; i < errors.length; i += 1) {
      var info = document.createElement('p');
      info.style.cssText =
        'margin:0 0 0.5rem;max-width:80rem;color:#9aa0a6;font-size:18px;word-break:break-word';
      info.textContent = errors[i];
      box.appendChild(info);
    }
    document.body.appendChild(box);
  }
  window.addEventListener('error', function (event) {
    var where = event.filename
      ? ' (' + event.filename.split('/').pop() + ':' + event.lineno + ')'
      : '';
    remember(String(event.message || 'Unknown error') + where);
    show();
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    remember('Unhandled rejection: ' + String((reason && reason.message) || reason));
  });
  if (window.console && console.error) {
    var original = console.error;
    console.error = function () {
      var parts = [];
      for (var i = 0; i < arguments.length; i += 1) {
        var value = arguments[i];
        parts.push(value && value.stack ? value.stack : String(value));
      }
      remember(parts.join(' '));
      return original.apply(console, arguments);
    };
  }
  // Launched with {"debug": true} (luna-send ... launch '{"id": ..., "params": {"debug": true}}'),
  // an overlay describes what was rendered, for diagnosing a TV that shows nothing.
  function launchParams() {
    try {
      var system = window.PalmSystem || window.webOSSystem;
      var raw = system && system.launchParams;
      return raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};
      // ES5 requires a catch binding, even an unused one.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e) {
      return {};
    }
  }
  function describe(element) {
    var rect = element.getBoundingClientRect();
    var style = getComputedStyle(element);
    var name =
      element.tagName.toLowerCase() +
      (element.className ? '.' + String(element.className).split(' ').join('.') : '');
    return (
      name.slice(0, 60) +
      '  ' +
      Math.round(rect.width) +
      'x' +
      Math.round(rect.height) +
      ' @' +
      Math.round(rect.left) +
      ',' +
      Math.round(rect.top) +
      '  display:' +
      style.display +
      ' opacity:' +
      style.opacity +
      ' visibility:' +
      style.visibility +
      ' position:' +
      style.position +
      ' transform:' +
      style.transform +
      ' color:' +
      style.color +
      ' bg:' +
      style.backgroundColor
    );
  }
  function debugOverlay() {
    var root = document.getElementById('root');
    var lines = [
      'DEBUG  ' +
        navigator.userAgent.split(' ').slice(-3).join(' ') +
        '  ' +
        innerWidth +
        'x' +
        innerHeight
    ];
    lines.push(
      'root children: ' +
        (root ? root.childElementCount : 'no root') +
        '  html length: ' +
        (root ? root.innerHTML.length : 0)
    );
    lines.push('html font-size: ' + getComputedStyle(document.documentElement).fontSize);
    lines.push(
      'PalmSystem:' +
        typeof window.PalmSystem +
        ' webOSSystem:' +
        typeof window.webOSSystem +
        ' PalmServiceBridge:' +
        typeof window.PalmServiceBridge +
        ' webOSServiceBridge:' +
        typeof window.webOSServiceBridge +
        ' identifier:' +
        (window.PalmSystem && window.PalmSystem.identifier)
    );
    var element = root;
    for (var depth = 0; element && depth < 6; depth += 1) {
      lines.push(new Array(depth + 1).join('  ') + describe(element));
      element = element.firstElementChild;
    }
    if (root && root.firstElementChild) {
      var kids = root.firstElementChild.children;
      for (var k = 0; k < kids.length && k < 8; k += 1)
        lines.push('child ' + k + ': ' + describe(kids[k]));
    }
    for (var e = 0; e < errors.length; e += 1) lines.push('error: ' + errors[e]);
    var box = document.createElement('pre');
    box.style.cssText =
      'position:fixed;left:0;right:0;bottom:0;max-height:70%;overflow:hidden;margin:0;padding:16px;' +
      'z-index:2147483647;background:rgba(0,0,0,0.85);color:#7CFC00;font:16px/1.35 monospace;' +
      'white-space:pre-wrap;word-break:break-all;pointer-events:none';
    box.textContent = lines.join('\n');
    document.body.appendChild(box);
  }
  // Timed from script start, not window load: a never-finishing image or font would delay load.
  setTimeout(show, 10000);
  if (launchParams().debug) setTimeout(debugOverlay, 8000);
})();
