// Checks and receipt for the constellation job in ci.yml (the single proof that
// jim-editor, Echo, Edict and Bijou agree).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const MARKER = 'JEDIT_BOUNDED_READ_HOST_OK';
const COMMIT = /^[0-9a-f]{40}$/u;

/**
 * Requires every Bijou package jim-editor installs at top level to carry the
 * version that package has at the selected Bijou commit.
 */
export function checkBijouVersions({ bijouRepo, lockfile }) {
  const lock = JSON.parse(readFileSync(lockfile, 'utf8'));
  let matched = 0;
  for (const dir of readdirSync(path.join(bijouRepo, 'packages'))) {
    const manifest = JSON.parse(readFileSync(path.join(bijouRepo, 'packages', dir, 'package.json'), 'utf8'));
    const installed = lock.packages?.[`node_modules/${manifest.name}`]?.version;
    if (installed === undefined) continue;
    if (installed !== manifest.version) {
      throw new Error(`jim-editor installs ${manifest.name} ${installed}; the selected Bijou commit has ${manifest.version}.`);
    }
    matched += 1;
  }
  if (matched === 0) throw new Error('jim-editor installs no package from the selected Bijou commit.');
  return { matched };
}

/** Each bounded-read case line the chain printed: name, posture, digest and charge. */
export function boundedReadCases(log) {
  return log.split('\n').filter((line) => line.startsWith(`${MARKER} `));
}

export function buildReceipt({ log, commits, toolchain = {}, run = null }) {
  for (const [name, commit] of Object.entries(commits)) {
    if (!COMMIT.test(commit)) throw new Error(`${name} is not a full 40-hex commit: ${commit}`);
  }
  const boundedRead = boundedReadCases(log);
  if (boundedRead.length === 0) throw new Error('the log has no bounded-read case line');
  return {
    schema: 'jim.constellation-proof/v1',
    coordinates: commits,
    toolchain,
    proved: [
      'echo components promoted at the selected commit',
      'relock against the pinned echo and edict is a no-op',
      'installed bijou versions equal the selected bijou commit',
      'bounded read through echo tick_once',
    ],
    boundedRead,
    run,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'bijou') {
    const [bijouRepo, lockfile] = args;
    console.log(`jim-editor installs ${checkBijouVersions({ bijouRepo, lockfile }).matched} Bijou packages at the selected versions.`);
  } else if (command === 'receipt') {
    const [logPath, out] = args;
    const env = process.env;
    const receipt = buildReceipt({
      log: readFileSync(logPath, 'utf8'),
      commits: { jimEditor: env.JIM_EDITOR_COMMIT, echo: env.ECHO_COMMIT, edict: env.EDICT_COMMIT, bijou: env.BIJOU_COMMIT },
      toolchain: { node: env.NODE_VERSION, rust: env.RUST_TOOLCHAIN },
      run: env.RUN_URL ?? null,
    });
    (await import('node:fs')).writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`);
  } else {
    console.error('usage: constellation.mjs bijou BIJOU_REPO LOCKFILE | receipt LOG OUT');
    process.exit(2);
  }
}
