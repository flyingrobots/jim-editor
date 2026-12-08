import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { boundedReadCases, buildReceipt, checkBijouVersions } from '../scripts/ci/constellation/constellation.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha = (c) => c.repeat(40);

function fixture(t, { bijou, installed }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'jim-constellation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, version] of Object.entries(bijou)) {
    const pkg = path.join(dir, 'bijou', 'packages', name.replace('@x/', ''));
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name, version }));
  }
  const packages = Object.fromEntries(Object.entries(installed).map(([n, v]) => [`node_modules/${n}`, { version: v }]));
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ packages }));
  return { bijouRepo: path.join(dir, 'bijou'), lockfile: path.join(dir, 'package-lock.json') };
}

test('installed Bijou packages equal the selected commit and are counted', (t) => {
  const args = fixture(t, { bijou: { '@x/a': '1.0.0', '@x/b': '2.0.0' }, installed: { '@x/a': '1.0.0', other: '9.9.9' } });
  assert.equal(checkBijouVersions(args).matched, 1);
});

test('a version mismatch is refused and names the package', (t) => {
  const args = fixture(t, { bijou: { '@x/a': '1.0.1' }, installed: { '@x/a': '1.0.0' } });
  assert.throws(() => checkBijouVersions(args), /@x\/a 1\.0\.0.*1\.0\.1/);
});

test('installing no package from the selected commit is refused', (t) => {
  const args = fixture(t, { bijou: { '@x/a': '1.0.0' }, installed: { other: '1.0.0' } });
  assert.throws(() => checkBijouVersions(args), /no package/);
});

const log = [
  'noise',
  'JEDIT_BOUNDED_READ_HOST_OK exact-read posture=Admitted digest=sha256:aa charge=41',
  'JEDIT_BOUNDED_READ_HOST_OK low-u posture=Refused digest=sha256:bb charge=57',
].join('\n');

test('every bounded-read case line is kept verbatim, in order', () => {
  assert.deepEqual(boundedReadCases(log).map((l) => l.split(' ')[1]), ['exact-read', 'low-u']);
});

test('a log with no bounded-read case yields no receipt', () => {
  assert.throws(() => buildReceipt({ log: 'nothing', commits: { jimEditor: sha('a'), echo: sha('b'), edict: sha('c'), bijou: sha('d') } }), /no bounded-read case/);
});

test('the receipt names all four commits and each case with its digest and charge', () => {
  const commits = { jimEditor: sha('a'), echo: sha('b'), edict: sha('c'), bijou: sha('d') };
  const receipt = buildReceipt({ log, commits, run: 'https://example.test/run/1' });
  assert.equal(receipt.schema, 'jim.constellation-proof/v1');
  assert.deepEqual(receipt.coordinates, commits);
  assert.equal(receipt.boundedRead.length, 2);
  assert.match(receipt.boundedRead[0], /digest=sha256:aa charge=41/);
});

test('a malformed commit is refused', () => {
  assert.throws(() => buildReceipt({ log, commits: { jimEditor: 'abc', echo: sha('b'), edict: sha('c'), bijou: sha('d') } }), /40-hex/);
});

test('the selection file pins a full Bijou commit', () => {
  const selection = JSON.parse(readFileSync(path.join(root, 'scripts/ci/constellation/selection.json'), 'utf8'));
  assert.match(selection.bijou.commit, /^[0-9a-f]{40}$/);
});
