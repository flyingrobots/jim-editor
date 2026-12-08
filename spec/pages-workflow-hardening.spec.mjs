import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// Owner decision, 2026-12-07 (#617): only the Pages deploy job may hold
// `pages: write` and `id-token: write`. Everything else stays as #533 set it.
const WORKFLOW_DIR = new URL('../.github/workflows/', import.meta.url);
const PAGES_FILE = 'pages.yml';
const read = (name) => readFileSync(new URL(name, WORKFLOW_DIR), 'utf8');
const USES = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm;
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^\s+#\s+v\d+\.\d+\.\d+\s*$/;

function jobs(text) {
  const body = text.split(/^jobs:\n/m)[1] ?? '';
  return body.split(/\n(?=  \S[^\n]*:\n)/).filter((chunk) => /^\s{2}\S/.test(chunk));
}

test('every workflow action is pinned to a commit with its release', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const uses = [...read(file).matchAll(USES)];
    for (const [, action, comment] of uses) {
      assert.match(action, PINNED, `${file}: ${action}`);
      assert.match(comment, VERSION_COMMENT, `${file}: ${action} names its release`);
    }
  }
});

// The top-level permissions block must be exactly `contents: read`: nothing may follow it
// before the next top-level key, so no job inherits an extra grant.
const TOP_LEVEL_PERMISSIONS = /^permissions:\n {2}contents: read\n(?= *\n|\S)/m;
const beforeJobs = (text) => text.split(/^jobs:\n/m)[0];

test('every workflow keeps exactly the read-only token at the top level', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const text = read(file);
    assert.match(text, TOP_LEVEL_PERMISSIONS, file);
    assert.doesNotMatch(beforeJobs(text), /:\s*write\s*$/m, `${file} has a write grant outside any job`);
  }
});

test('every checkout in every workflow drops its credentials', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const steps = read(file).split(/\n(?=\s+-\s)/).filter((s) => /uses:\s*actions\/checkout@/.test(s));
    for (const step of steps) assert.match(step, /persist-credentials:\s*false/, file);
  }
});

test('every workflow except Pages has no job-level permissions and no write grants', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    if (file === PAGES_FILE) continue;
    const text = read(file);
    assert.doesNotMatch(text, /^\s+permissions:/m, file);
    assert.doesNotMatch(text, /:\s*write\s*$/m, file);
  }
});

test('in the Pages workflow only the deploy job widens the token, and only to Pages', () => {
  const all = jobs(read(PAGES_FILE));
  assert.equal(all.length, 2);
  for (const job of all) {
    const name = job.match(/^\s{2}(\S+):/)[1];
    if (name === 'deploy') {
      assert.match(job, /permissions:\n\s+pages: write\n\s+id-token: write\n/);
      const grants = [...job.matchAll(/^\s+([\w-]+):\s*write\s*$/gm)].map((m) => m[1]).sort();
      assert.deepEqual(grants, ['id-token', 'pages']);
      assert.doesNotMatch(job, /actions\/checkout@/, 'deploy never checks out code');
    } else {
      assert.doesNotMatch(job, /permissions:/, name);
      assert.doesNotMatch(job, /:\s*write\s*$/m, name);
    }
  }
});

test('the Pages workflow builds the site without cargo and publishes only dist/site', () => {
  const text = read(PAGES_FILE);
  assert.match(text, /npm ci --ignore-scripts/);
  assert.match(text, /npm run build:site/);
  assert.doesNotMatch(text, /cargo/);
  assert.match(text, /path: dist\/site/);
  assert.match(text, /branches: \[ main \]/);
  assert.match(text, /workflow_dispatch:/);
});

test('mutations that widen the top-level token are rejected by the same checks', () => {
  const good = read(PAGES_FILE);
  const widened = good.replace('permissions:\n  contents: read\n', 'permissions:\n  contents: read\n  pages: write\n  id-token: write\n');
  assert.notEqual(widened, good);
  assert.doesNotMatch(widened, TOP_LEVEL_PERMISSIONS);
  assert.match(beforeJobs(widened), /:\s*write\s*$/m);
  for (const grant of ['actions', 'statuses', 'contents']) {
    const text = good.replace('permissions:\n  contents: read\n', `permissions:\n  contents: read\n  ${grant}: write\n`);
    assert.match(beforeJobs(text), /:\s*write\s*$/m, grant);
    assert.doesNotMatch(text, TOP_LEVEL_PERMISSIONS, grant);
  }
});
