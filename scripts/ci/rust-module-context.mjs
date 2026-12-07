// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Resolves a Rust `#[path]` attribute against its actual module context
// (#527), for the Echo no-text-intrinsic gate.
import path from 'node:path';

// The plain string literal a `path` attribute (not `include!`) names.
const PATH_ATTRIBUTE_LITERAL = /#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=\s*"([^"\\\n]+)"/g;
// String and char literals; their contents cannot open or close a block.
const LITERAL = /[bc]?r(#*)"[\s\S]*?"\1|b?"(?:[^"\\]|\\[\s\S])*"|b?'(?:[^'\\\n]|\\[^\n][^'\n]*)'/g;
// An inline module head right before a `{`: its attributes and name.
const INLINE_MODULE = /(?:^|[;{}\]])\s*((?:#\s*!?\s*\[[^\]]*\]\s*)*)(?:pub\s*(?:\([^)]*\)\s*)?)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;
const HEAD_WINDOW = 400;
// `lib.rs` and `main.rs` are crate roots only at a crate's `src/`; elsewhere
// they are ordinary submodule files.
const DEFAULT_ROOT = /(^|\/)src\/(?:lib|main)\.rs$/;

// `text` with literal contents blanked, so offsets still index `text`.
function blankLiterals(text) {
  return text.replace(LITERAL, (literal) => literal.replace(/[^\n]/g, ' '));
}

/**
 * The inline module names enclosing each offset in `offsets` (outermost
 * first), or null where a block that is not a plain inline module encloses
 * it: a function or macro body, or a module whose own `path` attribute moves
 * its directory.
 */
function moduleContexts(text, offsets) {
  const code = blankLiterals(text);
  const stack = [];
  const contexts = new Map();
  const pending = [...offsets].sort((a, b) => a - b);
  let next = 0;
  const record = (limit) => {
    for (; next < pending.length && pending[next] <= limit; next += 1) {
      contexts.set(pending[next], stack.every((frame) => frame !== null) ? [...stack] : null);
    }
  };
  for (let index = 0; index < code.length; index += 1) {
    const character = code[index];
    if (character !== '{' && character !== '}') continue;
    record(index);
    if (character === '}') { stack.pop(); continue; }
    const head = INLINE_MODULE.exec(code.slice(Math.max(0, index - HEAD_WINDOW), index));
    stack.push(head === null || /\bpath\b/.test(head[1]) ? null : head[2]);
  }
  record(Number.POSITIVE_INFINITY);
  return contexts;
}

/**
 * The `.rs` files a `#[path]` attribute anywhere in `namer` names, resolved
 * the way Rust resolves it: outside inline modules, against the namer's
 * directory; inside them, against that directory plus (for a file that is
 * not `mod.rs` or a crate root: `src/lib.rs`, `src/main.rs` or one
 * `isCrateRoot` names) the file stem, plus the inline module names.
 * An attribute inside any other block, or under an inline module with its
 * own `path`, names nothing, so the file stays scanned. `isCrateRoot(namer)`
 * marks a custom Cargo target root, which resolves like `lib.rs`.
 */
export function exactPathAttributeTargets(namer, text, isCrateRoot = () => false) {
  const matches = [...text.matchAll(PATH_ATTRIBUTE_LITERAL)].filter((match) => match[1].endsWith('.rs'));
  if (matches.length === 0) return new Set();
  const dir = path.posix.dirname(namer);
  const stem = path.posix.basename(namer, '.rs');
  const modRs = stem === 'mod' || DEFAULT_ROOT.test(namer) || isCrateRoot(namer);
  const contexts = moduleContexts(text, matches.map((match) => match.index));
  const targets = new Set();
  for (const match of matches) {
    const modules = contexts.get(match.index);
    if (modules === null) continue;
    const base = modules.length === 0 ? [dir] : [dir, ...(modRs ? [] : [stem]), ...modules];
    targets.add(path.posix.normalize(path.posix.join(...base, match[1])));
  }
  return targets;
}
