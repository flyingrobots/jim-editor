import { LeaderKey } from '../domain/leader-key.js';
import { FILEPATH_STYLE, type FilepathStyle } from '../ports/filepath-style.js';
import { FOOTER_LAYOUT, type FooterLayout, type FooterPreferencesPort } from '../ports/footer-preferences.js';
import { GRAFT_DIAGNOSTIC_STATUS, type GraftDiagnosticsPort } from '../ports/graft-diagnostics.js';
import {
  GraftProjectionPostures,
  GraftProjectionSlotStates,
  GraftProjectionSources,
  type GraftSessionPort,
} from '../ports/graft-session.js';
import type { PreviewHighlighter, SourceHighlighter } from '../ports/source-highlighter.js';
import { createWorkspaceProductionTextSession } from '../adapters/workspace-production-text-session.js';
import {
  createStartupFileDrawerAnimationCmd,
  createWorkspaceDrawerAnimationCmd,
  createWorkspaceNotificationTickCmd,
  createWorkspaceTimeTickCmd,
} from '../adapters/workspace-animation-commands.js';
import { BijouI18nAdapter } from '../adapters/bijou-i18n-adapter.js';
import { resolveInitialJeditTheme } from '../ui/jedit-themes.js';
import type { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { createWebRustHighlighter, type WebRustHighlighterAssets } from '../adapters/web/web-rust-highlighter.js';
import { createWebEchoHost } from '../adapters/web/web-echo-host.js';
import type { WebFileSystemBundle } from '../adapters/web/web-filesystem.js';
import type { EchoReceiptLoggedHost } from '../adapters/echo-receipt-log-host.js';
import type { PlatformLinkOpenerPort } from '../ports/platform-link-opener.js';

export type WebWorkspaceRuntimeDependencies = Parameters<typeof createWorkspaceRuntime>[0];

export interface WebWorkspaceDependenciesOptions {
  readonly fsBundle: WebFileSystemBundle;
  readonly initialColumns: number;
  readonly initialRows: number;
  readonly initialWorkingDirectory: string;
  readonly onBufferChanged?: (projectionPath: string | null, text: string) => void;
  /**
   * An Echo host behind a receipt log. Without one the page edits a local
   * preview buffer and Jim reports `local`; with one, Jim is Echo-backed. The
   * supplied host reports its own changes, so `onBufferChanged` is not wired to it.
   */
  readonly echoAuthority?: EchoReceiptLoggedHost;
  readonly linkOpener?: PlatformLinkOpenerPort;
  /** Where the Rust parser's WebAssembly lives. Defaults to `./wasm/` beside the page. */
  readonly highlighterAssets?: WebRustHighlighterAssets;
}

function createWebFooterPreferences(): FooterPreferencesPort {
  let layout: FooterLayout = FOOTER_LAYOUT.Focused;
  let filepathStyle: FilepathStyle = FILEPATH_STYLE.GitRoot;
  return {
    loadLayout: () => layout,
    saveLayout: (next) => {
      layout = next;
      return { ok: true };
    },
    loadFilepaths: () => filepathStyle,
    saveFilepaths: (next) => {
      filepathStyle = next;
      return { ok: true };
    },
  };
}

function createWebGraftAdapters(): {
  readonly graftDiagnostics: GraftDiagnosticsPort;
  readonly graftSession: GraftSessionPort;
} {
  return {
    graftDiagnostics: {
      loadDiagnostics: async () => ({
        title: 'Web Runtime',
        summary: 'Running in browser via @flyingrobots/bijou-web',
        rows: [{ label: 'Echo Host', value: 'in-memory TS', status: GRAFT_DIAGNOSTIC_STATUS.Ok }],
      }),
      failedDiagnostics: (req) => ({ title: 'Web Runtime', summary: req.message, rows: [] }),
    },
    graftSession: {
      loadGraftInfo: async (req) => ({
        path: req.filePath,
        relativePath: req.filePath,
        dirty: req.dirty,
        projectionSource: GraftProjectionSources.LiveBuffer,
        projectionPosture: GraftProjectionPostures.Current,
        outlineItems: [],
        changeLines: [],
        edictCoreProjection: { state: GraftProjectionSlotStates.NotRequested, summaryLines: [] },
        echoTargetIrProjection: { state: GraftProjectionSlotStates.NotRequested, summaryLines: [] },
      }),
      failedGraftInfo: (req) => ({
        path: req.filePath,
        relativePath: req.filePath,
        dirty: req.dirty,
        projectionSource: GraftProjectionSources.Unavailable,
        projectionPosture: GraftProjectionPostures.Unavailable,
        outlineItems: [],
        changeLines: [],
        error: req.message,
      }),
      closeConnection: async () => {},
    },
  };
}

function createWebProfiler(nowMs: () => number): WebWorkspaceRuntimeDependencies['profiler'] {
  return {
    nowMs,
    memoryUsage: () => ({
      rssBytes: 0,
      heapUsedBytes: 0,
      heapTotalBytes: 0,
      externalBytes: 0,
      arrayBuffersBytes: 0,
    }),
    beginTrace: async () => ({
      filePath: 'web-memory',
      append: async () => {},
      close: async () => {},
    }),
    appendTraceFrame: async () => {},
    endTrace: async () => {},
  };
}

function buildInitialWebModel(
  options: WebWorkspaceDependenciesOptions,
  footerPreferences: FooterPreferencesPort,
  nowMs: () => number,
): WebWorkspaceRuntimeDependencies['initialModel'] {
  return {
    gitRoot: options.initialWorkingDirectory,
    entries: options.fsBundle.fileSystem.loadEntries(options.initialWorkingDirectory),
    searchRoot: options.initialWorkingDirectory,
    jeditTheme: resolveInitialJeditTheme(undefined),
    i18n: new BijouI18nAdapter(),
    nowMs: nowMs(),
    footerLayout: footerPreferences.loadLayout(),
    filepathStyle: footerPreferences.loadFilepaths(),
  };
}

function createWebJimSettings() {
  let leaderKey = LeaderKey.Default;
  return {
    load: () => ({ leaderKey }),
    saveLeader: (next: typeof leaderKey) => {
      leaderKey = next;
      return undefined;
    },
  };
}

export function createWebWorkspaceDependencies(
  options: WebWorkspaceDependenciesOptions,
): WebWorkspaceRuntimeDependencies {
  const nowMs = () => Date.now();
  const footerPreferences = createWebFooterPreferences();
  const { graftDiagnostics, graftSession } = createWebGraftAdapters();
  const highlighter: SourceHighlighter & PreviewHighlighter = createWebRustHighlighter(
    options.highlighterAssets === undefined ? {} : { assets: options.highlighterAssets },
  );
  return {
    footerPreferences,
    jimSettings: createWebJimSettings(),
    filePreviewSource: options.fsBundle.filePreviewSource,
    initialColumns: options.initialColumns,
    initialRows: options.initialRows,
    initialWorkingDirectory: options.initialWorkingDirectory,
    fileSystem: options.fsBundle.fileSystem,
    editorFile: options.fsBundle.editorFile,
    graftDiagnostics,
    productionTextSession: createWorkspaceProductionTextSession(
      options.echoAuthority?.host ?? createWebEchoHost(options.onBufferChanged),
    ),
    ...(options.echoAuthority === undefined ? {} : { receiptLog: options.echoAuthority.receiptLog }),
    ...(options.linkOpener === undefined ? {} : { linkOpener: options.linkOpener }),
    graftSession,
    sourceHighlighter: highlighter,
    previewHighlighter: highlighter,
    profiler: createWebProfiler(nowMs),
    profileOnStartup: false,
    initialModel: buildInitialWebModel(options, footerPreferences, nowMs),
    nowMs,
    createTimeTickCmd: createWorkspaceTimeTickCmd,
    createNotificationTickCmd: createWorkspaceNotificationTickCmd,
    createDrawerAnimationCmd: createWorkspaceDrawerAnimationCmd,
    createStartupFileDrawerAnimationCmd,
  };
}
