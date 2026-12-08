import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderFooterLayout, workspaceFooterPresentation } from '../dist/ui/workspace-footer-presentation.js';
import { jimRuntime, pressAll, screenText, startedModel } from './support/jim-runtime-driver.mjs';

const footerRows = (runtime, model) => screenText(runtime.view(model)).slice(-2);

describe('status-line segments in Jim\'s footer (#637)', () => {
  it('shows the wordmark, badge, position, encoding, language and local state without a host', async () => {
    const { runtime } = jimRuntime();
    const model = await startedModel(runtime);
    const [, global] = footerRows(runtime, model);
    for (const part of ['jim.', 'Preview', 'Ln 1, Col 1', 'UTF-8', 'Rust', 'local']) {
      assert.ok(global.includes(part), `${part} in ${JSON.stringify(global)}`);
    }
    assert.equal(global.includes('echo'), false);
  });

  it('follows the cursor', async () => {
    const { runtime } = jimRuntime();
    const model = await pressAll(runtime, await startedModel(runtime), ['l', 'l', 'l']);
    assert.ok(footerRows(runtime, model)[1].includes('Ln 1, Col 4'));
  });

  it('shows the Echo badge and the tick the host reports once Echo is behind it', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    model = await pressAll(runtime, model, ['i', 'x', 'escape']);
    const bufferId = model.textAuthority.bufferId;
    const observed = await logged.host.observeWindow({
      bufferId,
      basisHeadId: model.textAuthority.durability.causal.headId,
      startByte: 0,
      endByte: 1,
      maxBytes: 8,
    });
    assert.equal(observed.kind, 'observed');
    const [, global] = footerRows(runtime, model);
    assert.ok(global.includes('Echo'), global);
    assert.ok(global.includes(`echo · tick ${observed.resolvedWorldlineTick}`), global);
    assert.equal(global.includes('local'), false);
  });

  it('leaves the rest of the footer as it was: only the new segments are added', async () => {
    const { runtime } = jimRuntime();
    const model = await startedModel(runtime);
    const presentation = workspaceFooterPresentation(model);
    assert.ok(presentation.statusLine.length > 0);
    const render = (statusLine) => screenText(renderFooterLayout({
      presentation: { ...presentation, statusLine },
      width: model.columns,
      background: presentation.mutedToken,
    }));
    const [bareLocal, bareGlobal] = render('');
    const [withLocal, withGlobal] = render(presentation.statusLine);
    assert.equal(withLocal, bareLocal, 'the focused row is untouched');
    assert.ok(withGlobal.trimEnd().endsWith(presentation.globalSummary), 'the summary stays on the right');
    assert.ok(bareGlobal.trimEnd().endsWith(presentation.globalSummary));
    assert.ok(withGlobal.includes(presentation.statusLine));
  });

  it('keeps the wordmark, badge and authority state before a file is open', async () => {
    const { runtime } = jimRuntime();
    const [model] = runtime.init();
    const presentation = workspaceFooterPresentation({ ...model, editor: undefined });
    assert.match(presentation.statusLine, /jim\./);
    assert.match(presentation.statusLine, /local/);
    assert.equal(presentation.statusLine.includes('UTF-8'), false);
    assert.equal(/Ln \d/.test(presentation.statusLine), false);
  });
});
