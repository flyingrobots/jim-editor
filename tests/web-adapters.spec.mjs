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
      endByte: 64,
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
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 64, maxBytes: 64,
      });
      assert.deepEqual(
        all.lines.map((l) => [l.lineNumber, l.startByte, l.endByte, l.text]),
        [[0, 0, 3, 'a\u00e9'], [1, 4, 8, '\u03b2\u03b3'], [2, 9, 13, 'last']],
      );
      const tail = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 4, endByte: 64, maxBytes: 64,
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
      assert.equal(split.code, 'non-char-boundary');
      const ok = await host.replaceRange({
        bufferId: opened.bufferId, startByte: 1, endByte: 3, insertText: '\u00e8',
      });
      assert.equal(ok.kind, 'applied');
      const seen = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: ok.headId, startByte: 0, endByte: 64, maxBytes: 64,
      });
      assert.equal(seen.text, 'a\u00e8b');
    });

    it('trims a size-limited observation to character boundaries with matching coordinates (#519)', async () => {
      const { host, opened } = await openText('a\u00e9\u00e9');
      const seen = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 64, maxBytes: 4,
      });
      assert.equal(seen.text, 'a\u00e9');
      assert.equal(seen.startByte, 0);
      assert.equal(seen.endByte, 3);
      const inner = await host.observeWindow({
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 2, endByte: 64, maxBytes: 64,
      });
      assert.equal(inner.startByte, 3);
      assert.equal(inner.text, '\u00e9');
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
        bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 8, maxBytes: 8,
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
