import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const { createTutorial, TUTORIAL_STEPS } = await import('../dist/web/tutorial.js');

const SOURCE = 'a\nb\nc\nd';

function press(tutorial, ...keys) {
  for (const k of keys) tutorial.observeKey(k);
}

describe('demo tutorial', () => {
  it('starts on the first step and does not complete on unrelated keys', () => {
    const t = createTutorial(TUTORIAL_STEPS, SOURCE);
    assert.equal(t.state().index, 0);
    press(t, 'x', 'q');
    assert.equal(t.state().index, 0);
  });

  it('never teaches undo or redo', () => {
    const text = JSON.stringify(TUTORIAL_STEPS.map((s) => [s.title, s.instruction]));
    assert.ok(!/undo|redo|ctrl\+r/i.test(text));
  });

  it('advances through every step only on the real keystrokes and edits', () => {
    const t = createTutorial(TUTORIAL_STEPS, SOURCE);
    const ids = [];
    t.onAdvance((s) => ids.push(s.id));
    press(t, 'j', 'j', 'j');
    press(t, 'w', 'w');
    press(t, '}');
    press(t, 'g', 'g');
    press(t, 'd', 'w');
    t.observeText('a\nb\n');
    press(t, 'i', 'h', 'i');
    t.observeText('hia\nb\n');
    press(t, 'Escape');
    assert.equal(t.state().done, true);
    assert.equal(ids.length, TUTORIAL_STEPS.length);
  });

  it('dw needs a real deletion, not just the keys', () => {
    const t = createTutorial(TUTORIAL_STEPS, SOURCE);
    press(t, 'j', 'j', 'j', 'w', 'w', '}', 'g', 'g');
    const before = t.state().index;
    press(t, 'd', 'w');
    assert.equal(t.state().index, before);
    t.observeText('a\nb\nc');
    assert.equal(t.state().index, before + 1);
  });

  it('skip moves to the next step and reset returns to the first', () => {
    const t = createTutorial(TUTORIAL_STEPS, SOURCE);
    t.skip();
    assert.equal(t.state().index, 1);
    t.reset();
    assert.equal(t.state().index, 0);
  });
});

describe('demo page', () => {
  const html = readFileSync(new URL('../web-demo/index.html', import.meta.url), 'utf8');
  it('states the preview label verbatim near the editor and makes no Echo claims', () => {
    assert.ok(html.includes('Preview: edits apply to a local preview buffer; Echo admission in the browser is in progress.'));
    assert.ok(!/receipt|causal history|admitted and committed/i.test(html.replace(/Echo admission in the browser is in progress/, '')));
  });
  it('links the source repositories and architecture docs', () => {
    for (const href of [
      'https://github.com/flyingrobots/jim-editor',
      'https://github.com/flyingrobots/echo',
      'ARCHITECTURE.md',
      'docs/jim-component-ownership.md',
    ]) assert.ok(html.includes(href), href);
  });
  it('ships a preloaded Rust asset from Echo', () => {
    assert.ok(existsSync(new URL('../web-demo/camera.rs', import.meta.url)));
    assert.match(readFileSync(new URL('../web-demo/camera.rs', import.meta.url), 'utf8'), /pub struct CameraState/);
  });
});

describe('help text', () => {
  it('no longer lists undo or redo', async () => {
    const help = readFileSync(new URL('../src/ui/help.ts', import.meta.url), 'utf8');
    assert.ok(!/undo, redo/.test(help));
  });
});
