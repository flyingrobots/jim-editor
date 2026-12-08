import { createEchoWasmHost, type EchoWasmHost } from '../adapters/web/echo-wasm-host.js';
import type { EchoEditApi } from '../ports/echo-edit-api.js';
import { renderInspector } from './inspector.js';
import { mountJimBrowser, type JimBrowserStatus } from './mount-jim-browser.js';
import { createTutorial, TUTORIAL_STEPS, type Tutorial } from './tutorial.js';

const DEMO_FILE = '/workspace/welcome.rs';
const DEMO_ASSET = './welcome.rs';
const LOAD_FAILED = 'Could not load welcome.rs.';
const ECHO_GLUE = './echo/warp_wasm.js';
const ECHO_WASM = './echo/warp_wasm_bg.wasm';
const ECHO_BADGE = 'Echo';
const ECHO_TAGLINE = 'An editor with a memory.';
const ECHO_AUTHORITY = 'Echo · in-memory';
const ECHO_AUTHORITY_TITLE = 'Edits are admitted and committed by Echo running in your browser (in-memory; not persisted).';
const DRAWER_LABEL = 'Receipts';

interface EchoModule extends EchoEditApi {
  default(input: { module_or_path: string }): Promise<void>;
}

/** Loads Echo's WebAssembly edit host; undefined when it cannot run here, so the page stays a labelled preview. */
async function loadEcho(): Promise<EchoEditApi | undefined> {
  try {
    const module: EchoModule = await import(new URL(ECHO_GLUE, import.meta.url).href);
    await module.default({ module_or_path: new URL(ECHO_WASM, import.meta.url).href });
    return module;
  } catch {
    return undefined;
  }
}

function setText(id: string, text: string, title?: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  if (title !== undefined) el.title = title;
}

function showStatus(status: JimBrowserStatus): void {
  setText('st-mode', status.mode.toUpperCase());
  setText('st-pos', `Ln ${status.line}, Col ${status.column}`);
}

/** A tiny progress mark in the status bar; the instructions live in the document itself. */
function showTour(tutorial: Tutorial): void {
  const { index, done, step } = tutorial.state();
  setText('st-tour', done ? 'tour done' : `tour ${index + 1}/${TUTORIAL_STEPS.length}`, step?.instruction ?? '');
}

/** The receipts drawer: closed by default, toggled from the status bar, every value read from Echo. */
function createDrawer(echo: EchoWasmHost): { refresh(): void } {
  const stage = document.querySelector('.stage');
  const status = document.querySelector('.status');
  const drawer = document.createElement('section');
  drawer.className = 'drawer';
  drawer.id = 'inspector';
  drawer.hidden = true;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'toggle';
  toggle.textContent = DRAWER_LABEL;
  toggle.setAttribute('aria-controls', 'inspector');
  toggle.setAttribute('aria-expanded', 'false');
  const refresh = () => {
    if (!drawer.hidden) void renderInspector(drawer, echo.inspector);
  };
  toggle.addEventListener('click', () => {
    drawer.hidden = !drawer.hidden;
    toggle.setAttribute('aria-expanded', String(!drawer.hidden));
    refresh();
  });
  stage?.append(drawer);
  status?.append(toggle);
  return { refresh };
}

async function showAuthority(echo: EchoWasmHost): Promise<void> {
  const snapshot = await echo.inspector.snapshot();
  const tick = snapshot ? ` · tick ${snapshot.basis.worldlineTick}` : '';
  setText('st-auth', `${ECHO_AUTHORITY}${tick}`, ECHO_AUTHORITY_TITLE);
}

function showEchoChrome(echo: EchoWasmHost): void {
  setText('badge', ECHO_BADGE);
  setText('tagline', ECHO_TAGLINE);
  const tagline = document.getElementById('tagline');
  if (tagline) tagline.hidden = false;
  void showAuthority(echo);
}

function observeKeys(editor: HTMLElement, tutorial: Tutorial): void {
  editor.addEventListener(
    'keydown',
    (event) => {
      if (!event.metaKey) tutorial.observeKey(event.key);
    },
    true,
  );
}

async function start(): Promise<void> {
  const editor = document.getElementById('editor');
  if (!editor) return;
  const response = await fetch(DEMO_ASSET);
  if (!response.ok) {
    editor.textContent = LOAD_FAILED;
    return;
  }
  const source = await response.text();
  const tutorial = createTutorial(TUTORIAL_STEPS, source);
  tutorial.onAdvance(() => showTour(tutorial));
  const api = await loadEcho();
  const echo: EchoWasmHost | undefined = api && createEchoWasmHost(api, (_path, text) => onText(text));
  const drawer = echo && createDrawer(echo);
  const onText = (text: string) => {
    tutorial.observeText(text);
    if (!echo) return;
    void showAuthority(echo);
    drawer?.refresh();
  };
  const handle = mountJimBrowser(editor, {
    textHost: echo?.port,
    files: { [DEMO_FILE]: { content: source } },
    initialFile: DEMO_FILE,
    workingDirectory: '/workspace',
    onChange: (_path, text) => onText(text),
    onStatus: showStatus,
  });
  observeKeys(editor, tutorial);
  showTour(tutorial);
  if (echo) showEchoChrome(echo);
  editor.querySelector('canvas')?.focus();
  window.addEventListener('pagehide', () => handle.stop());
}

void start();
