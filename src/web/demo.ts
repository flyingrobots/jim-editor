import { mountJimBrowser } from './mount-jim-browser.js';
import { createTutorial, TUTORIAL_STEPS } from './tutorial.js';

const DEMO_FILE = '/workspace/camera.rs';
const DEMO_ASSET = './camera.rs';
const LOAD_FAILED = 'Could not load the demo file.';

function required(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element;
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
  tutorial.onAdvance(() => renderPanel(tutorial, panel));
  const handle = mountJimBrowser(editor, {
    files: { [DEMO_FILE]: { content: source } },
    initialFile: DEMO_FILE,
    workingDirectory: '/workspace',
    onChange: (_path, text) => tutorial.observeText(text),
    onSave: () => tutorial.observeSave(),
  });
  editor.addEventListener(
    'keydown',
    (event) => {
      if (!event.metaKey) tutorial.observeKey(event.key);
    },
    true,
  );
  renderPanel(tutorial, panel);
  editor.querySelector('canvas')?.focus();
  window.addEventListener('pagehide', () => handle.stop());
}

void start();
