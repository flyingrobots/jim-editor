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
  const welcome = readFileSync(new URL('../web-demo/welcome.rs', import.meta.url), 'utf8');
  it('is the editor with a thin top bar and a thin status bar, and nothing else', () => {
    assert.match(html, /<a class="wordmark"[^>]*>jim<b>\.<\/b><\/a>/);
    for (const part of ['id="badge">Preview<', '>Docs<', '>GitHub<', 'id="st-mode"', 'id="st-pos"', '>UTF-8<', '>Rust<', '>Local preview<']) {
      assert.ok(html.includes(part), part);
    }
    assert.ok(!/<footer[^>]*>[\s\S]*<a /.test(html.replace(/<footer class="bar status"[\s\S]*?<\/footer>/, '')), 'no link-farm footer');
    assert.ok(!/<h1|<h2|class="hero"|class="card"/.test(html));
  });
  it('states the preview truth in the status bar and makes no Echo, receipt or history claim', () => {
    assert.ok(html.includes('Preview: edits apply to a local preview buffer; Echo admission in the browser is in progress.'));
    assert.ok(!/receipt|causal history|admitted and committed|memory/i.test(html.replace(/Echo admission in the browser is in progress/, '')));
  });
  it('keeps every text pair of the theme tokens at 4.5:1 or better in both modes', () => {
    const lum = (hex) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const dark = html.match(/:root \{([^}]*)\}/)[1];
    const light = html.match(/prefers-color-scheme: light\) \{\s*:root \{([^}]*)\}/)[1];
    for (const block of [dark, light]) {
      const token = (name) => block.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];
      for (const [fg, bg] of [['foreground', 'background'], ['muted-foreground', 'background'], ['muted-foreground', 'card'], ['accent', 'background'], ['accent', 'card']]) {
        assert.ok(ratio(token(fg), token(bg)) >= 4.5, `${fg} on ${bg}`);
      }
    }
  });
  it('puts the tour in the document as Rust comments and never teaches undo or redo', () => {
    assert.ok(welcome.startsWith("// Hey. I'm Jim.\n// Go ahead, change something."));
    for (const key of ['j ', 'w ', '} ', 'gg ', 'dw ', 'i ']) assert.ok(welcome.includes(`//   ${key}`), key);
    assert.ok(!/undo|redo/i.test(welcome));
    assert.match(welcome, /fn main\(\)/);
  });
  it('keeps the tagline and the receipts drawer out of the static page, for Echo to add', () => {
    const script = readFileSync(new URL('../src/web/demo.ts', import.meta.url), 'utf8');
    assert.ok(script.includes('An editor with a memory.'));
    assert.ok(!html.includes('Receipts'));
  });
  it('shows no tagline in stage 1', () => {
    assert.ok(!html.includes('An editor with a memory'));
    assert.match(html, /id="tagline" hidden/);
  });
});

describe('help text', () => {
  it('no longer lists undo or redo', async () => {
    const help = readFileSync(new URL('../src/ui/help.ts', import.meta.url), 'utf8');
    assert.ok(!/undo, redo/.test(help));
  });
});
