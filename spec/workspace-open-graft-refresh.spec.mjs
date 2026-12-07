import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';
import { mockI18n, mockJeditTheme } from './workspace-helpers.mjs';

async function setup(graftDrawerOpen) {
  await ensureDistBuilt();
  const dist = (p) => import(pathToFileURL(path.join(REPO_ROOT, 'dist', p)).href);
  const [init, session] = await Promise.all([dist('app/workspace/init.js'), dist('app/workspace/editor-session.js')]);
  const base = init.createInitialModel(REPO_ROOT, 100, 30, {
    entries: [], jeditTheme: mockJeditTheme(), i18n: mockI18n(), nowMs: 0,
  });
  const model = {
    ...base,
    graftDrawerOpen,
    editor: {
      path: '/repo/new.txt', lines: ['hello'], cursorRow: 0, cursorCol: 0, scrollRow: 0, scrollCol: 0,
      dirty: false, readOnly: false, mode: 'normal',
    },
  };
  const requests = [];
  const ports = {
    editorFile: {},
    graftSession: { inspectFile: async (r) => { requests.push(r); return {}; } },
    sourceHighlighter: { highlight: async () => ({}) },
  };
  return { session, model, ports, requests };
}

test('opening a file with the Graft drawer closed schedules no Graft request but still highlights', async () => {
  const { session, model, ports } = await setup(false);
  const [next, cmds] = session.beginEditorProjectionRefresh(model, { refreshGraft: false }, ports);
  assert.equal(next.graftRequestId, model.graftRequestId);
  assert.equal(next.graftLoading, false);
  assert.equal(cmds.length, 1);
  assert.equal(next.sourceHighlightRequestId, model.sourceHighlightRequestId + 1);
});

test('opening a file with the Graft drawer open refreshes Graft for the new file', async () => {
  const { session, model, ports } = await setup(true);
  const [next, cmds] = session.beginEditorProjectionRefresh(model, { refreshGraft: true }, ports);
  assert.equal(next.graftRequestId, model.graftRequestId + 1);
  assert.equal(cmds.length, 2);
});
