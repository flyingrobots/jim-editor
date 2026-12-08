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
