# Browser demo

The Pages site is Jim itself. `web-demo/index.html` is a bare full-viewport
canvas host and `src/web/demo.ts` mounts Jim's browser host in it. The page has
no top bar, status bar, links, badge or focus frame of its own: everything on
screen is drawn by Jim, so the native terminal and the page show the same
features. `npm run build:site` assembles `dist/site` (the bundled entry and its lazy
chunks, the page, `welcome.rs`, the pinned `wasm/` files and `.nojekyll`); it needs no `cargo`.

## What Jim shows, native and web

- **The status line.** Jim's footer carries `jim.`, the authority badge
  (`Preview`, or `Echo` with an Echo host), `Ln x, Col y`, `UTF-8`, the language
  and the authority state: `local` with no host, or `echo · tick N` with one,
  where `N` is the worldline tick of the host's last reading.
- **Commands.** `:about` lists the links, the stage and, only with Echo behind
  the editor, the tagline. `:docs` and `:github` show their URL in the inline
  panel and, where the platform can open a link, open it: the browser uses
  `window.open`, the terminal only shows the URL. `:receipts` lists each applied
  receipt (receipt id and admitted tick id; an edit, a checkpoint, or an open that
  returns one) and each refusal code the Echo host returned, including refused
  reads and the two probes, newest first. `:try-stale` and `:try-unknown` ask Echo to read at an
  old head and at a head never held, and show the refusal as the host returns
  it. Every value comes from the host's own outcome. With no Echo host these
  commands say so instead of inventing an answer.

## The document is the tutorial

The editor opens on `web-demo/welcome.rs`, a small editable file whose comments
are the tour: `j`, `w`, `}`, `gg`, `dw`, `i` then Esc, and the commands above.
`src/web/tutorial.ts` is pure logic that checks each step against the keys
pressed and the text the host reports; the page no longer shows it, since the
page draws nothing of its own. Undo, redo and history are not available in the
browser, so the tour does not teach them.

## What the page claims

Stage 1 runs on the TypeScript browser host described in
[ADR 0163](design/0163-browser-echo-host.md). Edits apply to a local preview
buffer in the tab; Echo does not admit or commit them yet. Jim's footer says
`local` and the badge says `Preview`, and `:about` states the stage; with no Echo
host it makes no claim about Echo, receipts, causal history or memory. A host
behind `withEchoReceiptLog` (the native `jedit-echo-host` already, and the web
Echo host once it lands) turns the badge to `Echo` and enables the receipt and
probe commands.

## Syntax highlighting

The browser host highlights Rust through the same `SourceHighlighter` port the
native editor uses. `src/adapters/web/web-rust-highlighter.ts` loads
`web-tree-sitter` and the Rust grammar only when a `.rs` file is first
highlighted, so the page draws plain text first and colours it once the parser
is ready. A failed load leaves plain text and a notice; it never stops the
editor. The classifier's classes map to roles through the table shared with the
native Graft adapter (`src/adapters/syntax-class-roles.ts`). The two `.wasm`
files are copied to `wasm/` in the site and pinned by SHA-256 in
`web-demo/highlight-wasm.json`; `npm run build:site` fails if an installed
package no longer matches.

## Theme

The page sets one background colour, matching the canvas. The editor canvas is
drawn by Jim's presenter in its own graphite palette in both modes, so a
full-viewport canvas editor has no component surface to build from.

## Deployment

`.github/workflows/pages.yml` builds the site (`npm ci --ignore-scripts`,
`npm run build:site`) and publishes `dist/site` to GitHub Pages on a push to
`main` or a manual run. The Pages source is set to GitHub Actions in the
repository settings; the workflow does not change settings. Its token reads
repository contents, and only the `deploy` job also gets `pages: write` and
`id-token: write`. `spec/pages-workflow-hardening.spec.mjs` holds that line and
keeps every other workflow and job on the read-only rules of #533, except the changelog ledger's `record` job (`contents: write`, jim-editor#665).
