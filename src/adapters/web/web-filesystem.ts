import {
  EditorFileLoadKinds,
  directoryEditorFile,
  missingEditorFile,
  type EditorFileLoadResult,
  type EditorFilePort,
} from '../../ports/editor-file.js';
import { editorFileFingerprintFromText } from '../../ports/editor-file-fingerprint.js';
import {
  FilePreviewKinds,
  FILE_PREVIEW_MAX_LINES,
  type FilePreviewResult,
  type FilePreviewSource,
} from '../../ports/file-preview.js';
import {
  FileEntryKinds,
  type DirectoryAction,
  type DirectoryIssue,
  type FileEntry,
  type FileSystemPort,
} from '../../ports/file-system.js';
import { normalizePosix, posixBasename, posixDirname, posixJoin, posixResolve } from '../../ports/posix-path.js';

export interface WebVirtualFile {
  content: string;
  readOnly: boolean;
}

export interface WebFileSystemBundle {
  readonly fileSystem: FileSystemPort;
  readonly editorFile: EditorFilePort;
  readonly filePreviewSource: FilePreviewSource;
  readonly setFile: (filePath: string, content: string, options?: { readonly readOnly?: boolean }) => void;
  readonly getFile: (filePath: string) => WebVirtualFile | undefined;
}



export interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface WebFileSystemOptions {
  readonly storage?: WebStorageLike;
  readonly storagePrefix?: string;
  readonly onSave?: (filePath: string, content: string) => void;
}

function resolveFsOptions(
  optionsOrOnSave?: ((filePath: string, content: string) => void) | WebFileSystemOptions,
): WebFileSystemOptions {
  if (typeof optionsOrOnSave === 'function') {
    return { onSave: optionsOrOnSave, storagePrefix: 'jim.web.' };
  }
  return {
    storage: optionsOrOnSave?.storage,
    storagePrefix: optionsOrOnSave?.storagePrefix ?? 'jim.web.',
    onSave: optionsOrOnSave?.onSave,
  };
}

function seedVirtualFiles(
  initialFiles: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>,
  opts: WebFileSystemOptions,
): Map<string, WebVirtualFile> {
  const files = new Map<string, WebVirtualFile>();
  const prefix = opts.storagePrefix ?? 'jim.web.';
  for (const [rawPath, spec] of Object.entries(initialFiles)) {
    const norm = normalizePosix(rawPath);
    const persisted = spec.readOnly ? null : readPersisted(opts.storage, `${prefix}${norm}`);
    files.set(norm, { content: persisted ?? spec.content, readOnly: Boolean(spec.readOnly) });
  }
  return files;
}

// A storage read can throw (private mode, disabled or sandboxed storage).
// The seed content stays usable, so the workspace still starts.
function readPersisted(storage: WebStorageLike | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function pushDirectoryEntry(
  out: FileEntry[],
  dirs: Set<string>,
  dir: string,
  fullPath: string,
  rest: string,
): void {
  const slash = rest.indexOf('/');
  if (slash < 0) {
    if (rest.length > 0) out.push({ kind: FileEntryKinds.File, name: rest, path: fullPath });
    return;
  }
  const subName = rest.slice(0, slash);
  if (dirs.has(subName)) return;
  dirs.add(subName);
  out.push({ kind: FileEntryKinds.Directory, name: subName, path: posixJoin(dir, subName) });
}

function collectDirectoryEntries(files: ReadonlyMap<string, WebVirtualFile>, cwd: string): readonly FileEntry[] {
  const dir = normalizePosix(cwd);
  const prefix = dir === '/' ? '/' : `${dir}/`;
  const dirs = new Set<string>();
  const out: FileEntry[] = dir === '/' ? [] : [{ kind: FileEntryKinds.Parent, name: '..', path: posixDirname(dir) }];
  for (const fullPath of files.keys()) {
    if (fullPath.startsWith(prefix)) {
      pushDirectoryEntry(out, dirs, dir, fullPath, fullPath.slice(prefix.length));
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function isVirtualDirectory(files: ReadonlyMap<string, WebVirtualFile>, normalized: string): boolean {
  const prefix = normalized === '/' ? '/' : `${normalized}/`;
  for (const fullPath of files.keys()) if (fullPath.startsWith(prefix)) return true;
  return false;
}

function createEditorFileAdapter(files: Map<string, WebVirtualFile>, opts: WebFileSystemOptions): EditorFilePort {
  const prefix = opts.storagePrefix ?? 'jim.web.';
  return {
    loadEditorFile(filePath: string): EditorFileLoadResult {
      const normalized = normalizePosix(filePath);
      const entry = files.get(normalized);
      if (!entry) return isVirtualDirectory(files, normalized) ? directoryEditorFile(normalized) : missingEditorFile(normalized);
      return {
        kind: EditorFileLoadKinds.File,
        lines: entry.content.split('\n'),
        readOnly: entry.readOnly,
        fingerprint: editorFileFingerprintFromText(entry.content),
      };
    },
    saveEditorFile(filePath: string, lines: readonly string[]): void {
      const normalized = normalizePosix(filePath);
      if (files.get(normalized)?.readOnly) return;
      const content = lines.join('\n');
      files.set(normalized, { content, readOnly: false });
      try {
        opts.storage?.setItem(`${prefix}${normalized}`, content);
      } catch {
        // Ignore storage quota/private-mode errors.
      }
      opts.onSave?.(normalized, content);
    },
  };
}

function createPreviewAdapter(files: ReadonlyMap<string, WebVirtualFile>): FilePreviewSource {
  return {
    loadFilePreview(filePath: string): FilePreviewResult {
      const entry = files.get(normalizePosix(filePath));
      if (!entry) return { kind: FilePreviewKinds.Unavailable };
      const allLines = entry.content.split('\n');
      const truncated = allLines.length > FILE_PREVIEW_MAX_LINES;
      return {
        kind: FilePreviewKinds.Loaded,
        lines: truncated ? allLines.slice(0, FILE_PREVIEW_MAX_LINES) : allLines,
        truncated,
      };
    },
  };
}

export function createWebFileSystem(
  initialFiles: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>,
  optionsOrOnSave?: ((filePath: string, content: string) => void) | WebFileSystemOptions,
): WebFileSystemBundle {
  const opts = resolveFsOptions(optionsOrOnSave);
  const files = seedVirtualFiles(initialFiles, opts);
  const fileSystem: FileSystemPort = {
    loadEntries: (cwd) => collectDirectoryEntries(files, cwd),
    describeDirectoryIssue: (_action: DirectoryAction, cwd: string, cause: Error | string): DirectoryIssue => ({
      title: `Directory unavailable: ${posixBasename(cwd)}`,
      message: typeof cause === 'string' ? cause : cause.message,
    }),
    dirname: posixDirname,
    join: posixJoin,
    resolve: posixResolve,
  };
  return {
    fileSystem,
    editorFile: createEditorFileAdapter(files, opts),
    filePreviewSource: createPreviewAdapter(files),
    setFile(filePath: string, content: string, options?: { readonly readOnly?: boolean }): void {
      const normalized = normalizePosix(filePath);
      files.set(normalized, { content, readOnly: options?.readOnly ?? files.get(normalized)?.readOnly ?? false });
    },
    getFile: (filePath) => files.get(normalizePosix(filePath)),
  };
}
