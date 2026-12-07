// Minimal DOM stand-in so mountJimBrowser can run under node:test.
class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.style = {};
    this.children = [];
    this.listeners = new Map();
    this.width = 0;
    this.height = 0;
    this.value = '';
    this.painted = [];
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  replaceChildren(...nodes) { this.children = nodes; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute() {}
  focus() { this.focused = true; }
  getBoundingClientRect() { return { width: 640, height: 440 }; }
  getContext() {
    const el = this;
    return {
      setTransform() {}, fillRect() {},
      fillText(ch, x, y) { el.painted.push({ ch, x, y }); },
      set fillStyle(_v) {}, set textBaseline(_v) {}, set font(_v) {},
    };
  }
  fire(type, init = {}) {
    const event = { type, preventDefault() { this.defaultPrevented = true; }, ...init };
    for (const fn of this.listeners.get(type) ?? []) fn(event);
    return event;
  }
}

function unrefTimer(fn, ms) {
  const timer = setTimeout(fn, ms);
  timer.unref?.();
  return timer;
}

export function installFakeDom() {
  globalThis.document = { createElement: (tag) => new FakeElement(tag) };
  globalThis.window = {
    devicePixelRatio: 1,
    requestAnimationFrame: (fn) => unrefTimer(() => fn(performance.now()), 16),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => unrefTimer(fn, ms),
  };
  return new FakeElement('div');
}

export function key(init) {
  return { key: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, isComposing: false, keyCode: 0, ...init };
}

/** The rows of text most recently painted, reconstructed from fillText calls. */
export function paintedRows(canvas) {
  const byY = new Map();
  for (const { ch, x, y } of canvas.painted) {
    const row = byY.get(y) ?? [];
    row.push([x, ch]);
    byY.set(y, row);
  }
  return [...byY.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => cells.sort((a, b) => a[0] - b[0]).map(([, c]) => c).join(''));
}

export const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
