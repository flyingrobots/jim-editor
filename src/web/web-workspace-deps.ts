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
import { createWebEchoHost } from '../adapters/web/web-echo-host.js';
import {
  EchoTextHostOutcomeKinds,
  type EchoTextContractHostPort,
} from '../ports/echo-text-contract-host.js';
import {
  createProductionTextObstruction,
  ProductionTextObstructionCodes,
  ProductionTextSessionOutcomeKinds,
  type ProductionTextExportRequest,
  type ProductionTextSession,
} from '../app/workspace/production-text-session.js';
import type { WebFileSystemBundle } from '../adapters/web/web-filesystem.js';

export type WebWorkspaceRuntimeDependencies = Parameters<typeof createWorkspaceRuntime>[0];

export interface WebWorkspaceDependenciesOptions {
  readonly fsBundle: WebFileSystemBundle;
  readonly initialColumns: number;
  readonly initialRows: number;
  readonly initialWorkingDirectory: string;
  readonly onBufferChanged?: (projectionPath: string | null, text: string) => void;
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

/**
 * The browser's production text session. The shared adapter leaves snapshot
 * export unsupported; the browser host can read any admitted range back, so it
 * exports the requested range at the requested head and refuses a partial one.
 */
export function createWebProductionTextSession(host: EchoTextContractHostPort): ProductionTextSession {
  const base = createWorkspaceProductionTextSession(host);
  return Object.freeze({
    ...base,
    exportSnapshot: async (request: ProductionTextExportRequest) => {
      const startByte = request.byteRange.startByte.value;
      const endByte = request.byteRange.endByte.value;
      const observed = await host.observeWindow({
        bufferId: request.bufferId,
        basisHeadId: request.basisHeadId,
        startByte,
        endByte,
        maxBytes: Math.max(0, endByte - startByte),
      });
      if (observed.kind === EchoTextHostOutcomeKinds.Obstructed) {
        return createProductionTextObstruction(ProductionTextObstructionCodes.Export, request.atMs, observed.message);
      }
      if (observed.startByte !== startByte || observed.endByte !== endByte) {
        return createProductionTextObstruction(
          ProductionTextObstructionCodes.Export,
          request.atMs,
          `Export range ${startByte}..${endByte} was not observed whole (${observed.startByte}..${observed.endByte})`,
        );
      }
      return {
        kind: ProductionTextSessionOutcomeKinds.Exported,
        text: observed.text,
        readingId: observed.readingId,
        basisHeadId: observed.basisHeadId,
      };
    },
  });
}

export function createWebWorkspaceDependencies(
  options: WebWorkspaceDependenciesOptions,
): WebWorkspaceRuntimeDependencies {
  const nowMs = () => Date.now();
  const footerPreferences = createWebFooterPreferences();
  const { graftDiagnostics, graftSession } = createWebGraftAdapters();
  const highlighter: SourceHighlighter & PreviewHighlighter = {
    highlight: async (input) => ({ path: input.path, partial: false, spans: [] }),
    highlightPreview: async (input) => ({ path: input.path, partial: false, spans: [] }),
  };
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
    productionTextSession: createWebProductionTextSession(createWebEchoHost(options.onBufferChanged)),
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
