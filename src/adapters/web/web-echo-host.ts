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
// Keep a U+FEFF wherever it sits so decoded text always matches its byte range;
// native decodes with `String::from_utf8`, which never strips one.
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Lines of the window [startByte, endByte), as native `window_lines` reports
 * them: split the window text after each newline, number lines from the
 * zero-based buffer-relative index of the first one, report absolute byte
 * offsets with the line terminator (`\n`, then one `\r`) excluded, and end
 * with an empty line when the window is empty or ends in a newline.
 */
function computeLines(bytes: Uint8Array, startByte: number, endByte: number): readonly EchoTextHostWindowLine[] {
  let lineNumber = 0;
  for (let i = 0; i < startByte; i += 1) if (bytes[i] === NEWLINE) lineNumber += 1;
  const out: EchoTextHostWindowLine[] = [];
  let segmentStart = startByte;
  while (segmentStart < endByte) {
    let newline = segmentStart;
    while (newline < endByte && bytes[newline] !== NEWLINE) newline += 1;
    const contentEnd = withoutCarriageReturn(bytes, segmentStart, newline);
    out.push({
      lineNumber,
      startByte: segmentStart,
      endByte: contentEnd,
      text: decoder.decode(bytes.subarray(segmentStart, contentEnd)),
    });
    lineNumber += 1;
    segmentStart = newline + 1;
  }
  return endsWithEmptyLine(bytes, startByte, endByte) ? [...out, { lineNumber, startByte: endByte, endByte, text: '' }] : out;
}

const CARRIAGE_RETURN = 0x0d;

function endsWithEmptyLine(bytes: Uint8Array, start: number, end: number): boolean {
  return end === start || bytes[end - 1] === NEWLINE;
}

function withoutCarriageReturn(bytes: Uint8Array, start: number, end: number): number {
  return end > start && bytes[end - 1] === CARRIAGE_RETURN ? end - 1 : end;
}
const NEWLINE = 0x0a;

function isCharBoundary(bytes: Uint8Array, offset: number): boolean {
  if (offset <= 0 || offset >= bytes.length) return true;
  return ((bytes[offset] ?? 0) & 0xc0) !== 0x80;
}

/**
 * Native `read_window` refuses an inverted or over-long range, and a start
 * inside a character only when the size-bounded window is nonempty; an empty
 * window is valid at any offset.
 */
function windowRefusal(bytes: Uint8Array, startByte: number, endByte: number, boundedEnd: number) {
  const outOfRange = startByte < 0 || startByte > endByte || endByte > bytes.length;
  if (!outOfRange && (boundedEnd <= startByte || isCharBoundary(bytes, startByte))) return undefined;
  return {
    kind: EchoTextHostOutcomeKinds.Obstructed,
    code: 'invalid-request',
    message: outOfRange
      ? `window ${startByte}..${endByte} exceeds ${bytes.length} bytes`
      : 'window range splits a UTF-8 code point',
  } as const;
}

function staleBasisOutcome(requested: string, current: string) {
  return {
    kind: EchoTextHostOutcomeKinds.Obstructed,
    code: 'stale-basis',
    message: `Requested head ${requested} is not the current head ${current}; the web host keeps no history`,
  } as const;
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
  const bytes = encoder.encode(state.text);
  const start = Math.max(0, Math.min(bytes.length, request.startByte));
  const end = Math.max(start, Math.min(bytes.length, request.endByte));
  if (!isCharBoundary(bytes, start) || !isCharBoundary(bytes, end)) {
    return {
      kind: EchoTextHostOutcomeKinds.Obstructed,
      code: 'invalid-request',
      message: `Edit range ${start}..${end} splits a UTF-8 character`,
    } as const;
  }
  const seq = store.nextSeq();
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
  if (request.basisHeadId !== state.headId) return staleBasisOutcome(request.basisHeadId, state.headId);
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
  if (request.basisHeadId !== state.headId) return staleBasisOutcome(request.basisHeadId, state.headId);
  const bytes = encoder.encode(state.text);
  const startByte = request.startByte;
  const boundedEnd = Math.min(request.endByte, startByte + request.maxBytes);
  const refused = windowRefusal(bytes, startByte, request.endByte, boundedEnd);
  if (refused) return refused;
  // Like native, a size limit or a request end inside a character trims the end to a boundary.
  let endByte = boundedEnd;
  while (endByte > startByte && !isCharBoundary(bytes, endByte)) endByte -= 1;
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
    lines: computeLines(bytes, startByte, endByte),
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
