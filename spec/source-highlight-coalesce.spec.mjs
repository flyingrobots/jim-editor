import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';

async function load() {
  await ensureDistBuilt();
  return import(pathToFileURL(path.join(REPO_ROOT, 'dist', 'app', 'source-highlight-session.js')).href);
}

test('a viewport burst makes one call, then one call for the newest pending viewport', async () => {
  const s = await load();
  const calls = [];
  const resolvers = [];
  const highlighter = {
    highlight: (input) => {
      calls.push(input.startLine);
      return new Promise((resolve) => resolvers.push(() => resolve({ path: input.path, partial: false, spans: [{ startLine: input.startLine }] })));
    },
  };
  const map = (msg) => msg;
  const editorAt = (scrollRow) => ({ path: 'a.txt', lines: ['x'], scrollRow });
  let model = { sourceHighlightLoading: false, sourceHighlightRequestId: 0 };
  const running = [];
  for (const row of [0, 1, 2, 3]) {
    const [next, cmds] = s.beginSourceHighlightRefresh(model, editorAt(row), { height: 5 }, highlighter, map);
    model = next;
    running.push(...cmds.map((cmd) => cmd()));
  }
  assert.deepEqual(calls, [0], 'one call during the burst');

  resolvers[0]();
  const stale = await running[0];
  let cmds;
  [model, cmds] = s.settleSourceHighlight(model, stale, { editor: editorAt(3), viewport: { height: 5 }, highlighter, mapMessage: map });
  assert.equal(model.sourceHighlight, undefined, 'stale-basis spans are not published');
  assert.equal(cmds.length, 1);
  const second = cmds[0]();
  assert.deepEqual(calls, [0, 3], 'one call for the newest pending viewport');

  resolvers[1]();
  [model, cmds] = s.settleSourceHighlight(model, await second, { editor: editorAt(3), viewport: { height: 5 }, highlighter, mapMessage: map });
  assert.equal(cmds.length, 0);
  assert.deepEqual(model.sourceHighlight.spans, [{ startLine: 3 }]);
  assert.equal(model.sourceHighlightLoading, false);
});

test('a lone request publishes its spans without a second call', async () => {
  const s = await load();
  const highlighter = { highlight: async (i) => ({ path: i.path, partial: false, spans: [] }) };
  const map = (m) => m;
  const editor = { path: 'a.txt', lines: ['x'], scrollRow: 0 };
  let model = { sourceHighlightLoading: false, sourceHighlightRequestId: 0 };
  let cmds;
  [model, cmds] = s.beginSourceHighlightRefresh(model, editor, { height: 5 }, highlighter, map);
  const msg = await cmds[0]();
  [model, cmds] = s.settleSourceHighlight(model, msg, { editor: editor, viewport: { height: 5 }, highlighter, mapMessage: map });
  assert.equal(cmds.length, 0);
  assert.notEqual(model.sourceHighlight, undefined);
});
