import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { drawSurfaceCell, CELL_W, CELL_H } from '../dist/web/canvas-presenter.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';

function recorder() {
  const calls = [];
  const ctx = {
    set fillStyle(v) {
      calls.push(['style', v]);
    },
    fillRect: (...a) => calls.push(['rect', ...a]),
    fillText: (...a) => calls.push(['text', ...a]),
  };
  return { ctx, calls };
}

describe('browser canvas presenter cells', () => {
  it('prefers packed RGB over ColorRef and keeps ColorRef as the fallback', () => {
    const { ctx, calls } = recorder();
    drawSurfaceCell(
      ctx,
      { char: 'a', fg: '#111111', bg: '#222222', fgRGB: [1, 2, 3], bgRGB: [4, 5, 6] },
      0,
      0,
    );
    assert.deepEqual(
      calls.filter((c) => c[0] === 'style').map((c) => c[1]),
      ['rgb(4, 5, 6)', 'rgb(1, 2, 3)'],
    );
    const fallback = recorder();
    drawSurfaceCell(fallback.ctx, { char: 'a', fg: '#111111', bg: { hex: '#222222' } }, 0, 0);
    assert.deepEqual(
      fallback.calls.filter((c) => c[0] === 'style').map((c) => c[1]),
      ['#222222', '#111111'],
    );
  });

  it('underlines space and ordinary cells without drawing a glyph for spaces', () => {
    const space = recorder();
    drawSurfaceCell(space.ctx, { char: ' ', fgRGB: [9, 9, 9], modifiers: ['underline'] }, 2, 1);
    assert.equal(space.calls.filter((c) => c[0] === 'text').length, 0);
    assert.deepEqual(space.calls.filter((c) => c[0] === 'rect'), [
      ['rect', 2 * CELL_W, 1 * CELL_H + CELL_H - 2, CELL_W, 1],
    ]);
    const letter = recorder();
    drawSurfaceCell(letter.ctx, { char: 'x', modifiers: ['underline'] }, 0, 0);
    assert.equal(letter.calls.filter((c) => c[0] === 'text').length, 1);
    assert.equal(letter.calls.filter((c) => c[0] === 'rect').length, 1);
    const plain = recorder();
    drawSurfaceCell(plain.ctx, { char: ' ' }, 0, 0);
    assert.equal(plain.calls.length, 0);
  });
});

function installFakeDom() {
  const ctxCalls = { fills: 0 };
  const listeners = new Map();
  const canvas = {
    style: {},
    width: 0,
    height: 0,
    addEventListener: (t, f) => listeners.set(t, f),
    removeEventListener: (t) => listeners.delete(t),
    getContext: () => ({
      setTransform() {},
      fillRect: () => {
        ctxCalls.fills += 1;
      },
      fillText() {},
    }),
  };
  const observers = [];
  globalThis.window = {
    devicePixelRatio: 1,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout,
  };
  globalThis.document = { createElement: () => canvas };
  globalThis.ResizeObserver = class {
    constructor(cb) {
      this.cb = cb;
      this.observing = [];
      observers.push(this);
    }
    observe(el) {
      this.observing.push(el);
    }
    disconnect() {
      this.observing = [];
    }
  };
  const container = {
    clientWidth: 840,
    clientHeight: 340,
    // A transformed container reports a different rectangle than its layout box.
    getBoundingClientRect: () => ({ width: 100, height: 100 }),
    replaceChildren() {},
  };
  return { ctxCalls, observers, container, listeners };
}

describe('browser mount layout and painting', () => {
  it('sizes from layout dimensions, follows resizes, and stop releases observation', async () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      files: { '/workspace/a.txt': { content: 'hi' } },
      initialFile: '/workspace/a.txt',
    });
    await new Promise((r) => setTimeout(r, 20));
    const [observer] = dom.observers;
    assert.deepEqual(observer.observing, [dom.container]);
    const before = dom.ctxCalls.fills;
    dom.container.clientWidth = 1680;
    dom.container.clientHeight = 680;
    observer.cb();
    assert.ok(dom.ctxCalls.fills > before, 'a changed layout repaints');
    const afterResize = dom.ctxCalls.fills;
    observer.cb();
    assert.equal(dom.ctxCalls.fills, afterResize, 'an unchanged grid is left alone');
    handle.stop();
    assert.deepEqual(observer.observing, []);
    dom.container.clientWidth = 400;
    observer.cb();
    assert.equal(dom.ctxCalls.fills, afterResize, 'no updates after stop');
  });

  it('leaves the canvas alone when an update does not change the model', async () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      files: { '/workspace/a.txt': { content: 'hi' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    const keydown = dom.listeners.get('keydown');
    const press = (key) =>
      keydown({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, preventDefault() {} });
    const before = dom.ctxCalls.fills;
    press('F13');
    assert.equal(dom.ctxCalls.fills, before, 'an ignored key repaints nothing');
    dom.container.clientWidth = 1260;
    dom.observers[0].cb();
    assert.ok(dom.ctxCalls.fills > before, 'a changed model still draws');
    handle.stop();
  });

  it('explicit paint always draws', async () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      files: { '/workspace/a.txt': { content: 'hi' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    const before = dom.ctxCalls.fills;
    handle.paint();
    assert.ok(dom.ctxCalls.fills > before);
    handle.stop();
  });
});
