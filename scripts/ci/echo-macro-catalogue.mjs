// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The macro catalogue for the Echo no-text-intrinsic gate (#480): which
// external macros, at which locked versions, cannot declare a module.
import { readFileSync } from 'node:fs';

export const MACRO_CATALOGUE = JSON.parse(readFileSync(new URL('./echo-macro-catalogue.json', import.meta.url), 'utf8'));

// True when `text` imports `name` from `krate` by name or glob.
function imports(text, krate, name) {
  return new RegExp(`\\buse\\s+(?:::)?${krate}::[^;]*(?:\\b${name}\\b|\\*)`).test(text);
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
 * The path roots that name another crate: every package in Echo's `lock`
 * and every dependency key (a rename) in the `manifests` texts, with `-` as
 * `_`, minus the `workspace` packages. Any other root is a module (#489).
 */
export function crateNames(lock, manifests, workspace) {
  const names = new Set([...lock.matchAll(/^name = "([^"]+)"/gm)].map((match) => match[1]));
  for (const manifest of manifests) {
    let dependencies = false;
    for (const line of (manifest ?? '').split('\n')) {
      const table = /^\s*\[[^\]]*dependencies\.([A-Za-z0-9_-]+)\]/.exec(line);
      if (table !== null) names.add(table[1]);
      const header = /^\s*\[([^\]]+)\]/.exec(line);
      if (header !== null) { dependencies = /dependencies$/.test(header[1].trim()); continue; }
      const key = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
      if (dependencies && key !== null) names.add(key[1]);
    }
  }
  return new Set([...names].map((name) => name.replace(/-/g, '_')).filter((name) => !workspace.has(name)));
}
