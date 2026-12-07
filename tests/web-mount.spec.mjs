import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, key, paintedRows, tick } from './web-mount-harness.mjs';

const { mountJimBrowser, mapDomKey } = await import('../dist/web/mount-jim-browser.js');
const { createWebProductionTextSession } = await import('../dist/web/web-workspace-deps.js');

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

const status = (screen) => screen.split('\n').find((row) => /^(NORMAL|INSERT)/.test(row));
const editInsert = async (m, text) => {
  await m.press({ key: 'i' });
  for (const ch of text) await m.press({ key: ch });
  await m.press({ key: 'Escape' });
};

describe('browser save', () => {
  it('saves an edit through the save command and clears the unsaved state (#518)', async () => {
    const m = await mountWithOpenFile();
    await editInsert(m, 'X');
    assert.match(status(await m.screen()), /^NORMALmodifieda\.txt/);
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, [['/workspace/a.txt', 'Xhello\nworld']]);
    assert.equal(m.store.get('jim.web./workspace/a.txt'), 'Xhello\nworld');
    assert.match(status(await m.screen()), /^NORMALa\.txt\d+:\d+$/);
    m.handle.stop();
  });

  it('refuses to save over a file that changed underneath and stays unsaved (#518)', async () => {
    const m = await mountWithOpenFile();
    await editInsert(m, 'X');
    m.handle.setFile('/workspace/a.txt', 'changed elsewhere');
    await m.press({ key: 's', ctrlKey: true });
    await tick(200);
    assert.deepEqual(m.saves, []);
    assert.equal(m.store.has('jim.web./workspace/a.txt'), false);
    assert.match(status(await m.screen()), /^NORMALmodifieda\.txt/);
    m.handle.stop();
  });
});

describe('browser export session', () => {
  const range = (start, end) => ({ startByte: { value: start }, endByte: { value: end } });
  const request = { bufferId: 'b', basisHeadId: 'h', byteRange: range(0, 10), atMs: 7 };
  const observed = (over) => ({
    kind: 'observed', startByte: 0, endByte: 10, text: '0123456789', readingId: 'r', basisHeadId: 'h', ...over,
  });
  const sessionOver = (outcome) => createWebProductionTextSession({ observeWindow: async () => outcome });

  it('exports the whole requested range (#518)', async () => {
    const exported = await sessionOver(observed({})).exportSnapshot(request);
    assert.equal(exported.kind, 'exported');
    assert.deepEqual([exported.text, exported.readingId, exported.basisHeadId], ['0123456789', 'r', 'h']);
  });

  it('refuses a partially observed range and names both ranges (#518)', async () => {
    const refused = await sessionOver(observed({ endByte: 6, text: '012345' })).exportSnapshot(request);
    assert.equal(refused.kind, 'obstructed');
    assert.match(refused.obstruction.issue.message, /0\.\.10 was not observed whole \(0\.\.6\)/);
    const shifted = await sessionOver(observed({ startByte: 2 })).exportSnapshot(request);
    assert.equal(shifted.kind, 'obstructed');
  });

  it('refuses when the host obstructs the read and carries its message (#518)', async () => {
    const refused = await sessionOver({ kind: 'obstructed', code: 'stale-basis', message: 'not the current head' }).exportSnapshot(request);
    assert.equal(refused.kind, 'obstructed');
    assert.match(refused.obstruction.issue.message, /not the current head/);
  });
});

describe('browser keys', () => {
  const dom = (init) => ({ key: '', ctrlKey: false, altKey: false, shiftKey: false, ...init });

  it('maps letters to the lowercase key plus shift and Space to space (#521)', () => {
    assert.deepEqual(mapDomKey(dom({ key: 'G', shiftKey: true })), { type: 'key', key: 'g', ctrl: false, alt: false, shift: true });
    assert.deepEqual(mapDomKey(dom({ key: 'G' })), { type: 'key', key: 'g', ctrl: false, alt: false, shift: true });
    assert.deepEqual(mapDomKey(dom({ key: 'g' })), { type: 'key', key: 'g', ctrl: false, alt: false, shift: false });
    assert.equal(mapDomKey(dom({ key: ' ' })).key, 'space');
    assert.equal(mapDomKey(dom({ key: '1' })).key, '1');
    assert.equal(mapDomKey(dom({ key: 'ArrowUp' })).key, 'up');
  });

  it('runs shifted-letter commands without saving (#521)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'G', shiftKey: true });
    assert.match(status(await m.screen()), /^NORMALa\.txt2:1$/);
    await m.press({ key: 'A', shiftKey: true });
    assert.match(status(await m.screen()), /^INSERTa\.txt2:6$/);
    await m.press({ key: 'Z', shiftKey: true });
    assert.match(await m.screen(), /2\u2502worldZ/);
    m.handle.stop();
  });

  it('runs an uppercase letter reported without shift (Caps Lock) as its shifted command (#521)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'G', shiftKey: false });
    assert.match(status(await m.screen()), /^NORMALa\.txt2:1$/);
    m.handle.stop();
  });

  it('inserts a typed space in insert mode as one column (#521)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    await m.press({ key: ' ' });
    assert.match(status(await m.screen()), /^INSERTmodifieda\.txt1:2$/);
    m.handle.stop();
  });
});

describe('browser IME', () => {
  const compose = async (m, data) => {
    m.input.fire('compositionstart', {});
    m.input.fire('compositionend', { data });
    await tick(80);
  };

  it('does not run a command for composition confirmation and inserts committed text once (#526)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    const confirm = await m.press({ key: 'Enter', isComposing: true, keyCode: 229 });
    assert.equal(confirm.defaultPrevented, undefined);
    await compose(m, '\u00e9\u65e5');
    const screen = await m.screen();
    assert.match(screen, /1\u2502\u00e9\u65e5hello/);
    assert.match(screen, /2\u2502world/);
    m.handle.stop();
  });

  it('ignores keys while the composing flag is set even without isComposing (#526)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    m.input.fire('compositionstart', {});
    const during = await m.press({ key: 'Enter' });
    assert.equal(during.defaultPrevented, undefined);
    m.input.fire('compositionend', { data: '' });
    await tick(60);
    const screen = await m.screen();
    assert.match(screen, /1\u2502hello/);
    assert.match(screen, /2\u2502world/);
    m.handle.stop();
  });

  it('never replays committed text as normal-mode commands (#526)', async () => {
    const m = await mountWithOpenFile();
    await compose(m, 'dd');
    const screen = await m.screen();
    assert.match(screen, /1\u2502hello/);
    assert.match(screen, /2\u2502world/);
    assert.doesNotMatch(status(screen), /modified/);
    m.handle.stop();
  });

  it('inserts a committed space as a space and an empty commit as nothing (#526)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    await compose(m, ' ');
    assert.match(status(await m.screen()), /^INSERTmodifieda\.txt1:2$/);
    await compose(m, '');
    assert.match(status(await m.screen()), /^INSERTmodifieda\.txt1:2$/);
    m.handle.stop();
  });

  it('clears stray input text when idle but keeps it while composing (#526)', async () => {
    const m = await mountWithOpenFile();
    m.input.value = 'x';
    m.input.fire('input', {});
    assert.equal(m.input.value, '');
    m.input.fire('compositionstart', {});
    m.input.value = 'ni';
    m.input.fire('input', {});
    assert.equal(m.input.value, 'ni');
    m.input.fire('compositionend', { data: undefined });
    assert.equal(m.input.value, '');
    m.handle.stop();
  });

  it('keeps ordinary Enter splitting a line in insert mode (#526)', async () => {
    const m = await mountWithOpenFile();
    await m.press({ key: 'i' });
    await m.press({ key: 'Enter' });
    const screen = await m.screen();
    assert.match(screen, /2\u2502hello/);
    assert.match(screen, /3\u2502world/);
    m.handle.stop();
  });
});
