import { createEchoWasmHost, type EchoWasmHost } from '../adapters/web/echo-wasm-host.js';
import type { EchoEditApi } from '../ports/echo-edit-api.js';
import { renderInspector } from './inspector.js';
import { mountJimBrowser } from './mount-jim-browser.js';
import { createTutorial, TUTORIAL_STEPS } from './tutorial.js';

const DEMO_FILE = '/workspace/camera.rs';
const DEMO_ASSET = './camera.rs';
const LOAD_FAILED = 'Could not load the demo file.';
const ECHO_GLUE = './echo/warp_wasm.js';
const ECHO_WASM = './echo/warp_wasm_bg.wasm';
const ECHO_LABEL = 'Edits are admitted and committed by Echo running in your browser (in-memory; not persisted).';

interface EchoModule extends EchoEditApi {
  default(input: { module_or_path: string }): Promise<void>;
}

/** Loads Echo's WebAssembly edit host; undefined when it cannot run here, so the page keeps its preview label. */
async function loadEcho(): Promise<EchoEditApi | undefined> {
  try {
    const module: EchoModule = await import(new URL(ECHO_GLUE, import.meta.url).href);
    await module.default({ module_or_path: new URL(ECHO_WASM, import.meta.url).href });
    return module;
  } catch {
    return undefined;
  }
}

function required(id: string): HTMLElement {
  return document.getElementById(id) ?? document.body.appendChild(document.createElement('div'));
}

function renderPanel(tutorial: ReturnType<typeof createTutorial>, panel: HTMLElement): void {
  const { index, done, step } = tutorial.state();
  panel.replaceChildren();
  const progress = document.createElement('p');
  progress.className = 'progress';
  progress.textContent = done ? 'Tutorial complete' : `Step ${index + 1} of ${TUTORIAL_STEPS.length}`;
  panel.append(progress);
  const heading = document.createElement('h2');
  heading.textContent = step ? step.title : 'You know the basics';
  const body = document.createElement('p');
  body.textContent = step
    ? step.instruction
    : 'Keep editing, or reset the tutorial to run it again. Edits stay in this tab.';
  panel.append(heading, body);
  const controls = document.createElement('div');
  controls.className = 'controls';
  if (step) controls.append(button('Skip step', () => { tutorial.skip(); renderPanel(tutorial, panel); }));
  controls.append(button('Restart', () => { tutorial.reset(); renderPanel(tutorial, panel); }));
  panel.append(controls);
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

function showEcho(echo: EchoWasmHost, inspector: HTMLElement): void {
  const label = document.getElementById('mode-label');
  if (label) label.textContent = ECHO_LABEL;
  inspector.hidden = false;
  void renderInspector(inspector, echo.inspector);
}

async function start(): Promise<void> {
  const editor = required('editor');
  const panel = required('tutorial');
  const response = await fetch(DEMO_ASSET);
  if (!response.ok) {
    editor.textContent = LOAD_FAILED;
    return;
  }
  const source = await response.text();
  const tutorial = createTutorial(TUTORIAL_STEPS, source);
  const inspector = document.getElementById('inspector');
  const onText = (text: string) => {
    tutorial.observeText(text);
    if (echo && inspector) void renderInspector(inspector, echo.inspector);
  };
  tutorial.onAdvance(() => renderPanel(tutorial, panel));
  const api = await loadEcho();
  const echo: EchoWasmHost | undefined = api && createEchoWasmHost(api, (_path, text) => onText(text));
  const handle = mountJimBrowser(editor, {
    textHost: echo?.port,
    files: { [DEMO_FILE]: { content: source } },
    initialFile: DEMO_FILE,
    workingDirectory: '/workspace',
    onChange: (_path, text) => onText(text),
  });
  editor.addEventListener(
    'keydown',
    (event) => {
      if (!event.metaKey) tutorial.observeKey(event.key);
    },
    true,
  );
  renderPanel(tutorial, panel);
  if (echo && inspector) showEcho(echo, inspector);
  editor.querySelector('canvas')?.focus();
  window.addEventListener('pagehide', () => handle.stop());
}

void start();
