import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/ci/constellation/require-promoted-echo.sh', import.meta.url));

// A stand-in for Echo's status script: prints `state`, exits with `code`.
function run(t, { state, code, gh = 'printf ""' }) {
  const root = mkdtempSync(path.join(tmpdir(), 'jim-promoted-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'status.sh'), `#!/bin/sh\necho "${state}"\necho "args: $*" >&2\nexit ${code}\n`);
  writeFileSync(path.join(root, 'gh'), `#!/bin/sh\n${gh}\n`);
  for (const name of ['status.sh', 'gh']) chmodSync(path.join(root, name), 0o755);
  return spawnSync('bash', [script, root, 'abc123'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${root}${path.delimiter}${process.env.PATH}`, ECHO_STATUS_SCRIPT: path.join(root, 'status.sh') },
  });
}

test('a revision whose components are current is accepted', (t) => {
  const result = run(t, { state: 'current', code: 0 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /args: abc123/);
});

test('a pending revision is refused and names the open promotion pull request', (t) => {
  const result = run(t, { state: 'pending', code: 3, gh: 'echo "https://github.com/flyingrobots/echo/pull/1700"' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unpromoted components/);
  assert.match(result.stderr, /echo\/pull\/1700/);
});

test('the lookup asks for the promotion-queue head and the failure label, not titles', (t) => {
  const result = run(t, { state: 'pending', code: 3, gh: 'echo "$*"' });
  assert.match(result.stderr, /--head promotion-queue/);
  assert.match(result.stderr, /--label component-promotion-failure/);
});

test('a failed lookup is reported, never read as no open promotion work', (t) => {
  const result = run(t, { state: 'pending', code: 3, gh: 'exit 1' });
  assert.equal(result.status, 3);
  assert.match(result.stderr, /could not be looked up/);
  assert.doesNotMatch(result.stderr, /no open promotion pull request/);
});

test('a pending revision with no open promotion is refused and says so', (t) => {
  const result = run(t, { state: 'pending', code: 3 });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no open promotion pull request or failure issue/);
});

test('a revision whose state cannot be computed is refused, never accepted', (t) => {
  const result = run(t, { state: '', code: 1 });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not be determined/);
});

test('a missing status script is refused', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'jim-promoted-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync('bash', [script, root, 'abc123'], { encoding: 'utf8', env: { ...process.env, ECHO_STATUS_SCRIPT: path.join(root, 'none.sh') } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not be determined/);
});
