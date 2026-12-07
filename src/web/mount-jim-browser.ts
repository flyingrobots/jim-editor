import { type Cell, type Surface } from '@flyingrobots/bijou';
import { type Cmd, type KeyMsg } from '@flyingrobots/bijou-tui';
import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { EditorModes } from '../app/workspace/editor/mode.js';

type WorkspaceRuntimeMsg = Parameters<ReturnType<typeof createWorkspaceRuntime>['update']>[0];

type WebCmdCapabilities = Parameters<Cmd<WorkspaceRuntimeMsg>>[1];
import { createWebFileSystem, type WebStorageLike } from '../adapters/web/web-filesystem.js';
import { createWebWorkspaceDependencies } from './web-workspace-deps.js';

export interface MountJimBrowserOptions {
  readonly files: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>;
  readonly initialFile?: string;
  readonly workingDirectory?: string;
  readonly storage?: WebStorageLike;
  readonly onChange?: (filePath: string, content: string) => void;
  readonly onSave?: (filePath: string, content: string) => void;
}

export interface JimBrowserFileOptions {
  readonly readOnly?: boolean;
}

export interface JimBrowserHandle {
  setFile(filePath: string, content: string, options?: JimBrowserFileOptions): void;
  getFile(filePath: string): string | undefined;
  paint(): void;
  stop(): void;
}

const CELL_W = 8.4;
const CELL_H = 17;

const KEY_MAP: Readonly<Record<string, string>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'enter',
  Escape: 'escape',
  Backspace: 'backspace',
  Delete: 'delete',
  Tab: 'tab',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
};

function toCssColor(color: Cell['fg'], fallback?: string): string | undefined {
  if (typeof color === 'string') return color;
  if (color && typeof color === 'object' && 'hex' in color) {
    return String(color.hex);
  }
  return fallback;
}

function drawSurfaceCell(ctx: CanvasRenderingContext2D, cell: Cell, col: number, row: number): void {
  const x = col * CELL_W;
  const y = row * CELL_H;
  const bg = toCssColor(cell.bg);
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, CELL_W + 0.5, CELL_H + 0.5);
  }
  if (!cell.empty && cell.char && cell.char !== ' ') {
    ctx.fillStyle = toCssColor(cell.fg, '#e2e8f0') ?? '#e2e8f0';
    ctx.fillText(cell.char, x, y + 2);
  }
}

function sizeCanvasToSurface(canvas: HTMLCanvasElement, surface: Surface, dpr: number): void {
  const targetW = Math.max(1, Math.floor(surface.width * CELL_W * dpr));
  const targetH = Math.max(1, Math.floor(surface.height * CELL_H * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
}

function renderSurfaceToCanvas(surface: Surface, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  sizeCanvasToSurface(canvas, surface, dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#070a12';
  ctx.fillRect(0, 0, surface.width * CELL_W, surface.height * CELL_H);
  ctx.textBaseline = 'top';
  ctx.font = '13px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
  for (let row = 0; row < surface.height; row += 1) {
    for (let col = 0; col < surface.width; col += 1) {
      drawSurfaceCell(ctx, surface.get(col, row), col, row);
    }
  }
}

const SPACE_DOM_KEY = ' ';
const SPACE_KEY_NAME = 'space';
const ASCII_LETTER = /^[A-Za-z]$/;
const IME_PROCESS_KEY_CODE = 229;

/**
 * Native bindings name a letter by its lowercase key plus `shift`; the browser
 * reports the produced character. Map to the native representation.
 */
export function mapDomKey(event: KeyboardEvent): KeyMsg {
  const mapped = KEY_MAP[event.key];
  if (mapped !== undefined) {
    return { type: 'key', key: mapped, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
  }
  if (event.key === SPACE_DOM_KEY) {
    return { type: 'key', key: SPACE_KEY_NAME, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
  }
  if (ASCII_LETTER.test(event.key)) {
    const lower = event.key.toLowerCase();
    return {
      type: 'key',
      key: lower,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey || event.key !== lower,
    };
  }
  const key = event.key.length === 1 ? event.key : event.key.toLowerCase();
  return { type: 'key', key, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
}

function isCompositionKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}

function createImeInput(): HTMLTextAreaElement {
  const input = document.createElement('textarea');
  input.setAttribute('aria-label', 'Jim editor input');
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  Object.assign(input.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '1px',
    height: '1px',
    opacity: '0',
    border: '0',
    padding: '0',
    resize: 'none',
    overflow: 'hidden',
  });
  return input;
}

function createPulseController(isStopped: () => boolean) {
  const listeners = new Set<(dt: number) => void>();
  let rafId = 0;
  let lastFrameMs = performance.now();

  const step = (now: number) => {
    if (isStopped()) return;
    const dt = Math.min(0.1, Math.max(0, (now - lastFrameMs) / 1000));
    lastFrameMs = now;
    for (const listener of listeners) listener(dt);
    rafId = listeners.size > 0 ? window.requestAnimationFrame(step) : 0;
  };

  const capabilities: WebCmdCapabilities = {
    onPulse(cb) {
      listeners.add(cb);
      if (!rafId && !isStopped()) {
        lastFrameMs = performance.now();
        rafId = window.requestAnimationFrame(step);
      }
      return { dispose: () => listeners.delete(cb) };
    },
    sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
  };

  return {
    capabilities,
    dispose() {
      listeners.clear();
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}

function createCanvasElement(container: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.tabIndex = 0;
  container.replaceChildren(canvas);
  return canvas;
}

function isSurfaceView(view: ReturnType<ReturnType<typeof createWorkspaceRuntime>['view']>): view is Surface {
  return typeof view === 'object' && view !== null && 'width' in view && 'height' in view && 'get' in view;
}

function createRuntimeDriver(
  runtime: ReturnType<typeof createWorkspaceRuntime>,
  canvas: HTMLCanvasElement,
) {
  let [model, cmds] = runtime.init();
  let stopped = false;
  const pulse = createPulseController(() => stopped);
  const paint = () => {
    if (stopped) return;
    const view = runtime.view(model);
    if (isSurfaceView(view)) renderSurfaceToCanvas(view, canvas);
  };
  const dispatch = (msg: WorkspaceRuntimeMsg) => {
    if (stopped) return;
    const [nextModel, nextCmds] = runtime.update(msg, model);
    model = nextModel;
    paint();
    runCmds(nextCmds);
  };
  const runCmds = (cmdList: readonly Cmd<WorkspaceRuntimeMsg>[]) => {
    for (const cmd of cmdList) {
      void Promise.resolve(cmd(dispatch, pulse.capabilities)).then((out) => {
        if (typeof out === 'object' && out !== null && 'type' in out) dispatch(out);
      });
    }
  };
  paint();
  runCmds(cmds);
  return {
    paint,
    dispatch,
    acceptsText: () => model.editor?.mode === EditorModes.Insert,
    stop() {
      stopped = true;
      pulse.dispose();
    },
  };
}

interface InputDriver {
  dispatch(msg: WorkspaceRuntimeMsg): void;
  /** True when committed text may be inserted: the editor is in insert mode. */
  acceptsText(): boolean;
}

function listen<K extends keyof HTMLElementEventMap>(
  target: HTMLElement,
  type: K,
  handler: (event: HTMLElementEventMap[K]) => void,
): () => void {
  target.addEventListener(type, handler);
  return () => target.removeEventListener(type, handler);
}

const COMMITTED_KEY_NAMES: Readonly<Record<string, string>> = { [SPACE_DOM_KEY]: SPACE_KEY_NAME, '\n': 'enter' };

function committedTextKey(char: string): string {
  return COMMITTED_KEY_NAMES[char] ?? char;
}

/** Tracks one IME composition and delivers its committed text, one character at a time. */
function createCompositionDelivery(input: HTMLTextAreaElement, driver: InputDriver) {
  let composing = false;
  let stopped = false;
  let delivery: Promise<void> = Promise.resolve();
  const deliver = async (chars: readonly string[]) => {
    for (const char of chars) {
      // Committed text is text, never commands: outside insert mode it is dropped.
      if (stopped || !driver.acceptsText()) return;
      driver.dispatch({ type: 'key', key: committedTextKey(char), ctrl: false, alt: false, shift: false });
      // The browser host settles an edit in promise callbacks; one macrotask lets it land.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  };
  return {
    isComposing: () => composing,
    start: () => {
      composing = true;
    },
    end: (event: CompositionEvent) => {
      composing = false;
      const chars = Array.from(event.data ?? input.value);
      input.value = '';
      delivery = delivery.then(() => deliver(chars));
    },
    clearIfIdle: () => {
      if (!composing) input.value = '';
    },
    stop: () => {
      stopped = true;
    },
  };
}

/**
 * Wires keyboard and IME input to the runtime through a hidden textarea.
 * Returns the function that removes every listener.
 */
function attachBrowserInput(container: HTMLElement, canvas: HTMLCanvasElement, driver: InputDriver): () => void {
  const input = createImeInput();
  container.append(input);
  const composition = createCompositionDelivery(input, driver);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey) return;
    // A key while an IME composes confirms or edits the composition; it is not a command.
    if (composition.isComposing() || isCompositionKey(event)) return;
    event.preventDefault();
    driver.dispatch(mapDomKey(event));
  };
  const forwardFocus = () => input.focus();
  const detach = [
    listen(canvas, 'keydown', onKeyDown),
    listen(canvas, 'focus', forwardFocus),
    listen(canvas, 'mousedown', forwardFocus),
    listen(input, 'keydown', onKeyDown),
    listen(input, 'compositionstart', composition.start),
    listen(input, 'compositionend', composition.end),
    listen(input, 'input', composition.clearIfIdle),
  ];
  return () => {
    composition.stop();
    for (const remove of detach) remove();
  };
}

export function mountJimBrowser(container: HTMLElement, options: MountJimBrowserOptions): JimBrowserHandle {
  const fsBundle = createWebFileSystem(options.files, { storage: options.storage, onSave: options.onSave });
  const rect = container.getBoundingClientRect();
  const canvas = createCanvasElement(container);
  const deps = createWebWorkspaceDependencies({
    fsBundle,
    initialColumns: Math.max(40, Math.floor((rect.width || 640) / CELL_W)),
    initialRows: Math.max(16, Math.floor((rect.height || 440) / CELL_H)),
    initialWorkingDirectory: options.workingDirectory ?? '/workspace',
    onBufferChanged: (path, text) => {
      if (path) options.onChange?.(path, text);
    },
  });
  const driver = createRuntimeDriver(createWorkspaceRuntime(deps), canvas);
  const detachInput = attachBrowserInput(container, canvas, driver);
  return {
    setFile(filePath, content, fileOpts) {
      fsBundle.setFile(filePath, content, fileOpts);
      driver.paint();
    },
    getFile: (filePath) => fsBundle.getFile(filePath)?.content,
    paint: driver.paint,
    stop() {
      driver.stop();
      detachInput();
    },
  };
}
