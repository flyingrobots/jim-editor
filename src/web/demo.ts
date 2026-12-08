import { mountJimBrowser } from './mount-jim-browser.js';

const DEMO_FILE = '/workspace/welcome.rs';
const DEMO_ASSET = './welcome.rs';
const LOAD_FAILED = 'Could not load welcome.rs.';

/** The page only hosts Jim's canvas: no chrome, status or links of its own. */
async function start(): Promise<void> {
  const editor = document.getElementById('editor');
  if (!editor) return;
  const response = await fetch(DEMO_ASSET);
  if (!response.ok) {
    editor.textContent = LOAD_FAILED;
    return;
  }
  const source = await response.text();
  const handle = mountJimBrowser(editor, {
    files: { [DEMO_FILE]: { content: source } },
    initialFile: DEMO_FILE,
    workingDirectory: '/workspace',
  });
  editor.querySelector('canvas')?.focus();
  window.addEventListener('pagehide', () => handle.stop());
}

void start();
