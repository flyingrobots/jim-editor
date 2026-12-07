import assert from 'node:assert/strict';
import test from 'node:test';

import { GENERIC, fixture } from './echo-scan-fixture.mjs';
import { exactPathAttributeTargets, scanEchoRevision } from '../scripts/ci/echo-no-text-intrinsic.mjs';

const targets = (namer, text) => [...exactPathAttributeTargets(namer, text)].sort();

// #527: Rust resolves a `path` attribute outside inline modules against the
// declaring file's directory, whatever the file's name. Inside inline
// modules it adds their names, under the file stem for a non-`mod.rs` file.
test('a path attribute resolves only against its actual module context', () => {
  const cases = [
    ['crates/x/src/lib.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
    ['crates/x/src/ops.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
    ['crates/x/src/ops/mod.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/ops/t.rs']],
    ['crates/x/src/lib.rs', 'mod inner {\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod t;\n}\n', ['crates/x/src/inner/t.rs']],
    ['crates/x/src/ops.rs', 'pub mod a { mod b {\n    #[path = "t.rs"]\n    mod t;\n} }\n', ['crates/x/src/ops/a/b/t.rs']],
    ['crates/x/src/foo/main.rs', 'mod inner {\n    #[path = "t.rs"]\n    mod t;\n}\n', ['crates/x/src/foo/main/inner/t.rs']],
    ['crates/x/src/ops.rs', 'mod a { fn f() {} }\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
    ['crates/x/src/ops.rs', 'const S: &str = "mod a {";\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
  ];
  for (const [namer, text, expected] of cases) assert.deepEqual(targets(namer, text), expected, `${namer}: ${text}`);
});

// An attribute whose module context the scan cannot read proves nothing, so
// the file it names stays scanned.
test('a path attribute in an unreadable context names no file', () => {
  const cases = [
    ['crates/x/src/lib.rs', 'fn f() {\n    #[path = "t.rs"]\n    mod t;\n}\n'],
    ['crates/x/src/lib.rs', '#[path = "other"]\nmod inner {\n    #[path = "t.rs"]\n    mod t;\n}\n'],
    ['crates/x/src/lib.rs', 'm! {\n    #[path = "t.rs"]\n    mod t;\n}\n'],
  ];
  for (const [namer, text] of cases) assert.deepEqual(targets(namer, text), [], text);
});

// The scan keeps a gated test module inside an inline module skipped, and
// keeps a production file of the same name at the wrong base scanned.
test('the scan exempts a gated path module at its actual location only', () => {
  const rope = 'pub fn rope() {}\n';
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}mod ops;\nmod inner {\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod t;\n}\n`,
    'crates/x/src/ops.rs': `${GENERIC}#[cfg(test)]\n#[path = "gated_tests.rs"]\nmod gated_tests;\n`,
    'crates/x/src/inner/t.rs': rope,
    'crates/x/src/gated_tests.rs': rope,
    'crates/x/src/ops/gated_tests.rs': rope,
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/ops/gated_tests.rs']);
});
