import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import type { WorkspaceRuntime } from '../app/workspace/workspace-runtime-dependencies.js';
import type { WebFileSystemBundle } from '../adapters/web/web-filesystem.js';
import type { WebWorkspaceRuntimeDependencies } from '../adapters/web/web-workspace-deps.js';

export interface JimBrowserRuntimeOptions {
  readonly fsBundle: WebFileSystemBundle;
  readonly initialFile?: string;
}

export function createJimBrowserRuntime(
  deps: WebWorkspaceRuntimeDependencies,
  _options: JimBrowserRuntimeOptions,
): WorkspaceRuntime {
  return createWorkspaceRuntime(deps);
}
