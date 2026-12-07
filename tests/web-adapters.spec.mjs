import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';
import { createWebEchoHost } from '../dist/adapters/web/web-echo-host.js';

describe('web adapters', () => {
  it('persists writable files to storage and protects read-only files', () => {
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
    };
    const fs = createWebFileSystem(
      {
        '/workspace/schema.graphql': { content: 'type User { id: ID! }', readOnly: false },
        '/workspace/build/wesley.ir.json': { content: '{}', readOnly: true },
      },
      { storage },
    );

    fs.editorFile.saveEditorFile('/workspace/schema.graphql', ['type Post { id: ID! }']);
    assert.equal(store.get('jim.web./workspace/schema.graphql'), 'type Post { id: ID! }');

    fs.editorFile.saveEditorFile('/workspace/build/wesley.ir.json', ['tampered']);
    assert.equal(fs.getFile('/workspace/build/wesley.ir.json')?.content, '{}');
  });

  it('applies replaceRange and observeWindow in pure-TS Echo host', async () => {
    const changes = [];
    const host = createWebEchoHost((path, text) => changes.push({ path, text }));
    const opened = await host.openBuffer({
      bufferKey: 'k1',
      initialText: 'type User {}',
      projectionPath: '/workspace/schema.graphql',
      hostBasis: { kind: 'missing' },
    });
    assert.equal(opened.kind, 'opened');
    const replaced = await host.replaceRange({
      bufferId: opened.bufferId,
      startByte: 5,
      endByte: 9,
      insertText: 'Post',
    });
    assert.equal(replaced.kind, 'applied');
    const observed = await host.observeWindow({
      bufferId: opened.bufferId,
      basisHeadId: replaced.headId,
      startByte: 0,
      endByte: 12,
      maxBytes: 64,
    });
    assert.equal(observed.kind, 'observed');
    assert.equal(observed.text, 'type Post {}');
    assert.equal(changes.length, 1);
  });

  describe('web Echo host window, boundary and basis contract', () => {
    async function openText(text) {
      const host = createWebEchoHost();
      const opened = await host.openBuffer({
        bufferKey: 'k',
        initialText: text,
        projectionPath: '/w/a.txt',
        hostBasis: { kind: 'missing' },
      });
      assert.equal(opened.kind, 'opened');
      return { host, opened };
    }

    it('reports buffer-relative zero-based lines and absolute byte offsets (#500)', async () => {
      const { host, opened } = await openText('a\u00e9\n\u03b2\u03b3\nlast');
      const all = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 13, maxBytes: 64,
      });
      assert.deepEqual(
        all.lines.map((l) => [l.lineNumber, l.startByte, l.endByte, l.text]),
        [[0, 0, 3, 'a\u00e9'], [1, 4, 8, '\u03b2\u03b3'], [2, 9, 13, 'last']],
      );
      const tail = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 4, endByte: 13, maxBytes: 64,
      });
      assert.deepEqual(
        tail.lines.map((l) => [l.lineNumber, l.startByte, l.endByte]),
        [[1, 4, 8], [2, 9, 13]],
      );
    });

    it('refuses an edit that splits a multibyte character and keeps the text (#519)', async () => {
      const { host, opened } = await openText('a\u00e9b');
      const split = await host.replaceRange({
        bufferId: opened.bufferId, startByte: 2, endByte: 3, insertText: 'X',
      });
      assert.equal(split.kind, 'obstructed');
      assert.equal(split.code, 'invalid-request');
      const ok = await host.replaceRange({
        bufferId: opened.bufferId, startByte: 1, endByte: 3, insertText: '\u00e8',
      });
      assert.equal(ok.kind, 'applied');
      const seen = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: ok.headId, startByte: 0, endByte: 4, maxBytes: 64,
      });
      assert.equal(seen.text, 'a\u00e8b');
    });

    // Vectors below are derived by hand from native rope/window.rs `read_window`
    // and `window_lines` (no native unit vectors exist to import).
    async function observe(text, startByte, endByte, maxBytes = 64) {
      const { host, opened } = await openText(text);
      return host.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte, endByte, maxBytes });
    }
    const shape = (o) => o.lines.map((l) => [l.lineNumber, l.startByte, l.endByte, l.text]);

    it('trims a size-limited observation to a character boundary with matching coordinates (#519)', async () => {
      const seen = await observe('a\u00e9\u00e9', 0, 5, 4);
      assert.equal(seen.text, 'a\u00e9');
      assert.deepEqual([seen.startByte, seen.endByte], [0, 3]);
      const tail = await observe('a\u00e9\u00e9', 0, 4, 64);
      assert.deepEqual([tail.text, tail.endByte], ['a\u00e9', 3]);
    });

    it('refuses a window that is out of range or starts inside a character, as native does (#519)', async () => {
      for (const [start, end] of [[3, 2], [0, 99], [2, 5]]) {
        const refused = await observe('a\u00e9\u00e9', start, end);
        assert.equal(refused.kind, 'obstructed', `${start}..${end}`);
        assert.equal(refused.code, 'invalid-request');
      }
    });

    it('accepts an empty window inside a character and refuses a nonempty one, as native does (#602)', async () => {
      for (const [end, max] of [[2, 64], [5, 0]]) {
        const empty = await observe('a\u00e9\u00e9', 2, end, max);
        assert.equal(empty.kind, 'observed', `2..${end} max ${max}`);
        assert.deepEqual([empty.startByte, empty.endByte, empty.text], [2, 2, '']);
      }
      const refused = await observe('a\u00e9\u00e9', 2, 5, 1);
      assert.equal(refused.kind, 'obstructed');
      assert.equal(refused.code, 'invalid-request');
    });

    it('keeps a U+FEFF in window, line and edited text so text matches its bytes, as native does (#602)', async () => {
      const seen = await observe('a\n\ufeffb', 0, 6);
      assert.equal(seen.text, 'a\n\ufeffb');
      assert.deepEqual(shape(seen), [[0, 0, 1, 'a'], [1, 2, 6, '\ufeffb']]);
      const { host, opened } = await openText('\ufeffab');
      const applied = await host.replaceRange({ bufferId: opened.bufferId, startByte: 4, endByte: 5, insertText: 'X' });
      assert.equal(applied.byteLength, 5);
      const after = await host.observeWindow({ bufferId: opened.bufferId, basisHeadId: applied.headId, startByte: 0, endByte: 5, maxBytes: 64 });
      assert.equal(after.text, '\ufeffaX');
    });

    it('ends a window with the empty line native reports after a trailing newline or for empty text (#500)', async () => {
      assert.deepEqual(shape(await observe('a\n', 0, 2)), [[0, 0, 1, 'a'], [1, 2, 2, '']]);
      assert.deepEqual(shape(await observe('', 0, 0)), [[0, 0, 0, '']]);
      assert.deepEqual(shape(await observe('a\nb', 0, 2)), [[0, 0, 1, 'a'], [1, 2, 2, '']]);
      assert.deepEqual(shape(await observe('a\nb', 2, 3)), [[1, 2, 3, 'b']]);
    });

    it('strips a trailing carriage return from line text and end byte, as native does (#500)', async () => {
      const seen = await observe('a\r\nb\r\n', 0, 6);
      assert.deepEqual(shape(seen), [[0, 0, 1, 'a'], [1, 3, 4, 'b'], [2, 6, 6, '']]);
      assert.equal(seen.text, 'a\r\nb\r\n');
    });

    it('does not consume a sequence number when it refuses an edit (#519)', async () => {
      const { host, opened } = await openText('a\u00e9b');
      const refused = await host.replaceRange({ bufferId: opened.bufferId, startByte: 2, endByte: 3, insertText: 'X' });
      assert.equal(refused.kind, 'obstructed');
      assert.equal(refused.code, 'invalid-request');
      const ok = await host.replaceRange({ bufferId: opened.bufferId, startByte: 0, endByte: 0, insertText: 'x' });
      assert.equal(ok.headId, 'head-2');
    });

    it('refuses a checkpoint or observation against a head that is not current (#520)', async () => {
      const { host, opened } = await openText('abc');
      const applied = await host.replaceRange({
        bufferId: opened.bufferId, startByte: 0, endByte: 0, insertText: 'x',
      });
      const stale = await host.declareCheckpoint({
        bufferId: opened.bufferId, basisHeadId: opened.headId, reason: 'manual-save',
      });
      assert.equal(stale.kind, 'obstructed');
      assert.equal(stale.code, 'stale-basis');
      const staleRead = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 4, maxBytes: 8,
      });
      assert.equal(staleRead.kind, 'obstructed');
      assert.equal(staleRead.code, 'stale-basis');
      const current = await host.declareCheckpoint({
        bufferId: opened.bufferId, basisHeadId: applied.headId, reason: 'manual-save',
      });
      assert.equal(current.kind, 'checkpoint-declared');
      assert.equal(current.basisHeadId, applied.headId);
      assert.equal(current.basisByteLength, 4);
    });
  });
});
