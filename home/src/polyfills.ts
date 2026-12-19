// webOS 5.x runs Chromium 68. esbuild lowers newer syntax (see tools/build.mjs target), but it
// does not add missing built-ins. These cover the ones this app and its bundled dependencies call.
// Each is installed only when absent, so modern browsers keep their native versions.
// Import this module first in main.tsx, before anything that might use them.

function define(target: object, name: string, value: unknown) {
  if (!(name in target)) {
    Object.defineProperty(target, name, { value, writable: true, configurable: true });
  }
}

// Chrome 69
define(Array.prototype, 'flatMap', function flatMap<
  T,
  U,
>(this: T[], callback: (value: T, index: number, array: T[]) => U | readonly U[], thisArg?: unknown): U[] {
  const result: U[] = [];
  for (let index = 0; index < this.length; index += 1) {
    if (!(index in this)) continue;
    const mapped = callback.call(thisArg, this[index]!, index, this);
    if (Array.isArray(mapped)) result.push(...(mapped as U[]));
    else result.push(mapped as U);
  }
  return result;
});

// Chrome 73
define(
  Object,
  'fromEntries',
  function fromEntries(entries: Iterable<readonly [PropertyKey, unknown]>) {
    const result: Record<PropertyKey, unknown> = {};
    for (const [key, value] of entries) result[key] = value;
    return result;
  },
);

// Chrome 76
define(Promise, 'allSettled', function allSettled(values: Iterable<unknown>) {
  return Promise.all(
    Array.from(values, (value) =>
      Promise.resolve(value).then(
        (result) => ({ status: 'fulfilled' as const, value: result }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      ),
    ),
  );
});

// Chrome 71. Same timing (a microtask); an exception is rethrown outside the promise so it reaches
// window error handlers, as with the native function, instead of becoming an unhandled rejection.
define(window, 'queueMicrotask', function queueMicrotask(callback: () => void) {
  Promise.resolve()
    .then(callback)
    .catch((error: unknown) =>
      setTimeout(() => {
        throw error;
      }),
    );
});

// Chrome 85. A string pattern is replaced literally; unlike the native method, `$` sequences in
// the replacement are not expanded (the app only inserts plain values). A global RegExp uses the
// native replace, as the specification does.
define(
  String.prototype,
  'replaceAll',
  function replaceAll(this: string, pattern: string | RegExp, replacement: string): string {
    if (pattern instanceof RegExp) {
      if (!pattern.global) throw new TypeError('replaceAll must be called with a global RegExp');
      return this.replace(pattern, replacement);
    }
    return this.split(pattern).join(replacement);
  },
);

export {};
