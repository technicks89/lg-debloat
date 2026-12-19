// Builds legacy.css: fallbacks for CSS that webOS 5 (Chromium 68) ignores, generated from the
// app's own compiled CSS so they never drift from it. public/compat.js loads the file only when
// the browser lacks flexbox `gap` (Chromium < 84); modern browsers never see it.
//
// It is loaded before app.css. Every generated rule has the same or lower specificity than the
// app's own rules for the same elements, so explicit margins in app.css (such as
// `margin-left: auto`) still win. Covered:
// - flexbox gap / row-gap / column-gap  -> margins on the container's children
// - :focus-visible                      -> the same rule for :focus (with a raised specificity,
//                                          as app.css resets `button:focus` after this file)
// - clamp()                             -> the value it resolves to on a 1920 x 1080 TV

const VIEWPORT = { vw: 1920 / 100, vh: 1080 / 100 };
const REM = 16; // The root font-size clamp resolves to 16px at 1920 wide.

// Minimal parser for esbuild's minified CSS output: rules, and at-rules with or without bodies.
function parse(css) {
  let index = 0;
  function readUntil(stops) {
    let out = '';
    let depth = 0;
    while (index < css.length) {
      const char = css[index];
      if (char === '"' || char === "'") {
        const end = css.indexOf(char, index + 1);
        out += css.slice(index, end + 1);
        index = end + 1;
        continue;
      }
      if (char === '/' && css[index + 1] === '*') {
        index = css.indexOf('*/', index) + 2;
        continue;
      }
      if (char === '(' || char === '[') depth += 1;
      if (char === ')' || char === ']') depth -= 1;
      if (depth === 0 && stops.includes(char)) return out;
      out += char;
      index += 1;
    }
    return out;
  }
  function block() {
    const nodes = [];
    while (index < css.length) {
      while (/\s/.test(css[index] ?? '')) index += 1;
      if (index >= css.length || css[index] === '}') {
        index += 1;
        return nodes;
      }
      const prelude = readUntil(['{', ';', '}']).trim();
      const char = css[index];
      if (char === ';') {
        index += 1;
        nodes.push({ type: 'statement', text: prelude + ';' });
      } else if (char === '{') {
        index += 1;
        if (prelude.startsWith('@')) {
          const name = prelude.slice(1).split(/[\s(]/)[0];
          if (name === 'media' || name === 'supports') {
            nodes.push({ type: 'group', prelude, children: block() });
          } else {
            // @font-face, @keyframes and the like: nothing to fall back on.
            let depth = 1;
            while (index < css.length && depth) {
              if (css[index] === '{') depth += 1;
              if (css[index] === '}') depth -= 1;
              index += 1;
            }
          }
        } else {
          const body = readUntil(['}']);
          index += 1;
          nodes.push({ type: 'rule', selector: prelude, declarations: declarations(body) });
        }
      } else {
        index += 1;
      }
    }
    return nodes;
  }
  return block();
}

function declarations(body) {
  const result = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= body.length; i += 1) {
    const char = body[i];
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (i === body.length || (char === ';' && depth === 0)) {
      const text = body.slice(start, i).trim();
      start = i + 1;
      const colon = text.indexOf(':');
      if (colon > 0)
        result.push([text.slice(0, colon).trim().toLowerCase(), text.slice(colon + 1).trim()]);
    }
  }
  return result;
}

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '(' || char === '[') depth += 1;
    if (char === ')' || char === ']') depth -= 1;
    if (depth === 0 && (separator === ' ' ? /\s/.test(char) : char === separator)) {
      if (i > start) parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (start < text.length) parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function toPixels(value) {
  const match = /^(-?[\d.]+)(px|rem|em|vw|vh)?$/.exec(value.trim());
  if (!match) return undefined;
  const number = Number(match[1]);
  const unit = match[2] ?? 'px';
  if (unit === 'px') return number;
  if (unit === 'rem' || unit === 'em') return number * REM;
  return number * VIEWPORT[unit];
}

// Replace each clamp(min, preferred, max) with the value it has on the TV, or undefined when an
// argument cannot be resolved statically (var(), calc(), percentages).
function resolveClamp(value) {
  let failed = false;
  const resolved = value.replace(/clamp\(([^()]*)\)/g, (_, inner) => {
    const [min, preferred, max] = splitTopLevel(inner, ',').map(toPixels);
    if (min === undefined || preferred === undefined || max === undefined) {
      failed = true;
      return '';
    }
    return `${Math.round(Math.min(max, Math.max(min, preferred)) * 100) / 100}px`;
  });
  return failed ? undefined : resolved;
}

function serialize(nodes) {
  return nodes
    .map((node) =>
      node.type === 'group'
        ? node.children.length
          ? `${node.prelude}{${serialize(node.children)}}`
          : ''
        : `${node.selector}{${node.declarations.map(([p, v]) => `${p}:${v}`).join(';')}}`,
    )
    .join('');
}

export function legacyCss(css) {
  const tree = parse(css);

  // Flex settings per selector across the whole sheet. A gap is often declared in a different
  // rule (or media query) from the display it applies to; the last value wins, as in the cascade.
  const layout = new Map();
  (function collect(nodes) {
    for (const node of nodes) {
      if (node.type === 'group') collect(node.children);
      if (node.type !== 'rule') continue;
      for (const selector of splitTopLevel(node.selector, ',')) {
        const entry = layout.get(selector) ?? {};
        for (const [property, value] of node.declarations) {
          if (property === 'display') entry.display = value;
          if (property === 'flex-direction') entry.direction = value;
          if (property === 'flex-wrap') entry.wrap = value;
          if (property === 'flex-flow') {
            for (const part of value.split(/\s+/)) {
              if (/wrap/.test(part)) entry.wrap = part;
              else entry.direction = part;
            }
          }
        }
        layout.set(selector, entry);
      }
    }
  })(tree);

  function convert(nodes) {
    const out = [];
    for (const node of nodes) {
      if (node.type === 'group') {
        out.push({ type: 'group', prelude: node.prelude, children: convert(node.children) });
        continue;
      }
      if (node.type !== 'rule') continue;

      // clamp(): a fixed equivalent for the same selector.
      const clamped = node.declarations.flatMap(([property, value]) => {
        if (!value.includes('clamp(')) return [];
        const resolved = resolveClamp(value);
        return resolved === undefined ? [] : [[property, resolved]];
      });
      if (clamped.length)
        out.push({ type: 'rule', selector: node.selector, declarations: clamped });

      // :focus-visible -> :focus. `html` raises specificity past app.css's own `:focus` resets.
      if (node.selector.includes(':focus-visible')) {
        out.push({
          type: 'rule',
          selector: splitTopLevel(node.selector, ',')
            .map((selector) => `html ${selector.replaceAll(':focus-visible', ':focus')}`)
            .join(','),
          declarations: node.declarations,
        });
      }

      // Flexbox gap -> child margins.
      let rowGap;
      let columnGap;
      for (const [property, value] of node.declarations) {
        const resolved = value.includes('clamp(') ? resolveClamp(value) : value;
        if (resolved === undefined) continue;
        if (property === 'gap') {
          const [row, column = row] = splitTopLevel(resolved, ' ');
          rowGap = row;
          columnGap = column;
        }
        if (property === 'row-gap') rowGap = resolved;
        if (property === 'column-gap') columnGap = resolved;
      }
      if (rowGap === undefined && columnGap === undefined) continue;
      for (const selector of splitTopLevel(node.selector, ',')) {
        if (selector.includes('::') || /:(before|after)\b/.test(selector)) continue;
        const own = Object.fromEntries(node.declarations);
        const known = layout.get(selector) ?? {};
        const display = own.display ?? known.display;
        if (display !== 'flex' && display !== 'inline-flex') continue;
        const direction = own['flex-direction'] ?? known.direction ?? 'row';
        const wraps = /^wrap/.test(own['flex-wrap'] ?? known.wrap ?? 'nowrap');
        const vertical = direction.startsWith('column');
        const reverse = direction.endsWith('-reverse');
        if (wraps) {
          const declarations = [];
          if (columnGap && columnGap !== '0') declarations.push(['margin-right', columnGap]);
          if (rowGap && rowGap !== '0') declarations.push(['margin-bottom', rowGap]);
          if (declarations.length)
            out.push({ type: 'rule', selector: `${selector}>*`, declarations });
          continue;
        }
        const size = vertical ? rowGap : columnGap;
        if (!size || size === '0' || size === 'normal') continue;
        const side = vertical
          ? reverse
            ? 'margin-bottom'
            : 'margin-top'
          : reverse
            ? 'margin-right'
            : 'margin-left';
        out.push({ type: 'rule', selector: `${selector}>*+*`, declarations: [[side, size]] });
      }
    }
    return out;
  }

  return serialize(convert(tree));
}
