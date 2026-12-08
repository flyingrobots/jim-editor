import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { createEchoWasmHost } = await import('../dist/adapters/web/echo-wasm-host.js');

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A stand-in with Echo's contract: object bases, stale and unknown refusals, every call recorded. */
function fakeEcho(initial = 'hello\nworld') {
  let text = initial;
  let tick = 0;
  const calls = [];
  const history = [];
  const held = new Map();
  const digestOf = (t) => `d:${t}`;
  const basis = () => ({ digest: digestOf(text), worldlineTick: tick });
  held.set(`${digestOf(text)}@0`, true);
  const api = {
    edit_open: () => 1,
    edit_close: () => {},
    edit_read: (h, offset, limit) => {
      calls.push(['read', offset, limit]);
      const bytes = enc.encode(text);
      const end = Math.min(bytes.length, offset + limit);
      return { ok: true, view: { basis: basis(), text: dec.decode(bytes.subarray(offset, end)), offset, truncated: end < bytes.length, totalLen: bytes.length } };
    },
    edit_propose: (h, b, start, end, replacement) => {
      calls.push(['propose', b, start, end, replacement]);
      if (typeof b !== 'object' || typeof b.worldlineTick !== 'number') {
        return { ok: false, refusal: { kind: 'unknown_basis', message: 'string basis' } };
      }
      if (!held.has(`${b.digest}@${b.worldlineTick}`)) return { ok: false, refusal: { kind: 'unknown_basis', message: 'never held' } };
      if (b.digest !== digestOf(text) || b.worldlineTick !== tick) return { ok: false, refusal: { kind: 'stale_basis', message: 'moved' } };
      const bytes = enc.encode(text);
      if (end > bytes.length || start > end) return { ok: false, refusal: { kind: 'bad_range', message: 'range' } };
      const before = basis();
      text = dec.decode(bytes.subarray(0, start)) + replacement + dec.decode(bytes.subarray(end));
      tick += 1;
      held.set(`${digestOf(text)}@${tick}`, true);
      const committed = {
        receipt: { posture: 'committed', commitId: `c${tick}`, stateRootBefore: `r${tick - 1}`, stateRootAfter: `r${tick}`, worldlineTickAfter: tick },
        basisBefore: before, basisAfter: basis(), start, end, inserted: enc.encode(replacement).length,
      };
      history.push(committed);
      return { ok: true, committed };
    },
    edit_history: () => history.slice(),
  };
  return { api, calls, setText: (t) => { text = t; } };
}

async function open(echo, changes = []) {
  const { port, inspector } = createEchoWasmHost(echo.api, (path, text) => changes.push([path, text]));
  const opened = await port.openBuffer({ bufferKey: 'k', initialText: 'hello\nworld', projectionPath: '/w/a.rs', hostBasis: { kind: 'file', sha256: 'x', byteLength: 11 } });
  return { port, inspector, opened };
}

describe('Echo wasm host', () => {
  it('opens a buffer and observes text read back from Echo, not from a page copy', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    assert.equal(opened.kind, 'opened');
    echo.setText('changed behind the page');
    const stale = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 23, maxBytes: 100 });
    assert.equal(stale.kind, 'obstructed');
    const seen = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: 'd:changed behind the page@0', startByte: 0, endByte: 23, maxBytes: 100 });
    assert.equal(seen.text, 'changed behind the page');
  });

  it('proposes with the basis object and returns the Echo receipt', async () => {
    const echo = fakeEcho();
    const changes = [];
    const { port, opened } = await open(echo, changes);
    const out = await port.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(out.kind, 'applied');
    assert.equal(out.receiptId, 'c1');
    const proposal = echo.calls.find((c) => c[0] === 'propose');
    assert.equal(typeof proposal[1], 'object');
    assert.equal(proposal[1].worldlineTick, 0);
    assert.deepEqual(changes.at(-1), ['/w/a.rs', 'Jello\nworld']);
  });

  it('takes the latest basis from each result, so consecutive edits succeed', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    await port.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 1, insertText: 'J' });
    const second = await port.replaceRange({ bufferId: opened.bufferId, startByte: 1, endByte: 2, insertText: 'E' });
    assert.equal(second.kind, 'applied');
    assert.equal(echo.calls.filter((c) => c[0] === 'propose')[1][1].worldlineTick, 1);
  });

  it('maps Echo refusals to obstructions and leaves the text alone', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const bad = await port.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 999, insertText: 'x' });
    assert.equal(bad.kind, 'obstructed');
    assert.equal(bad.code, 'invalid-request');
    const view = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(view.text, 'hello\nworld');
  });

  it('shows both refusals from Echo through the inspector probes', async () => {
    const echo = fakeEcho();
    const { port, inspector, opened } = await open(echo);
    await port.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 1, insertText: 'J' });
    const stale = await inspector.probeStaleBasis();
    const unknown = await inspector.probeUnknownBasis();
    assert.equal(stale.kind, 'stale_basis');
    assert.equal(unknown.kind, 'unknown_basis');
    const snap = await inspector.snapshot();
    assert.deepEqual(snap.refusals.map((r) => r.kind), ['stale_basis', 'unknown_basis']);
    assert.equal(snap.history.length, 1);
    assert.equal(snap.history[0].receipt.commitId, 'c1');
    assert.equal(snap.basis.worldlineTick, 1);
  });

  it('leaves the text unchanged after a stale refusal and still accepts the next edit', async () => {
    const echo = fakeEcho();
    const { port, inspector, opened } = await open(echo);
    await port.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 1, insertText: 'J' });
    await inspector.probeStaleBasis();
    const head = (await inspector.snapshot()).basis;
    const view = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: `${head.digest}@${head.worldlineTick}`, startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(view.text, 'Jello\nworld');
    const next = await port.replaceRange({ bufferId: opened.bufferId, startByte: 1, endByte: 2, insertText: 'E' });
    assert.equal(next.kind, 'applied');
  });

  it('maps too_large and echo refusals to obstructions', async () => {
    for (const [kind, code] of [['too_large', 'too-large'], ['echo', 'echo-refused']]) {
      const echo = fakeEcho();
      echo.api.edit_propose = () => ({ ok: false, refusal: { kind, message: kind } });
      const { port, opened } = await open(echo);
      const out = await port.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 1, insertText: 'x' });
      assert.equal(out.kind, 'obstructed');
      assert.equal(out.code, code);
    }
  });

  it('turns a throw from Echo into an obstruction, not an exception', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    echo.api.edit_read = () => { throw new Error('closed handle'); };
    const out = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, maxBytes: 1 });
    assert.equal(out.kind, 'obstructed');
    assert.equal(out.code, 'echo-refused');
  });
});
