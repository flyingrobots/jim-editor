import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const dir = new URL('../web-demo/vendor/echo/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
const sha256 = (name) => createHash('sha256').update(readFileSync(new URL(name, dir))).digest('hex');

describe('vendored Echo wasm', () => {
  it('names the promoted Echo commit, the feature and the build command', () => {
    assert.match(manifest.echoCommit, /^[0-9a-f]{40}$/);
    assert.equal(manifest.componentPromotionStatus, 'current');
    assert.equal(manifest.feature, 'trusted-edit-host');
    assert.ok(manifest.buildCommand.length >= 2);
  });

  it('matches the recorded sha256 of every vendored file', () => {
    assert.ok(manifest.files.length >= 2);
    for (const file of manifest.files) assert.equal(sha256(file.path), file.sha256, file.path);
  });

  it('exports the edit API the adapter calls', () => {
    const glue = readFileSync(new URL('warp_wasm.js', dir), 'utf8');
    for (const name of ['edit_open', 'edit_close', 'edit_read', 'edit_propose', 'edit_history']) {
      assert.match(glue, new RegExp(`export function ${name}\\b`), name);
    }
  });
});
