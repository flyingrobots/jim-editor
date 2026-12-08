import {
  EchoTextHostOutcomeKinds,
  EchoTextHostBasisKinds,
  EchoTextHostReopenObstructionCodes,
  type EchoTextContractHostPort,
  type EchoTextHostApplied,
  type EchoTextHostImportAnchor,
  type EchoTextHostObstructed,
  type EchoTextHostOpenOutcome,
  type EchoTextHostOpenRequest,
  type EchoTextHostReplaceOutcome,
  type EchoTextHostReplaceRequest,
  type EchoTextHostObserveOutcome,
  type EchoTextHostObserveRequest,
  type EchoTextHostCheckpointOutcome,
  type EchoTextHostCheckpointRequest,
} from '../../ports/echo-text-contract-host.js';
import {
  EchoEditRefusalKinds,
  type EchoEditApi,
  type EchoEditBasis,
  type EchoEditCommitted,
  type EchoEditRefusal,
  type EchoEditRefusalKind,
  type EchoEditView,
} from '../../ports/echo-edit-api.js';
import { computeLines, decoder, encoder, windowRefusal, isCharBoundary } from './web-text-window.js';

const MAX_WHOLE_NUMBER = 4294967295;
const NEVER_HELD_DIGEST = '0'.repeat(64);
const HEAD_SEPARATOR = '@';
const LINE_BREAK = '\n';

const REFUSAL_CODES: Readonly<Record<EchoEditRefusalKind, string>> = Object.freeze({
  [EchoEditRefusalKinds.StaleBasis]: 'stale-basis',
  [EchoEditRefusalKinds.UnknownBasis]: 'unknown-basis',
  [EchoEditRefusalKinds.BadRange]: 'invalid-request',
  [EchoEditRefusalKinds.TooLarge]: 'too-large',
  [EchoEditRefusalKinds.Echo]: 'echo-refused',
});

export interface EchoInspection {
  /** The head Echo reports now. */
  readonly basis: EchoEditBasis;
  /** Receipts Echo committed, oldest first. */
  readonly history: readonly EchoEditCommitted[];
  /** Refusals Echo returned to this page, oldest first. */
  readonly refusals: readonly EchoEditRefusal[];
}

export interface EchoInspector {
  snapshot(): Promise<EchoInspection | undefined>;
  /** Proposes against the basis before the last commit; undefined until there has been an edit. */
  probeStaleBasis(): Promise<EchoEditRefusal | undefined>;
  /** Proposes against a basis this session never held. */
  probeUnknownBasis(): Promise<EchoEditRefusal | undefined>;
}

export interface EchoWasmHost {
  readonly port: EchoTextContractHostPort;
  readonly inspector: EchoInspector;
}

interface EchoBuffer {
  readonly handle: number;
  readonly bufferId: string;
  readonly bufferKey: string;
  readonly projectionPath: string | null;
  readonly importAnchor: EchoTextHostImportAnchor;
  basis: EchoEditBasis;
  version: number;
  byteLength: number;
  lineCount: number;
}

interface EchoSession {
  readonly api: EchoEditApi;
  readonly byId: Map<string, EchoBuffer>;
  readonly idByKey: Map<string, string>;
  readonly refusals: EchoEditRefusal[];
  readonly onBufferChanged?: (projectionPath: string | null, text: string) => void;
  current: EchoBuffer | undefined;
  nextSeq: number;
}

const headIdOf = (basis: EchoEditBasis): string => `${basis.digest}${HEAD_SEPARATOR}${basis.worldlineTick}`;

function obstructed(code: string, message: string): EchoTextHostObstructed {
  return { kind: EchoTextHostOutcomeKinds.Obstructed, code, message };
}

function refusalOutcome(refusal: EchoEditRefusal): EchoTextHostObstructed {
  return obstructed(REFUSAL_CODES[refusal.kind], refusal.message);
}

function readAll(session: EchoSession, buffer: EchoEditBufferRef): EchoEditView | EchoEditRefusal {
  const read = session.api.edit_read(buffer.handle, 0, MAX_WHOLE_NUMBER);
  return read.ok ? read.view : read.refusal;
}

type EchoEditBufferRef = Pick<EchoBuffer, 'handle'>;

function isView(value: EchoEditView | EchoEditRefusal): value is EchoEditView {
  return 'basis' in value;
}

function evidence(buffer: EchoBuffer) {
  return {
    bufferId: buffer.bufferId,
    bufferKey: buffer.bufferKey,
    projectionPath: buffer.projectionPath,
    headId: headIdOf(buffer.basis),
    rootNodeId: null,
    byteLength: buffer.byteLength,
    lineCount: buffer.lineCount,
    bufferVersion: buffer.version,
  };
}

function sync(buffer: EchoBuffer, view: EchoEditView): void {
  buffer.basis = view.basis;
  buffer.byteLength = view.totalLen;
  buffer.lineCount = view.text.split(LINE_BREAK).length;
}

function sameFile(a: EchoTextHostImportAnchor['hostBasis'], b: EchoTextHostImportAnchor['hostBasis']): boolean {
  if (a.kind === EchoTextHostBasisKinds.File && b.kind === EchoTextHostBasisKinds.File) {
    return a.sha256 === b.sha256 && a.byteLength === b.byteLength;
  }
  return a.kind === b.kind;
}

function reopen(buffer: EchoBuffer, request: EchoTextHostOpenRequest): EchoTextHostOpenOutcome {
  if (buffer.projectionPath !== request.projectionPath) {
    return obstructed('invalid-request', `${request.bufferKey} was imported from another projection path`);
  }
  if (sameFile(buffer.importAnchor.hostBasis, request.hostBasis)) {
    return { kind: EchoTextHostOutcomeKinds.Opened, ...evidence(buffer), importAnchor: buffer.importAnchor };
  }
  const edited = headIdOf(buffer.basis) !== buffer.importAnchor.headId;
  return obstructed(
    edited
      ? EchoTextHostReopenObstructionCodes.FileAndBufferChangedSinceImport
      : EchoTextHostReopenObstructionCodes.FileChangedSinceImport,
    `${request.bufferKey} changed since it was imported; the buffer was kept`,
  );
}

function openBuffer(session: EchoSession, request: EchoTextHostOpenRequest): EchoTextHostOpenOutcome {
  const existingId = session.idByKey.get(request.bufferKey);
  const existing = existingId === undefined ? undefined : session.byId.get(existingId);
  if (existing) return reopen(existing, request);
  const handle = session.api.edit_open(request.initialText);
  const view = readAll(session, { handle });
  if (!isView(view)) return refusalOutcome(view);
  session.nextSeq += 1;
  const buffer: EchoBuffer = {
    handle,
    bufferId: `echo-buf-${session.nextSeq}`,
    bufferKey: request.bufferKey,
    projectionPath: request.projectionPath,
    importAnchor: { headId: headIdOf(view.basis), hostBasis: request.hostBasis },
    basis: view.basis,
    version: 1,
    byteLength: view.totalLen,
    lineCount: 1,
  };
  sync(buffer, view);
  session.byId.set(buffer.bufferId, buffer);
  session.idByKey.set(buffer.bufferKey, buffer.bufferId);
  session.current = buffer;
  return { kind: EchoTextHostOutcomeKinds.Opened, ...evidence(buffer), importAnchor: buffer.importAnchor };
}

function applied(buffer: EchoBuffer, committed: EchoEditCommitted): EchoTextHostApplied {
  return {
    kind: EchoTextHostOutcomeKinds.Applied,
    ...evidence(buffer),
    receiptId: committed.receipt.commitId,
    admittedTickId: `echo-tick-${committed.receipt.worldlineTickAfter}`,
  };
}

function replaceRange(session: EchoSession, request: EchoTextHostReplaceRequest): EchoTextHostReplaceOutcome {
  const buffer = session.byId.get(request.bufferId);
  if (!buffer) return obstructed('missing-buffer', `Unknown buffer ${request.bufferId}`);
  // Echo's result carries the next basis; the page never reuses the one it sent.
  const result = session.api.edit_propose(buffer.handle, buffer.basis, request.startByte, request.endByte, request.insertText);
  if (!result.ok) {
    session.refusals.push(result.refusal);
    return refusalOutcome(result.refusal);
  }
  buffer.version += 1;
  const view = readAll(session, buffer);
  if (!isView(view)) return refusalOutcome(view);
  sync(buffer, view);
  session.onBufferChanged?.(buffer.projectionPath, view.text);
  return applied(buffer, result.committed);
}

function observeWindow(session: EchoSession, request: EchoTextHostObserveRequest): EchoTextHostObserveOutcome {
  const buffer = session.byId.get(request.bufferId);
  if (!buffer) return obstructed('missing-buffer', `Unknown buffer ${request.bufferId}`);
  const view = readAll(session, buffer);
  if (!isView(view)) return refusalOutcome(view);
  sync(buffer, view);
  const head = headIdOf(view.basis);
  if (request.basisHeadId !== head) {
    return obstructed('stale-basis', `Requested head ${request.basisHeadId} is not Echo's current head ${head}`);
  }
  const bytes = encoder.encode(view.text);
  const boundedEnd = Math.min(request.endByte, request.startByte + request.maxBytes);
  const refused = windowRefusal(bytes, request.startByte, request.endByte, boundedEnd);
  if (refused) return refused;
  let endByte = boundedEnd;
  while (endByte > request.startByte && !isCharBoundary(bytes, endByte)) endByte -= 1;
  return {
    kind: EchoTextHostOutcomeKinds.Observed,
    worldlineId: 'echo-worldline',
    readingId: `echo-read-${view.basis.worldlineTick}`,
    observerPlanId: 'echo-edit-read',
    packageArtifactHash: 'echo-warp-wasm',
    bufferId: buffer.bufferId,
    basisHeadId: head,
    rootNodeId: null,
    byteLength: bytes.byteLength,
    lineCount: buffer.lineCount,
    startByte: request.startByte,
    endByte,
    text: decoder.decode(bytes.subarray(request.startByte, endByte)),
    lines: computeLines(bytes, request.startByte, endByte),
    support: [],
    resolvedWorldlineTick: view.basis.worldlineTick,
    commitHash: head,
  };
}

function declareCheckpoint(session: EchoSession, request: EchoTextHostCheckpointRequest): EchoTextHostCheckpointOutcome {
  const buffer = session.byId.get(request.bufferId);
  if (!buffer) return obstructed('missing-buffer', `Unknown buffer ${request.bufferId}`);
  return obstructed(
    'checkpoint-unsupported',
    'Echo in the browser has no checkpoint operation yet; the edit stays committed in memory only',
  );
}

async function probe(session: EchoSession, basis: EchoEditBasis | undefined): Promise<EchoEditRefusal | undefined> {
  const buffer = session.current;
  if (!buffer || !basis) return undefined;
  const result = session.api.edit_propose(buffer.handle, basis, 0, 0, '');
  if (result.ok) return undefined;
  session.refusals.push(result.refusal);
  return result.refusal;
}

function createInspector(session: EchoSession): EchoInspector {
  return {
    async snapshot() {
      const buffer = session.current;
      if (!buffer) return undefined;
      const view = readAll(session, buffer);
      if (!isView(view)) return undefined;
      return { basis: view.basis, history: session.api.edit_history(buffer.handle), refusals: session.refusals.slice() };
    },
    probeStaleBasis: () => {
      const handle = session.current?.handle;
      const last = handle === undefined ? undefined : session.api.edit_history(handle).at(-1);
      return probe(session, last?.basisBefore);
    },
    probeUnknownBasis: () => probe(session, { digest: NEVER_HELD_DIGEST, worldlineTick: 0 }),
  };
}

/** Echo's export throws for a closed handle or oversized text; surface that as an obstruction, never an exception. */
function guarded<T>(run: () => T | EchoTextHostObstructed): T | EchoTextHostObstructed {
  try {
    return run();
  } catch (error) {
    return obstructed(REFUSAL_CODES[EchoEditRefusalKinds.Echo], error instanceof Error ? error.message : String(error));
  }
}

export function createEchoWasmHost(
  api: EchoEditApi,
  onBufferChanged?: (projectionPath: string | null, text: string) => void,
): EchoWasmHost {
  const session: EchoSession = {
    api,
    byId: new Map<string, EchoBuffer>(),
    idByKey: new Map<string, string>(),
    refusals: [],
    onBufferChanged,
    current: undefined,
    nextSeq: 0,
  };
  const port: EchoTextContractHostPort = {
    openBuffer: async (request) => guarded(() => openBuffer(session, request)),
    replaceRange: async (request) => guarded(() => replaceRange(session, request)),
    declareCheckpoint: async (request) => declareCheckpoint(session, request),
    observeWindow: async (request) => guarded(() => observeWindow(session, request)),
  };
  return { port, inspector: createInspector(session) };
}
