import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceEchoAppHarness } from './workspace-echo-app-harness.mjs';

// Moved from workspace-text-boundaries.spec.mjs and extended: an edit made while
// the open-time highlight is still in flight is deferred (#539) and the
// follow-up request carries the reading material.
test('an edit during an in-flight highlight is deferred, then highlighted from reading material', async () => {
  const highlightInputs = [];
  const harness = await createWorkspaceEchoAppHarness({
    readings: ['before edit', 'highlight from reading'],
    sourceHighlighter: {
      highlight: async (input) => {
        highlightInputs.push(input);
        return { path: input.path, partial: false, spans: [] };
      },
    },
  });
  const open = await harness.runFirst(await harness.key('enter'));
  harness.setModel({ ...harness.model, focusPane: 'editor', fileDrawerOpen: false });

  await harness.key('i');
  const edit = await harness.runFirst(await harness.key('X', { shift: true }));
  await Promise.all(edit.commands.map((command) => command()));
  assert.equal(highlightInputs.length, 0, 'no second request while the open-time one is in flight');
  assert.equal(harness.model.sourceHighlightRefreshPending, true);

  await harness.runAll(open.commands);
  assert.equal(highlightInputs.at(-1).text, 'highlight from reading');
  assert.equal(harness.model.sourceHighlightRefreshPending, false);
  assert.equal(harness.model.sourceHighlightLoading, false);
});
