import {
  EchoTextHostOutcomeKinds,
  EchoTextHostBasisKinds,
  EchoTextHostReopenObstructionCodes,
  type EchoTextHostBasis,
  type EchoTextHostImportAnchor,
  type EchoTextContractHostPort,
  type EchoTextHostCheckpointOutcome,
  type EchoTextHostCheckpointRequest,
  type EchoTextHostObserveOutcome,
  type EchoTextHostObserveRequest,
  type EchoTextHostOpenOutcome,
  type EchoTextHostOpenRequest,
  type EchoTextHostReplaceOutcome,
  type EchoTextHostReplaceRequest,
  type EchoTextHostWindowLine,
} from '../../ports/echo-text-contract-host.js';

interface WebBufferState {
  readonly bufferId: string;
  readonly bufferKey: string;
  readonly projectionPath: string | null;
  readonly importAnchor: EchoTextHostImportAnchor;
  text: string;
  headId: string;
  version: number;
  tick: number;
}

// The native host rejects this case as an invalid request (import_anchor.rs).
const INVALID_REQUEST_CODE = 'invalid-request';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function computeLines(text: string): readonly EchoTextHostWindowLine[] {
  const parts = text.split('\n');
  const out: EchoTextHostWindowLine[] = [];
  let byteOffset = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const lineText = parts[i] ?? '';
    const lineBytes = encoder.encode(lineText).byteLength;
    out.push({
      lineNumber: i + 1,
      startByte: byteOffset,
      endByte: byteOffset + lineBytes,
      text: lineText,
    });
    byteOffset += lineBytes + 1;
  }
  return out;
}

function missingBufferOutcome(bufferId: string) {
  return {
    kind: EchoTextHostOutcomeKinds.Obstructed,
    code: 'missing-buffer',
    message: `Unknown buffer ${bufferId}`,
  } as const;
}

interface WebEchoStore {
  readonly byId: Map<string, WebBufferState>;
  readonly idByKey: Map<string, string>;
  nextSeq: () => number;
  onBufferChanged?: (projectionPath: string | null, text: string) => void;
}

function sameHostBasis(a: EchoTextHostBasis, b: EchoTextHostBasis): boolean {
  if (a.kind === EchoTextHostBasisKinds.File && b.kind === EchoTextHostBasisKinds.File) {
    return a.sha256 === b.sha256 && a.byteLength === b.byteLength;
  }
  return a.kind === b.kind;
}

function openedOutcome(state: WebBufferState): EchoTextHostOpenOutcome {
  return {
    kind: EchoTextHostOutcomeKinds.Opened,
    bufferId: state.bufferId,
    bufferKey: state.bufferKey,
    projectionPath: state.projectionPath,
    headId: state.headId,
    rootNodeId: null,
    byteLength: encoder.encode(state.text).byteLength,
    lineCount: state.text.split('\n').length,
    bufferVersion: state.version,
    importAnchor: state.importAnchor,
  };
}

// Mirrors the native host's reopen rule (import_anchor.rs): an existing buffer
// is reused only while its anchored import still names the file's bytes, and
// is otherwise refused and left untouched.
function reopenOutcome(state: WebBufferState, request: EchoTextHostOpenRequest): EchoTextHostOpenOutcome {
  if (state.projectionPath !== request.projectionPath) {
    return {
      kind: EchoTextHostOutcomeKinds.Obstructed,
      code: INVALID_REQUEST_CODE,
      message: `${request.bufferKey} was imported from another projection path`,
    };
  }
  if (sameHostBasis(state.importAnchor.hostBasis, request.hostBasis)) return openedOutcome(state);
  const edited = state.headId !== state.importAnchor.headId;
  const code = edited
    ? EchoTextHostReopenObstructionCodes.FileAndBufferChangedSinceImport
    : EchoTextHostReopenObstructionCodes.FileChangedSinceImport;
  const message = edited
    ? `${request.bufferKey} changed and its buffer has unsaved edits since import; both were kept`
    : `${request.bufferKey} changed since it was imported; the buffer was kept`;
  return { kind: EchoTextHostOutcomeKinds.Obstructed, code, message };
}

async function handleOpenBuffer(
  store: WebEchoStore,
  request: EchoTextHostOpenRequest,
): Promise<EchoTextHostOpenOutcome> {
  const existingId = store.idByKey.get(request.bufferKey);
  const existing = existingId === undefined ? undefined : store.byId.get(existingId);
  if (existing) return reopenOutcome(existing, request);
  const seq = store.nextSeq();
  const bufferId = `web-buf-${seq}`;
  const headId = `head-${seq}`;
  const state: WebBufferState = {
    bufferId,
    bufferKey: request.bufferKey,
    projectionPath: request.projectionPath,
    importAnchor: { headId, hostBasis: request.hostBasis },
    text: request.initialText,
    headId,
    version: 1,
    tick: seq,
  };
  store.byId.set(bufferId, state);
  store.idByKey.set(request.bufferKey, bufferId);
  return openedOutcome(state);
}

async function handleReplaceRange(
  store: WebEchoStore,
  request: EchoTextHostReplaceRequest,
): Promise<EchoTextHostReplaceOutcome> {
  const state = store.byId.get(request.bufferId);
  if (!state) return missingBufferOutcome(request.bufferId);
  const seq = store.nextSeq();
  const bytes = encoder.encode(state.text);
  const start = Math.max(0, Math.min(bytes.length, request.startByte));
  const end = Math.max(start, Math.min(bytes.length, request.endByte));
  state.text = `${decoder.decode(bytes.subarray(0, start))}${request.insertText}${decoder.decode(bytes.subarray(end))}`;
  state.version += 1;
  state.tick = seq;
  state.headId = `head-${seq}`;
  store.onBufferChanged?.(state.projectionPath, state.text);
  return {
    kind: EchoTextHostOutcomeKinds.Applied,
    bufferId: state.bufferId,
    bufferKey: state.bufferKey,
    projectionPath: state.projectionPath,
    headId: state.headId,
    rootNodeId: null,
    byteLength: encoder.encode(state.text).byteLength,
    lineCount: state.text.split('\n').length,
    bufferVersion: state.version,
    receiptId: `web-rcpt-${seq}`,
    admittedTickId: `web-tick-${seq}`,
  };
}

async function handleDeclareCheckpoint(
  store: WebEchoStore,
  request: EchoTextHostCheckpointRequest,
): Promise<EchoTextHostCheckpointOutcome> {
  const state = store.byId.get(request.bufferId);
  if (!state) return missingBufferOutcome(request.bufferId);
  const seq = store.nextSeq();
  const byteLength = encoder.encode(state.text).byteLength;
  return {
    kind: EchoTextHostOutcomeKinds.CheckpointDeclared,
    bufferId: state.bufferId,
    bufferKey: state.bufferKey,
    projectionPath: state.projectionPath,
    headId: state.headId,
    rootNodeId: null,
    byteLength,
    lineCount: state.text.split('\n').length,
    bufferVersion: state.version,
    checkpointId: `web-ckpt-${seq}`,
    basisHeadId: request.basisHeadId,
    basisByteLength: byteLength,
    reason: request.reason,
    receiptId: `web-rcpt-${seq}`,
    admittedTickId: `web-tick-${seq}`,
  };
}

async function handleObserveWindow(
  store: WebEchoStore,
  request: EchoTextHostObserveRequest,
): Promise<EchoTextHostObserveOutcome> {
  const state = store.byId.get(request.bufferId);
  if (!state) return missingBufferOutcome(request.bufferId);
  const bytes = encoder.encode(state.text);
  const startByte = Math.max(0, Math.min(bytes.length, request.startByte));
  const endByte = Math.max(startByte, Math.min(bytes.length, request.endByte, startByte + request.maxBytes));
  const sliceText = decoder.decode(bytes.subarray(startByte, endByte));
  return {
    kind: EchoTextHostOutcomeKinds.Observed,
    worldlineId: 'web-worldline',
    readingId: `web-read-${state.tick}`,
    observerPlanId: 'web-observer',
    packageArtifactHash: 'web-echo',
    bufferId: state.bufferId,
    basisHeadId: state.headId,
    rootNodeId: null,
    byteLength: bytes.byteLength,
    lineCount: state.text.split('\n').length,
    startByte,
    endByte,
    text: sliceText,
    lines: computeLines(sliceText),
    support: [],
    resolvedWorldlineTick: state.tick,
    commitHash: state.headId,
  };
}

export function createWebEchoHost(
  onBufferChanged?: (projectionPath: string | null, text: string) => void,
): EchoTextContractHostPort {
  let seq = 0;
  const store: WebEchoStore = {
    byId: new Map<string, WebBufferState>(),
    idByKey: new Map<string, string>(),
    nextSeq: () => {
      seq += 1;
      return seq;
    },
    onBufferChanged,
  };
  return {
    openBuffer: (request) => handleOpenBuffer(store, request),
    replaceRange: (request) => handleReplaceRange(store, request),
    declareCheckpoint: (request) => handleDeclareCheckpoint(store, request),
    observeWindow: (request) => handleObserveWindow(store, request),
  };
}
