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
