import { mountJimBrowser, type JimBrowserStatus } from './mount-jim-browser.js';
import { createTutorial, TUTORIAL_STEPS, type Tutorial } from './tutorial.js';

const DEMO_FILE = '/workspace/welcome.rs';
const DEMO_ASSET = './welcome.rs';
const LOAD_FAILED = 'Could not load welcome.rs.';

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
  const handle = mountJimBrowser(editor, {
    files: { [DEMO_FILE]: { content: source } },
    initialFile: DEMO_FILE,
    workingDirectory: '/workspace',
    onChange: (_path, text) => tutorial.observeText(text),
    onStatus: showStatus,
  });
  editor.addEventListener(
    'keydown',
    (event) => {
      if (!event.metaKey) tutorial.observeKey(event.key);
    },
    true,
  );
  showTour(tutorial);
  editor.querySelector('canvas')?.focus();
  window.addEventListener('pagehide', () => handle.stop());
}

void start();
