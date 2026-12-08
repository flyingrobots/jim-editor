# Browser demo

The Pages site is Jim itself. `web-demo/index.html` and `src/web/demo.ts` mount
Jim's browser host across the viewport with a thin top bar (the `jim.` wordmark,
a stage badge, `Docs` and `GitHub`) and a thin status bar (mode, `Ln x, Col y`,
`UTF-8`, `Rust` and the authority state). `npm run build:site` assembles
`dist/site` (the bundled entry, the page, `welcome.rs` and `.nojekyll`); it needs
no `cargo`.

## The document is the tutorial

The editor opens on `web-demo/welcome.rs`, a small editable file whose comments
are the tour: `j`, `w`, `}`, `gg`, `dw`, and `i` then Esc. `src/web/tutorial.ts` is
pure logic that checks each step against the keys pressed and the text the host
reports; its only trace on the page is a small `tour n/6` mark in the status bar.
Undo, redo and history are not available in the browser, so the tour does not
teach them.

## What the page claims

Stage 1 runs on the TypeScript browser host described in
[ADR 0163](design/0163-browser-echo-host.md). Edits apply to a local preview
buffer in the tab; Echo does not admit or commit them yet. The status bar says
`Local preview` and the badge says `Preview`; the status item's tooltip holds the
full sentence. The page makes no claim about Echo, receipts, causal history or
memory.

## Theme

The page defines shadcn-named theme tokens with light and dark modes; every text
pair is at least 4.5:1 (checked by `tests/web-demo-tutorial.spec.mjs`). The page is
static HTML and CSS, not shadcn components, because a full-viewport canvas editor
has no component surface to build from. The editor canvas itself is drawn by Jim's
presenter in its own graphite palette in both modes.

## Deployment

`.github/workflows/pages.yml` builds the site (`npm ci --ignore-scripts`,
`npm run build:site`) and publishes `dist/site` to GitHub Pages on a push to
`main` or a manual run. The Pages source is set to GitHub Actions in the
repository settings; the workflow does not change settings. Its token reads
repository contents, and only the `deploy` job also gets `pages: write` and
`id-token: write`. `spec/pages-workflow-hardening.spec.mjs` holds that line and
keeps every other workflow and job on the read-only rules of #533.

## Stage 2: Echo in the page

When the vendored Echo module loads, the badge reads `Echo`, the status bar's
authority item reads `Echo · in-memory` with the latest tick (read from Echo), and
the top bar shows "An editor with a memory." (only here: stage 1 never shows it).
A `Receipts` button in the status bar opens a slim drawer, closed by default.
Every value in it comes from Echo's results: the head basis, the receipts Echo
committed (replay), and the refusals Echo returned. Two buttons make Echo refuse
on purpose: a proposal on an older basis (`stale_basis`) and one on a basis Echo
never saw (`unknown_basis`). If the module cannot load, the page stays the stage 1
labelled preview with the TypeScript preview buffer.

The module is `web-demo/vendor/echo/`, pinned by `manifest.json` (Echo commit,
build command, sha256 of the `.wasm` and the JS glue); `tests/web-demo-echo-vendor.spec.mjs`
checks the digests. It is a trusted-host demo build, not an app-safe package, with
an in-memory WAL: no durability or crash recovery. Basis values are objects
(`{digest, worldlineTick}`); the adapter always takes the next basis from Echo's
result and never reuses the one it sent.
