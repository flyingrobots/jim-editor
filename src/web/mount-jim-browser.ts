import { type Surface } from '@flyingrobots/bijou';
import { type Cmd, type KeyMsg } from '@flyingrobots/bijou-tui';
import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { createJimBrowserRuntime } from './jim-browser-runtime.js';

type WorkspaceRuntimeMsg = Parameters<ReturnType<typeof createWorkspaceRuntime>['update']>[0];

type WebCmdCapabilities = Parameters<Cmd<WorkspaceRuntimeMsg>>[1];
import { CELL_H, CELL_W, renderSurfaceToCanvas } from './canvas-presenter.js';
import { createWebFileSystem, type WebStorageLike } from '../adapters/web/web-filesystem.js';
import { createWebWorkspaceDependencies } from './web-workspace-deps.js';
import type { EchoReceiptLoggedHost } from '../adapters/echo-receipt-log-host.js';
import type { PlatformLinkOpenerPort } from '../ports/platform-link-opener.js';

export interface MountJimBrowserOptions {
  readonly files: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>;
  readonly initialFile?: string;
  readonly workingDirectory?: string;
  readonly storage?: WebStorageLike;
  readonly onChange?: (filePath: string, content: string) => void;
  readonly onSave?: (filePath: string, content: string) => void;
  /** Called after each paint with the editor's mode and one-based cursor position. */
  readonly onStatus?: (status: JimBrowserStatus) => void;
  /** An Echo host behind a receipt log; without it Jim is a local preview. */
  readonly echoAuthority?: EchoReceiptLoggedHost;
  /** Defaults to opening a new tab with `window.open`. */
  readonly linkOpener?: PlatformLinkOpenerPort;
}

const browserLinkOpener: PlatformLinkOpenerPort = {
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

export interface JimBrowserStatus {
  readonly mode: string;
  readonly line: number;
  readonly column: number;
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

function mapDomKey(event: KeyboardEvent): KeyMsg {
  const mapped = KEY_MAP[event.key];
  const key = mapped ?? (event.key.length === 1 ? event.key : event.key.toLowerCase());
  return { type: 'key', key, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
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
  // Jim draws its own focus edge; the browser's outline would box the canvas.
  canvas.style.outline = 'none';
  container.replaceChildren(canvas);
  return canvas;
}

function isSurfaceView(view: ReturnType<ReturnType<typeof createWorkspaceRuntime>['view']>): view is Surface {
  return typeof view === 'object' && view !== null && 'width' in view && 'height' in view && 'get' in view;
}

function createRuntimeDriver(
  runtime: ReturnType<typeof createWorkspaceRuntime>,
  canvas: HTMLCanvasElement,
  onStatus?: (status: JimBrowserStatus) => void,
) {
  let [model, cmds] = runtime.init();
  let stopped = false;
  const pulse = createPulseController(() => stopped);
  const paint = () => {
    if (stopped) return;
    const view = runtime.view(model);
    if (isSurfaceView(view)) renderSurfaceToCanvas(view, canvas);
    const editor = model.editor;
    if (editor) onStatus?.({ mode: editor.mode, line: editor.cursorRow + 1, column: editor.cursorCol + 1 });
  };
  const dispatch = (msg: WorkspaceRuntimeMsg) => {
    if (stopped) return;
    const [nextModel, nextCmds] = runtime.update(msg, model);
    const changed = nextModel !== model;
    model = nextModel;
    if (changed) paint();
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
    stop() {
      stopped = true;
      pulse.dispose();
    },
  };
}

// Layout size, not the transformed bounding rectangle: a scaled or rotated
// container keeps the grid its layout box can hold.
function gridSize(container: HTMLElement): { columns: number; rows: number } {
  return {
    columns: Math.max(40, Math.floor((container.clientWidth || 640) / CELL_W)),
    rows: Math.max(16, Math.floor((container.clientHeight || 440) / CELL_H)),
  };
}

function observeGrid(
  container: HTMLElement,
  initial: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
): ResizeObserver | undefined {
  if (typeof ResizeObserver === 'undefined') return undefined;
  let last = initial;
  const observer = new ResizeObserver(() => {
    const next = gridSize(container);
    if (next.columns === last.columns && next.rows === last.rows) return;
    last = next;
    dispatch({ type: 'resize', columns: next.columns, rows: next.rows });
  });
  observer.observe(container);
  return observer;
}

export function mountJimBrowser(container: HTMLElement, options: MountJimBrowserOptions): JimBrowserHandle {
  const fsBundle = createWebFileSystem(options.files, { storage: options.storage, onSave: options.onSave });
  const grid = gridSize(container);
  const canvas = createCanvasElement(container);
  const deps = createWebWorkspaceDependencies({
    fsBundle,
    initialColumns: grid.columns,
    initialRows: grid.rows,
    initialWorkingDirectory: options.workingDirectory ?? '/workspace',
    onBufferChanged: (path, text) => {
      if (path) options.onChange?.(path, text);
    },
    linkOpener: options.linkOpener ?? browserLinkOpener,
    ...(options.echoAuthority === undefined ? {} : { echoAuthority: options.echoAuthority }),
  });
  const driver = createRuntimeDriver(createJimBrowserRuntime(deps, { fsBundle, initialFile: options.initialFile }), canvas, options.onStatus);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey) return;
    event.preventDefault();
    driver.dispatch(mapDomKey(event));
  };
  canvas.addEventListener('keydown', onKeyDown);
  const observer = observeGrid(container, grid, driver.dispatch);
  return {
    setFile(filePath, content, fileOpts) {
      fsBundle.setFile(filePath, content, fileOpts);
      driver.paint();
    },
    getFile: (filePath) => fsBundle.getFile(filePath)?.content,
    paint: driver.paint,
    stop() {
      driver.stop();
      observer?.disconnect();
      canvas.removeEventListener('keydown', onKeyDown);
    },
  };
}
