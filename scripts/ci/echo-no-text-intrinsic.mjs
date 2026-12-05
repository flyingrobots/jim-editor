// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The Echo no-text-intrinsic gate (#296). Jim's ReplaceRange must run as an
// authored package on Echo's generic effect host; Echo itself must not know
// about text. For every Echo revision this checkout pins, the gate scans
// Echo's production sources and fails on any ReplaceRange, rope, split, join,
// balance, Buffer or TextWindow name, in code or in a string literal (where an
// intrinsic name would live). Comments and `#[cfg(test)]` items are not
// production code and are skipped. Usage:
//   node scripts/ci/echo-no-text-intrinsic.mjs <echo git repository> [jedit root]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ECHO_SOURCE = /git\+https:\/\/github\.com\/flyingrobots\/echo(?:\?[^#"]*)?#([0-9a-f]{40})/g;
const TOOLCHAIN_LOCK = 'edict/replace-range/edict.toolchain-lock.json';

// Each pattern names a text concept that belongs to Jim, not to Echo.
export const FORBIDDEN = Object.freeze([
  { name: 'ReplaceRange', pattern: /replace_?range/i },
  { name: 'rope', pattern: /(?<![a-z])rope/i },
  { name: 'TextWindow', pattern: /text_?window/i },
  // Jim's Buffer node type, not a generic byte buffer (`buffer`, `ContentBuffer`).
  { name: 'Buffer', pattern: /(?<![A-Za-z_])Buffer(?![A-Za-z])|jedit\.text\.buffer/ },
  { name: 'Jim text namespace', pattern: /jedit\.text/i },
  { name: 'balance', pattern: /(?<![a-z])(re)?balanc/i },
  { name: 'split/join of rope structure', pattern: /(split|join)_?(leaf|leaves|node|nodes|rope|text|spine|branch)/i },
]);

// Every Rust file is production unless it sits in a crate root's own
// `tests/`, `benches/` or `examples/` directory: those are Cargo test, bench
// and example targets and never link into a library or binary. That covers
// `build.rs`, nested crates, `xtask/` and module folders under `src` with
// test-like names. Crates nested inside such a directory (Echo's top-level
// `tests/*` harness crates) are test tooling outside the workspace and are
// excluded with it, unless production code pulls a file in (see
// `scanEchoRevision`). Any other file is skipped only when `testOnlyModule`
// proves every `mod` loading it is `#[cfg(test)]` (#455).
const RUST_SOURCE = /\.rs$/;
const CARGO_TARGET_DIRECTORY = /^(?:(.*)\/)?(tests|benches|examples)$/;
/** Default crate roots when no tree is known: the top level, `crates/*` and `xtask`. */
const DEFAULT_CRATE_ROOT = (dir) => dir === '' || dir === 'xtask' || /^crates\/[^/]+$/.test(dir);
const PACKAGE_SOURCE = /^packages\/[^/]+\/src\/.+\.(ts|tsx|js|mjs)$/;
const PACKAGE_TEST_PATH = /(^|\/)(tests|__tests__|benches|examples|fixtures)\/|\.(test|spec)\.(ts|tsx|js|mjs)$/;

/** Every Echo commit the jedit checkout at `root` pins, from Cargo.lock files and the toolchain lock. */
export function pinnedEchoRevisions(root) {
  const revisions = new Set();
  const locks = execFileSync('git', ['ls-files', '*Cargo.lock'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  for (const lock of locks) {
    for (const match of readFileSync(path.join(root, lock), 'utf8').matchAll(ECHO_SOURCE)) revisions.add(match[1]);
  }
  revisions.add(JSON.parse(readFileSync(path.join(root, TOOLCHAIN_LOCK), 'utf8')).echo.commit);
  return [...revisions].sort();
}

export function isProductionSource(file, isCrateRoot = DEFAULT_CRATE_ROOT) {
  if (RUST_SOURCE.test(file)) {
    const parts = file.split('/');
    for (let depth = 1; depth < parts.length; depth += 1) {
      const target = CARGO_TARGET_DIRECTORY.exec(parts.slice(0, depth).join('/'));
      if (target !== null && isCrateRoot(target[1] ?? '')) return false;
    }
    return true;
  }
  return PACKAGE_SOURCE.test(file) && !PACKAGE_TEST_PATH.test(file);
}

// Replaces comments with spaces (keeping line breaks) and drops every item
// marked `#[cfg(test)]`. String literals stay, because an intrinsic is named
// by a string. Raw strings, chars and lifetimes are recognised well enough to
// keep brace counting inside test items correct.
export function productionText(source, stripTestItems = true) {
  // UTF-16 code units, the unit of `length`, `slice` and `indexOf`.
  const out = source.split('');
  const blank = (from, to) => {
    for (let index = from; index < to; index += 1) if (out[index] !== '\n') out[index] = ' ';
  };
  // Pass 1: comments.
  const code = [];
  let index = 0;
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    if (two === '//') {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? source.length : end;
      blank(index, stop);
      index = stop;
    } else if (two === '/*') {
      // Rust block comments nest.
      let depth = 1;
      let cursor = index + 2;
      while (cursor < source.length && depth > 0) {
        if (source.startsWith('/*', cursor)) { depth += 1; cursor += 2; } else if (source.startsWith('*/', cursor)) { depth -= 1; cursor += 2; } else cursor += 1;
      }
      blank(index, cursor);
      index = cursor;
    } else {
      const literal = literalEnd(source, index);
      if (literal > index) { code.push([index, literal]); index = literal; } else index += 1;
    }
  }
  if (!stripTestItems) return out.join('');
  const inLiteral = (position) => code.some(([from, to]) => position >= from && position < to);
  // Pass 2: `#[cfg(test)]` items.
  const text = out.join('');
  const marker = /#\[cfg\(test\)\]/g;
  let match;
  while ((match = marker.exec(text)) !== null) {
    if (inLiteral(match.index)) continue;
    let cursor = match.index + match[0].length;
    // `const`, `static`, `type` and `let` items run to their top-level `;`, even
    // through initializer blocks such as `if a { .. } else { .. }`.
    const toSemicolon = SEMICOLON_ITEM.test(text.slice(cursor, cursor + 400));
    // Only a variant, field or argument (no item keyword) ends at a comma;
    // `impl<A, B>` and `where` clauses do not.
    const toComma = !ITEM.test(text.slice(cursor, cursor + 400));
    let depth = 0;
    let angles = 0;
    let firstComma = -1;
    let end = text.length;
    for (; cursor < text.length; cursor += 1) {
      if (inLiteral(cursor)) continue;
      const character = text[cursor];
      // Brackets and parentheses nest too, so `[&str; 1]` does not end the item.
      if ('{[('.includes(character)) depth += 1;
      // Generic arguments nest for a field's comma: `Result<u8, Rope>,`.
      // At the item's own level, a `<` opens generic arguments only right after a name (`G<`, `::<`), so
      // a shift (`1 << 2`) or a spaced comparison does not.
      else if (depth === 0 && character === '<' && /[A-Za-z0-9_:]/.test(text[cursor - 1] ?? '') && !'<='.includes(text[cursor + 1])) angles += 1;
      else if (depth === 0 && character === '>' && !'-='.includes(text[cursor - 1])) angles = Math.max(0, angles - 1);
      else if ('}])'.includes(character)) {
        depth -= 1;
        // A closer of the enclosing item ends a last variant or field before it.
        // If an unclosed `<` carried removal this far, fall back to the first
        // top-level comma, so removal never runs past the variant or field.
        if (depth < 0) { end = angles > 0 && firstComma >= 0 ? firstComma + 1 : cursor; break; }
        // A const-generic brace (`G<{1}>`) does not end a field or signature.
        if (depth === 0 && character === '}' && !toSemicolon && angles === 0) { end = cursor + 1; break; }
      } else if (character === ';' && depth === 0) { end = cursor + 1; break; }
      // An enum variant, field or argument ends at its comma.
      else if (character === ',' && depth === 0 && toComma) {
        if (firstComma < 0) firstComma = cursor;
        if (angles === 0) { end = cursor + 1; break; }
      }
    }
    blank(match.index, end);
    marker.lastIndex = end;
  }
  return out.join('');
}

// The keyword that starts a semicolon-terminated item, after any further
// attributes and visibility.
const SEMICOLON_ITEM = /^(?:\s|#\[[^\]]*\])*(?:pub(?:\([^)]*\))?\s+)?(?:const(?!\s+(?:unsafe\s+|async\s+|extern\s+(?:"[^"]*"\s+)?)*fn\b)|static|type|let)\s/;

const ITEM = /^(?:\s|#\[[^\]]*\])*(?:pub(?:\([^)]*\))?\s+)?(?:const|static|type|let|fn|impl|mod|struct|enum|trait|use|extern|macro_rules!|unsafe|async)\b|^(?:\s|#\[[^\]]*\])*(?:pub(?:\([^)]*\))?\s+)?(?:union|default)\s+[A-Za-z_]/;
// `union` and `default` are keywords only before a name, so `union: u8` is a field.

// The end of a string or char literal starting at `index`, or `index` if none starts there.
function literalEnd(source, index) {
  const raw = /^[bc]?r(#*)"/.exec(source.slice(index, index + 260));
  if (raw !== null && (index === 0 || !/[A-Za-z0-9_]/.test(source[index - 1]))) {
    const close = source.indexOf(`"${raw[1]}`, index + raw[0].length);
    return close === -1 ? source.length : close + 1 + raw[1].length;
  }
  const quote = source[index];
  if (quote === '"') {
    let cursor = index + 1;
    while (cursor < source.length && source[cursor] !== quote) cursor += source[cursor] === '\\' ? 2 : 1;
    return cursor + 1;
  }
  if (quote === '\'') {
    const char = /^'(\\.[^']*|[^'\\])'/.exec(source.slice(index, index + 16));
    if (char !== null) return index + char[0].length;
  }
  return index;
}

/** Forbidden names in one file's production text: [{ line, name, text }]. */
export function forbiddenNames(source, file = 'x.rs') {
  const hits = [];
  // Package sources are scanned raw: JavaScript lexing (regex context, JSX
  // text, templates) has too many ways to mistake code for a comment, and a
  // name in a package comment failing closed costs only a rewording.
  (file.endsWith('.rs') ? productionText(source) : source).split('\n').forEach((line, number) => {
    for (const { name, pattern } of FORBIDDEN) {
      if (pattern.test(line)) hits.push({ line: number + 1, name, text: source.split('\n')[number].trim() });
    }
  });
  return hits;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
// A `path` attribute (also inside `cfg_attr`) or `include!` family macro.
const PATH_OR_INCLUDE = /#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=|\binclude(?:_str|_bytes)?\s*!/;
// The same, with an argument that is not a plain string literal (`concat!`, `env!`).
const UNRESOLVED_PATH = /#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=\s*(?![\s"])|\binclude(?:_str|_bytes)?\s*!\s*[([{]\s*(?![\s"])/;
// The plain string literal a `path` attribute (not `include!`) names.
const PATH_ATTRIBUTE_LITERAL = /#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=\s*"([^"\\\n]+)"/g;
// The plain string literal a `path` attribute or `include!` names.
const PATH_LITERAL = /(?:#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=|\binclude(?:_str|_bytes)?\s*!\s*[([{])\s*"([^"\\\n]+)"/g;

/**
 * Over-approximates the files production text in `namer` can pull in with
 * `path` or `include!`. Each such literal argument is resolved against the namer's
 * directory and its module directory; a literal naming a directory pulls in
 * everything under it, a `.rs` literal also matches any `crateFiles` entry
 * with the same name (an inline module can move the base directory), and a
 * pulled-in file brings the files under its own module directory. An
 * argument that is not a plain literal is `UNRESOLVED_PATH`'s job.
 */
export function pathTargets(namer, text, crateFiles) {
  if (!PATH_OR_INCLUDE.test(text)) return new Set();
  const dir = path.posix.dirname(namer);
  const stem = path.posix.basename(namer, '.rs');
  const bases = [dir];
  if (!['mod', 'lib', 'main'].includes(stem)) bases.push(path.posix.join(dir, stem));
  const targets = new Set();
  const under = (prefix) => crateFiles.filter((file) => file.startsWith(`${prefix}/`)).forEach((file) => targets.add(file));
  for (const match of text.matchAll(PATH_LITERAL)) {
    for (const base of bases) {
      const resolved = path.posix.normalize(path.posix.join(base, match[1]));
      if (resolved.endsWith('.rs')) {
        targets.add(resolved);
        under(resolved.endsWith('/mod.rs') ? path.posix.dirname(resolved) : resolved.slice(0, -3));
      } else under(resolved);
    }
    if (match[1].endsWith('.rs')) {
      const name = path.posix.basename(match[1]);
      crateFiles.filter((file) => path.posix.basename(file) === name).forEach((file) => targets.add(file));
    }
  }
  return targets;
}

/**
 * The `.rs` files a `#[path]` attribute anywhere in `namer` names exactly,
 * resolved against the namer's directory and, for a non-`mod.rs` namer, its
 * module directory. Unlike `pathTargets` this does not over-approximate,
 * because it can only prove a file test-only (#477).
 */
export function exactPathAttributeTargets(namer, text) {
  const dir = path.posix.dirname(namer);
  const stem = path.posix.basename(namer, '.rs');
  const bases = [dir];
  if (!['mod', 'lib', 'main'].includes(stem)) bases.push(path.posix.join(dir, stem));
  const targets = new Set();
  for (const match of text.matchAll(PATH_ATTRIBUTE_LITERAL)) {
    if (!match[1].endsWith('.rs')) continue;
    for (const base of bases) targets.add(path.posix.normalize(path.posix.join(base, match[1])));
  }
  return targets;
}

// Standard macros whose expansion cannot declare a module (#480). `include!`
// can, but `pathTargets` and `UNRESOLVED_PATH` already follow it. A bare name
// counts as standard only when no Echo `macro_rules!` shadows it.
const NON_DECLARING_MACROS = new Set(['assert', 'include', 'assert_eq', 'assert_ne', 'debug_assert', 'debug_assert_eq',
  'debug_assert_ne', 'cfg', 'column', 'compile_error', 'concat', 'dbg', 'env', 'eprint', 'eprintln', 'file',
  'format', 'format_args', 'include_bytes', 'include_str', 'line', 'matches', 'module_path', 'option_env', 'panic',
  'print', 'println', 'stringify', 'thread_local', 'todo', 'unimplemented', 'unreachable', 'vec', 'write', 'writeln']);
// Built-in attributes and derives, which expand to no module.
const BUILTIN_ATTRIBUTES = new Set(['allow', 'warn', 'deny', 'forbid', 'expect', 'cfg', 'cfg_attr', 'derive', 'doc', 'test',
  'ignore', 'should_panic', 'inline', 'cold', 'track_caller', 'must_use', 'deprecated', 'repr', 'non_exhaustive', 'path',
  'macro_export', 'macro_use', 'no_mangle', 'export_name', 'link', 'link_name', 'link_section', 'used',
  'automatically_derived', 'global_allocator', 'target_feature', 'no_std', 'no_implicit_prelude', 'recursion_limit',
  'feature', 'crate_type', 'crate_name', 'windows_subsystem', 'debugger_visualizer', 'unsafe', 'instruction_set',
  'collapse_debuginfo', 'panic_handler', 'type_length_limit', 'default']);
const TOOL_ROOTS = new Set(['rustfmt', 'clippy', 'diagnostic', 'rustdoc']);
const BUILTIN_DERIVES = new Set(['Debug', 'Clone', 'Copy', 'PartialEq', 'Eq', 'PartialOrd', 'Ord', 'Hash', 'Default']);
const STD_ROOTS = ['std', 'core', 'alloc'];
const LOCAL_ROOTS = ['crate', 'self', 'super', '$crate'];
// Keywords before a unary `!` (`return !(x)`) are not macro names.
const KEYWORDS = new Set(['as', 'break', 'else', 'if', 'in', 'let', 'match', 'move', 'mut', 'return', 'while', 'yield']);
const MACRO_CALL = /((?:\$?[A-Za-z_][A-Za-z0-9_]*\s*::\s*)*)(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*!\s*[([{]/g;
const ATTRIBUTE = /#\s*!?\s*\[/g;
const ATTRIBUTE_PATH = /^\s*((?:[A-Za-z_][A-Za-z0-9_]*\s*::\s*)*)([A-Za-z_][A-Za-z0-9_]*)/;

const MACRO_CATALOGUE = JSON.parse(readFileSync(new URL('./echo-macro-catalogue.json', import.meta.url), 'utf8'));
const DEFINITION = /\bmacro_rules\s*!\s*(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*[([{]/g;
const CLOSE = { '(': ')', '[': ']', '{': '}' };
// Text a macro body can emit that declares or loads a module.
const LOADS_MODULE = /\bmod\b|#\s*!?\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\b|\binclude\s*!/;
const MACRO_DEPTH = 8;

// The index just past the bracket group that opens at `open`.
function groupEnd(text, open) {
  const stack = [CLOSE[text[open]]];
  let index = open + 1;
  for (; index < text.length && stack.length > 0; index += 1) {
    if (CLOSE[text[index]] !== undefined) stack.push(CLOSE[text[index]]);
    else if (text[index] === stack[stack.length - 1]) stack.pop();
  }
  return index;
}

// `text` split at commas outside brackets.
function topLevelItems(text) {
  const items = [];
  let depth = 0;
  let from = 0;
  for (let index = 0; index < text.length; index += 1) {
    if ('([{'.includes(text[index])) depth += 1;
    else if (')]}'.includes(text[index])) depth -= 1;
    else if (text[index] === ',' && depth === 0) { items.push(text.slice(from, index)); from = index + 1; }
  }
  items.push(text.slice(from));
  return items.filter((item) => item.trim() !== '');
}

/** The `macro_rules!` definitions in `text` as [name, body, start, end] (#480). */
export function macroDefinitions(text) {
  const found = [];
  for (const match of text.matchAll(DEFINITION)) {
    const open = match.index + match[0].length - 1;
    const end = groupEnd(text, open);
    found.push([match[1], text.slice(open + 1, end - 1), match.index, end]);
  }
  return found;
}

const call = (qualifier, name, kind) => ({ root: qualifier.split('::')[0].trim(), name, kind });

// The macros one attribute's content invokes: itself, its derives, or the
// attributes a `cfg_attr` applies.
function attributeMacros(content) {
  const head = ATTRIBUTE_PATH.exec(content);
  if (head === null) return [];
  const [, qualifier, name] = head;
  const rest = content.slice(head[0].length).trim();
  const inner = rest.startsWith('(') ? rest.slice(1, groupEnd(rest, 0) - 1) : '';
  if (qualifier === '' && name === 'cfg_attr') return topLevelItems(inner).slice(1).flatMap(attributeMacros);
  if (qualifier === '' && name === 'derive') {
    return topLevelItems(inner).map((item) => ATTRIBUTE_PATH.exec(item)).filter(Boolean)
      .map(([, q, n]) => call(q.replace(/\s/g, ''), n, 'derive'));
  }
  return [call(qualifier.replace(/\s/g, ''), name, 'attribute')];
}

// The macros `text` invokes: { root, name, kind } (`root` is the path's first
// segment, '' when bare; kind is bang, attribute or derive), or null for one
// named by a metavariable.
function invokedMacros(text) {
  const calls = [];
  for (const match of text.matchAll(MACRO_CALL)) {
    const before = text[match.index - 1];
    if (before === '$' && match[1] === '') { calls.push(null); continue; }
    if (before !== undefined && /[A-Za-z0-9_$]/.test(before)) continue;
    const [, qualifier, name] = match;
    if ((qualifier === '' && KEYWORDS.has(name)) || name === 'macro_rules') continue;
    calls.push(call(qualifier.replace(/\s/g, ''), name, 'bang'));
  }
  for (const match of text.matchAll(ATTRIBUTE)) {
    const open = match.index + match[0].length - 1;
    calls.push(...attributeMacros(text.slice(open + 1, groupEnd(text, open) - 1)));
  }
  return calls;
}

// `text` with string and character literal contents removed: a literal
// invokes no macro.
function stripLiterals(text) {
  return text.replace(/'(?:[^'\\\n]|\\.)'|r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*"/g, '""');
}

// The crates whose macros can shadow the standard prelude in `text`: each
// path root of a `use` item with a glob (`use a::*`, `use {std::fmt, a::*}`),
// and each `extern crate` (any form of `#[macro_use]` on it can bring its
// macros in, so every one counts). A glob inside a group is attributed to
// every root the group names, which over-approximates.
function globRoots(text) {
  const roots = [];
  for (const [item] of text.matchAll(/\buse\b[^;]*;/g)) {
    if (!item.includes('*')) continue;
    const body = item.replace(/^use\s*(?:::)?\s*/, '');
    const top = /^([A-Za-z_][A-Za-z0-9_]*)\s*::/.exec(body);
    if (top !== null) roots.push(top[1]);
    else for (const [, root] of body.matchAll(/(?:^|[{,]\s*)(?:::)?([A-Za-z_][A-Za-z0-9_]*)\s*::/g)) roots.push(root);
  }
  for (const [, root] of text.matchAll(/\bextern\s+crate\s+([A-Za-z_][A-Za-z0-9_]*)/g)) roots.push(root);
  return roots;
}

// True when `text` imports `name` from `krate` by name or glob.
function imports(text, krate, name) {
  return new RegExp(`\\buse\\s+(?:::)?${krate}::[^;]*(?:\\b${name}\\b|\\*)`).test(text);
}

/**
 * A resolver telling whether a macro call could expand to a module
 * declaration, given the invoking text and package (#480):
 * - built-in attributes and derives, and standard macros not shadowed by an
 *   Echo `macro_rules!`, cannot;
 * - an Echo `macro_rules!` (a bare name not imported from another crate, or
 *   a path through `crate`, `self`, `super`, `$crate` or a workspace
 *   package) can only when a body emits `mod`, a `path` attribute or
 *   `include!`, invokes a macro through a metavariable, or invokes a macro
 *   that can, to `MACRO_DEPTH` levels;
 * - any other macro can, unless `catalogued(call, text, package)`.
 * Definitions are keyed by name, so same-name Echo macros are judged together.
 */
export function moduleMacroResolver(definitions, catalogued = () => false, workspace = new Set()) {
  const memo = new Map();
  const local = (root) => LOCAL_ROOTS.includes(root) || workspace.has(root);
  // A body's paths resolve where it expands, so the invoking package's
  // catalogue applies to them; bare names in a body read no imports.
  const could = (name, depth, user) => {
    const bodies = definitions.get(name);
    if (bodies === undefined || depth === 0) return true;
    const key = `${user}\0${name}`;
    if (memo.has(key)) return memo.get(key);
    memo.set(key, true);
    const result = bodies.some((body) => LOADS_MODULE.test(body)
      || invokedMacros(stripLiterals(body)).some((callee) => judge(callee, body, user, depth - 1)));
    memo.set(key, result);
    return result;
  };
  const judge = (callee, text, user, depth) => {
    if (callee === null) return true;
    if (callee.kind === 'attribute' && (callee.root === '' ? BUILTIN_ATTRIBUTES.has(callee.name) : TOOL_ROOTS.has(callee.root))) return false;
    if (callee.kind === 'derive' && BUILTIN_DERIVES.has(callee.name) && ['', ...STD_ROOTS].includes(callee.root)) return false;
    if (callee.kind !== 'bang') return !catalogued(callee, text, user);
    if (STD_ROOTS.includes(callee.root)) return !NON_DECLARING_MACROS.has(callee.name);
    if (callee.root !== '') return local(callee.root) ? could(callee.name, depth, user) : !catalogued(callee, text, user);
    const external = new RegExp(`\\buse\\s+(?:::)?([A-Za-z_][A-Za-z0-9_]*)::[^;]*\\b${callee.name}\\b`).exec(text);
    if (external !== null && STD_ROOTS.includes(external[1])) return !NON_DECLARING_MACROS.has(callee.name);
    if (external !== null && !local(external[1])) return !catalogued(callee, text, user);
    if (definitions.has(callee.name)) return could(callee.name, depth, user);
    // A glob import from another crate can shadow a standard macro name.
    const shadowing = globRoots(text).some((root) => !STD_ROOTS.includes(root) && !local(root)
      && !catalogued({ root, name: callee.name, kind: 'glob' }, text, user));
    if (NON_DECLARING_MACROS.has(callee.name) && !shadowing) return false;
    return !catalogued(callee, text, user);
  };
  return (callee, text, user) => judge(callee, text, user, MACRO_DEPTH);
}

/**
 * The external macros `catalogue` rules out, as a function of (call,
 * invoking text, invoking package): only when that package's own entries in
 * Echo's `lock` depend on the macro's crate, at catalogued versions only. A
 * qualified call matches by crate; a bare one only when the invoking text
 * imports it from that crate (`use krate::...name` or a glob). A `generated`
 * macro matches when the text invokes the entry's macro; a `helpers`
 * attribute when the text names one of the entry's derives or attributes.
 */
export function catalogueResolver(catalogue, lock) {
  const packages = new Map();
  for (const block of lock.split(/\n\[\[package\]\]\n/).slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (name === undefined || version === undefined) continue;
    const dependencies = [...block.matchAll(/^ "([^"]+)",?$/gm)].map((match) => match[1].split(' '));
    if (!packages.has(name)) packages.set(name, []);
    packages.get(name).push({ version, dependencies });
  }
  // The versions of `krate` that package `user` depends on; none when it does not.
  const versions = (krate, user) => {
    const all = (packages.get(krate) ?? []).map((entry) => entry.version);
    const named = (packages.get(user) ?? []).flatMap((entry) => entry.dependencies)
      .filter(([name]) => name === krate).map(([, version]) => version ?? (all.length === 1 ? all[0] : null));
    return named.includes(null) ? all : named;
  };
  // An expander is a transitive dependency, so every locked version counts.
  const expandersListed = (entry) => (entry.expanders ?? []).every((expander) => {
    const locked = (packages.get(expander.crate) ?? []).map((item) => item.version);
    return locked.length > 0 && locked.every((version) => expander.versions.includes(version));
  });
  const entries = (user) => catalogue.entries.filter((entry) => {
    const used = versions(entry.crate, user);
    return used.length > 0 && used.every((version) => entry.versions.includes(version)) && expandersListed(entry);
  });
  const field = { bang: 'macros', attribute: 'attributes', derive: 'derives' };
  return ({ root, name, kind }, text, user) => entries(user).some((entry) => {
    const krate = entry.crate.replace(/-/g, '_');
    // kind glob: true when a glob import of `root` cannot bring in `name`.
    if (kind === 'glob') return root === krate && entry.exports !== undefined && !entry.exports.includes(name);
    if ((entry[field[kind]] ?? []).includes(name)) return root === krate || (root === '' && imports(text, krate, name));
    if (root !== '') return false;
    if (kind === 'bang') {
      return (entry.generated ?? []).includes(name)
        && entry.macros.some((macro) => new RegExp(`\\b${krate}\\s*::\\s*${macro}\\s*!`).test(text));
    }
    // A helper is inert only beside its owning derive, and only when no
    // `use` brings in another item of that name.
    return kind === 'attribute' && (entry.helpers ?? []).includes(name)
      && !new RegExp(`\\buse\\s[^;]*\\b${name}\\b`).test(text)
      && (entry.derives ?? []).some((owner) => new RegExp(`\\bderive\\s*\\([^)]*\\b${owner}\\b`).test(text));
  });
}

/**
 * True when production text `text`, outside its own `macro_rules!` bodies,
 * invokes a macro (bang, attribute or derive) `could` does not rule out
 * declaring a module. A macro from another crate (`y::decl!(x);` expanding
 * to `pub mod x;`) leaves no `mod` text to read (#480). `scope` is the text
 * whose `use` items name the macros in scope (the file plus the parent
 * modules it imports from with `use super::`).
 */
export function mayDeclareModules(text, could = moduleMacroResolver(new Map()), user = '', scope = text) {
  let outside = '';
  let from = 0;
  for (const [, , start, end] of macroDefinitions(text)) { outside += text.slice(from, start); from = end; }
  outside += text.slice(from);
  const names = stripLiterals(scope);
  return invokedMacros(stripLiterals(outside)).some((callee) => callee === null || could(callee, names, user));
}

/** The `.rs` files a Cargo manifest builds as a library, binary or build script (not tests, benches or examples). */
export function manifestTargets(manifest, text) {
  const targets = [];
  let section = '';
  for (const line of text.split('\n')) {
    const header = /^\s*\[\[?\s*([A-Za-z0-9_.-]+)\s*\]\]?/.exec(line);
    if (header !== null) { section = header[1]; continue; }
    const value = /^\s*(path|build)\s*=\s*"([^"]+\.rs)"/.exec(line);
    if (value === null) continue;
    if ((value[1] === 'path' && ['lib', 'bin'].includes(section)) || (value[1] === 'build' && section === 'package')) {
      targets.push(path.posix.normalize(path.posix.join(path.posix.dirname(manifest), value[2])));
    }
  }
  return targets;
}

/**
 * True when the Rust module file `file` is loaded only under `#[cfg(test)]`.
 * `read(path)` returns a file's text or null; `pinned(file)` is true for a
 * file no module proof may skip (a Cargo target, a crate root, anything under
 * `src/bin/`, or any file of a crate whose production text uses `path` or
 * `include!`). Some parent module file must declare `mod <name>;`, no
 * parent's production text may mention `mod <name>` at all (an ungated or
 * inline declaration) or the file's name, and a parent that does not gate the
 * declaration must itself be test-only. `rootsIn(dir)` lists the Cargo
 * target roots in `dir`, which are parents too. `pathDeclared(file)` also
 * declares it: true only when a `path` attribute outside comments names the
 * file and no production text in its crate mentions `mod <name>` (#477).
 * Production `path` text naming the file pins it.
 * A crate whose kept text `mayDeclareModules` is pinned by the caller (#480).
 * Anything else is not proven, so the file is scanned.
 */
export function testOnlyModule(file, read, pinned = () => false, memo = new Map(), rootsIn = () => [],
  pathDeclared = () => false) {
  if (!file.endsWith('.rs') || pinned(file)) return false;
  if (memo.has(file)) return memo.get(file);
  memo.set(file, false);
  const parts = file.split('/');
  const leaf = parts.pop();
  const name = leaf === 'mod.rs' ? parts.pop() : leaf.slice(0, -3);
  if (name === undefined || !IDENTIFIER.test(name) || ['lib', 'main', 'build'].includes(name)) return false;
  const dir = parts.join('/');
  const up = parts.slice(0, -1).join('/');
  const last = parts[parts.length - 1];
  const join = (...segments) => segments.filter(Boolean).join('/');
  const parents = [join(dir, 'lib.rs'), join(dir, 'main.rs'), join(dir, 'mod.rs')];
  if (last !== undefined) parents.push(join(up, `${last}.rs`));
  // A custom Cargo target root (`[[bin]] path = "src/worker.rs"`) loads its
  // modules from its own directory, like `lib.rs`.
  parents.push(...rootsIn(dir));
  const declaration = new RegExp(`(^|[^A-Za-z0-9_])mod\\s+${name}\\s*;`);
  const mention = new RegExp(`(^|[^A-Za-z0-9_])mod\\s+${name}(?![A-Za-z0-9_])`);
  let declared = false;
  for (const candidate of parents) {
    const source = read(candidate);
    if (source === null) continue;
    if (!mention.test(source)) continue;
    const production = productionText(source);
    if (production.includes(`${name}.rs`) || production.includes(`${name}/`)) return false;
    if (mention.test(production) && !testOnlyModule(candidate, read, pinned, memo, rootsIn, pathDeclared)) return false;
    if (declaration.test(source)) declared = true;
  }
  if (pathDeclared(file)) declared = true;
  memo.set(file, declared);
  return declared;
}

/** Scans Echo's production sources at `revision`; returns { files, hits }. */
export function scanEchoRevision(echoRepository, revision) {
  const run = (...args) => execFileSync('git', args, { cwd: echoRepository, encoding: 'utf8', maxBuffer: 1 << 28 });
  const tree = run('ls-tree', '-r', '--name-only', revision).split('\n').filter(Boolean);
  const present = new Set(tree);
  const manifests = tree.filter((file) => /(^|\/)Cargo\.toml$/.test(file));
  const crateRoots = new Set(manifests.map((file) => path.posix.dirname(file).replace(/^\.$/, '')));
  const sources = new Map();
  const read = (file) => {
    if (!present.has(file)) return null;
    if (!sources.has(file)) sources.set(file, run('show', `${revision}:${file}`));
    return sources.get(file);
  };
  const crateOf = (file) => {
    for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
      const key = dir === '.' ? '' : dir;
      if (crateRoots.has(key) || key === '') return key;
    }
  };
  const rust = tree.filter((file) => file.endsWith('.rs'));
  const crateFiles = new Map();
  for (const file of rust) {
    const crate = crateOf(file);
    if (!crateFiles.has(crate)) crateFiles.set(crate, []);
    crateFiles.get(crate).push(file);
  }
  const byPath = (file) => isProductionSource(file, (dir) => crateRoots.has(dir));
  const production = new Map();
  const text = (file) => {
    if (!production.has(file)) production.set(file, productionText(read(file)));
    return production.get(file);
  };
  // Cargo targets build on their own, whatever `mod` declarations also load them.
  const targets = new Set(manifests.flatMap((manifest) => manifestTargets(manifest, read(manifest))));
  // Only production code can pull a file into production, so `named` holds
  // what the scanned files pull in. A crate whose scanned text pulls in a file
  // by an expression the scan cannot resolve is `opaque`: all of its Rust files
  // are scanned. Each round can only add, so this reaches a fixed point.
  const rootsIn = (dir) => [...targets].filter((file) => path.posix.dirname(file) === (dir || '.'));
  // Files a `#[cfg(test)]`-gated `#[path]` attribute names: present outside
  // comments, absent from production text. Such a file counts as declared only
  // if no production text in its crate mentions `mod <name>` (an inline module,
  // `mod inner { mod x; }`, can load it where the parent check does not look)
  // and that production text declares no module the regex cannot read: it
  // must have no `macro_rules!` or `include!`, and every `mod` keyword must be
  // followed by a plain identifier and `;` or `{` (so not `mod r#x;`,
  // `mod $n;` or `mod` passed as a token). Production text here is that of the
  // crate's files the scan keeps without this proof (a module a gated `mod`
  // chain proves test-only can only declare test-only children).
  const pathNamed = new Set();
  for (const file of rust) {
    const source = read(file);
    if (!/\bpath\b/.test(source)) continue;
    const ungated = exactPathAttributeTargets(file, text(file));
    for (const target of exactPathAttributeTargets(file, productionText(source, false))) {
      if (!ungated.has(target)) pathNamed.add(target);
    }
  }
  // `mod.rs` in a path literal is not the keyword; `include_str!` and
  // `include_bytes!` cannot declare a module.
  const OPAQUE_MOD = /\bmod\b(?!\.rs\b)(?!\s+[A-Za-z_][A-Za-z0-9_]*\s*[;{])|\bmacro_rules\s*!|\binclude\s*!/;
  const moduleName = (file) => {
    const parts = file.split('/');
    const leaf = parts.pop();
    return leaf === 'mod.rs' ? parts.pop() : leaf.slice(0, -3);
  };
  const pathDeclaredWith = (kept) => (file) => {
    if (!pathNamed.has(file)) return false;
    const name = moduleName(file);
    if (name === undefined || !IDENTIFIER.test(name)) return false;
    const mention = new RegExp(`(^|[^A-Za-z0-9_])mod\\s+${name}(?![A-Za-z0-9_])`);
    return !(crateFiles.get(crateOf(file)) ?? []).some((other) => kept(other)
      && (mention.test(text(other)) || OPAQUE_MOD.test(text(other))));
  };
  // Every `macro_rules!` in the tree, so an in-tree macro is judged by its body (#480).
  const definitions = new Map();
  for (const file of rust) {
    for (const [name, body] of macroDefinitions(productionText(read(file), false))) {
      if (!definitions.has(name)) definitions.set(name, []);
      definitions.get(name).push(body);
    }
  }
  const packageOf = (crate) => {
    const manifest = read(crate === '' ? 'Cargo.toml' : `${crate}/Cargo.toml`) ?? '';
    return /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1] ?? '';
  };
  const workspace = new Set([...crateRoots].map(packageOf).filter(Boolean).map((name) => name.replace(/-/g, '_')));
  // A file's text plus, through `use super::`, its parent modules' text, up
  // to three levels, so a macro re-exported from a parent resolves there.
  const parentModule = (file) => {
    const parts = file.split('/');
    const leaf = parts.pop();
    if (leaf === 'mod.rs') parts.pop();
    const dir = parts.join('/');
    return [`${dir}.rs`, `${dir}/mod.rs`, `${dir}/lib.rs`, `${dir}/main.rs`].find((candidate) => candidate !== file && present.has(candidate));
  };
  const useScope = (file) => {
    let scope = text(file);
    for (let current = file, level = 0; level < 3 && /\buse\s+super::/.test(text(current)); level += 1) {
      current = parentModule(current);
      if (current === undefined) break;
      scope += `\n${text(current)}`;
    }
    return scope;
  };
  const could = moduleMacroResolver(definitions, catalogueResolver(MACRO_CATALOGUE, read('Cargo.lock') ?? ''), workspace);
  let named = new Set();
  let opaque = new Set();
  let macroOpaque = new Set();
  let files;
  for (;;) {
    const memo = new Map();
    const [currentNamed, currentOpaque, currentMacroOpaque] = [named, opaque, macroOpaque];
    // A macro-opaque crate keeps every production-path file scanned; unlike an
    // opaque crate, it does not pull in test-target files.
    const pinned = (file) => targets.has(file) || currentNamed.has(file) || /(^|\/)src\/bin\//.test(file)
      || currentOpaque.has(crateOf(file)) || currentMacroOpaque.has(crateOf(file));
    const candidate = (file) => byPath(file) || currentNamed.has(file) || (file.endsWith('.rs') && currentOpaque.has(crateOf(file)));
    const keptMemo = new Map();
    const kept = (file) => candidate(file) && !testOnlyModule(file, read, pinned, keptMemo, rootsIn);
    const pathDeclared = pathDeclaredWith(kept);
    files = tree.filter((file) => candidate(file) && !testOnlyModule(file, read, pinned, memo, rootsIn, pathDeclared));
    const nextNamed = new Set();
    const nextOpaque = new Set();
    const nextMacroOpaque = new Set();
    for (const file of files) {
      if (!file.endsWith('.rs')) continue;
      // A macro that could declare a module makes its crate opaque (#480).
      if (mayDeclareModules(text(file), could, packageOf(crateOf(file)), useScope(file))) nextMacroOpaque.add(crateOf(file));
      if (!/\b(path|include)/.test(read(file))) continue;
      if (UNRESOLVED_PATH.test(text(file))) nextOpaque.add(crateOf(file));
      for (const target of pathTargets(file, text(file), crateFiles.get(crateOf(file)) ?? [])) nextNamed.add(target);
    }
    if (nextNamed.size === named.size && nextOpaque.size === opaque.size && nextMacroOpaque.size === macroOpaque.size) break;
    [named, opaque, macroOpaque] = [nextNamed, nextOpaque, nextMacroOpaque];
  }
  const hits = [];
  for (const file of files) {
    for (const hit of forbiddenNames(read(file), file)) hits.push({ file, ...hit });
  }
  return { files: files.length, hits };
}

function main() {
  const [echoRepository, root = process.cwd()] = process.argv.slice(2);
  if (echoRepository === undefined) throw new Error('usage: echo-no-text-intrinsic.mjs <echo repository> [jedit root]');
  const revisions = pinnedEchoRevisions(root);
  let failed = revisions.length === 0;
  for (const revision of revisions) {
    const { files, hits } = scanEchoRevision(echoRepository, revision);
    process.stdout.write(`echo ${revision}: ${files} production source files scanned, ${hits.length} text names\n`);
    for (const hit of hits) process.stdout.write(`  ${hit.file}:${hit.line} ${hit.name}: ${hit.text}\n`);
    if (files === 0 || hits.length > 0) failed = true;
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
