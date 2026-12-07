import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, key, paintedRows, tick } from './web-mount-harness.mjs';

const { mountJimBrowser } = await import('../dist/web/mount-jim-browser.js');

async function mountWithOpenFile(options = {}) {
  const container = installFakeDom();
  const saves = [];
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } };
  const handle = mountJimBrowser(container, {
    files: { '/workspace/a.txt': { content: 'hello\nworld' } },
    workingDirectory: '/workspace',
    storage,
    onSave: (path, content) => saves.push([path, content]),
    ...options,
  });
  const canvas = container.children[0];
  const input = container.children[1] ?? canvas;
  const press = async (init, target = input) => {
    const event = target.fire('keydown', key(init));
    await tick(25);
    return event;
  };
  const screen = async () => {
    await tick(40);
    canvas.painted = [];
    handle.paint();
    return paintedRows(canvas).join('\n');
  };
  await press({ key: 'b', ctrlKey: true });
  await tick(400);
  await press({ key: 'ArrowDown' });
  await press({ key: 'Enter' });
  await tick(250);
  return { handle, container, canvas, input, saves, store, press, screen };
}

describe('browser mount', () => {
  it('saves an edit through the save command and clears the unsaved state (#518)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    await m.press({ key: 'X' });
    await m.press({ key: 'Escape' });
    assert.match(await m.screen(), /modified/);
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, [['/workspace/a.txt', 'Xhello\nworld']]);
    assert.equal(m.store.get('jim.web./workspace/a.txt'), 'Xhello\nworld');
    assert.doesNotMatch(await m.screen(), /\bmodified\b.*a\.txt/);
    m.handle.stop();
  });

  it('refuses to save over a file that changed underneath and stays unsaved (#518)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    await m.press({ key: 'X' });
    await m.press({ key: 'Escape' });
    m.handle.setFile('/workspace/a.txt', 'changed elsewhere');
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, []);
    assert.equal(m.store.has('jim.web./workspace/a.txt'), false);
    assert.match(await m.screen(), /modified/);
    m.handle.stop();
  });

  it('maps shifted letters to the lowercase key with shift, like the native binding (#521)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'G', shiftKey: true });
    assert.match(await m.screen(), /2:1/);
    await m.press({ key: 'A', shiftKey: true });
    await m.press({ key: 'Z', shiftKey: true });
    await m.press({ key: 'q' });
    await m.press({ key: 'Escape' });
    assert.equal(m.handle.paint !== undefined, true);
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, [['/workspace/a.txt', 'hello\nworldZq']]);
    m.handle.stop();
  });

  it('does not run a command for composition confirmation and inserts committed text once (#526)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    const confirm = await m.press({ key: 'Enter', isComposing: true, keyCode: 229 });
    assert.equal(confirm.defaultPrevented, undefined);
    m.input.fire('compositionstart', {});
    m.input.fire('compositionend', { data: 'é日' });
    await tick(60);
    await m.press({ key: 'Escape' });
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, [['/workspace/a.txt', 'é日hello\nworld']]);
    m.handle.stop();
  });

  it('keeps ordinary Enter splitting a line in insert mode (#526)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    await m.press({ key: 'Enter' });
    await m.press({ key: 'Escape' });
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, [['/workspace/a.txt', '\nhello\nworld']]);
    m.handle.stop();
  });
});
