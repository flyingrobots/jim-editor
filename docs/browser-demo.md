# Browser demo

`web-demo/index.html` and `src/web/demo.ts` are the static demo page: Jim's
browser host opens straight into `web-demo/camera.rs` (a small file copied from
Echo's `echo-scene-port` crate, Apache-2.0) with a modal-editing tutorial beside
it. `npm run build:site` assembles `dist/site` (the bundled entry, the page, the
Rust file and `.nojekyll`); it needs no `cargo`.

## What the page claims

Stage 1 runs on the TypeScript browser host described in
[ADR 0163](design/0163-browser-echo-host.md). Edits apply to a local preview
buffer in the tab; Echo does not admit or commit them yet. The page says so
next to the editor and makes no claim about Echo, receipts or causal history.
Undo, redo and history are not available in the browser, so the tutorial does
not teach them.

## Tutorial

`src/web/tutorial.ts` is pure logic. The page feeds it the keys pressed in the
editor, the buffer text the host reports and the save callback; each step
completes only when the real keystrokes and edit happened.

## Deployment

`.github/workflows/pages.yml` builds the site (`npm ci --ignore-scripts`,
`npm run build:site`) and publishes `dist/site` to GitHub Pages on a push to
`main` or a manual run. The Pages source is set to GitHub Actions in the
repository settings; the workflow does not change settings. Its token reads
repository contents, and only the `deploy` job also gets `pages: write` and
`id-token: write`. `spec/pages-workflow-hardening.spec.mjs` holds that line and
keeps every other workflow and job on the read-only rules of #533.

## Stage 2: Echo in the page

When the vendored Echo module loads, the page replaces the preview label with
"Edits are admitted and committed by Echo running in your browser (in-memory;
not persisted)." and shows a read-only inspector. Every value it shows comes
from Echo's result: the head basis, the receipts Echo committed (replay), and the
refusals Echo returned. Two buttons make Echo refuse on purpose: a proposal on an
older basis (`stale_basis`) and one on a basis Echo never saw (`unknown_basis`).
If the module cannot load, the page keeps the preview label and the TypeScript
preview buffer.

The module is `web-demo/vendor/echo/`, pinned by `manifest.json` (Echo commit,
build command, sha256 of the `.wasm` and the JS glue); `tests/web-demo-echo-vendor.spec.mjs`
checks the digests. It is a trusted-host demo build, not an app-safe package, with
an in-memory WAL: no durability or crash recovery. Basis values are objects
(`{digest, worldlineTick}`); the adapter always takes the next basis from Echo's
result and never reuses the one it sent.
