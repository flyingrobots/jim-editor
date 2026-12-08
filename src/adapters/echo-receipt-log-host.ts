import {
  EchoTextHostAdapterObstructionCodes,
  EchoTextHostOutcomeKinds,
  type EchoTextContractHostPort,
} from '../ports/echo-text-contract-host.js';
import {
  EchoReceiptLogEntryKinds,
  EchoRefusalIssuers,
  type EchoRefusalIssuer,
  type EchoReceiptLogEntry,
  type EchoReceiptLogPort,
} from '../ports/echo-receipt-log.js';

/** The most entries kept; the oldest are dropped first. */
export const ECHO_RECEIPT_LOG_CAPACITY = 256;

export interface EchoReceiptLoggedHost {
  readonly host: EchoTextContractHostPort;
  readonly receiptLog: EchoReceiptLogPort;
}

const ADAPTER_CODES: ReadonlySet<string> = new Set(Object.values(EchoTextHostAdapterObstructionCodes));

/**
 * Refusals the host adapter issues itself. Echo's edit read takes no basis,
 * so the adapter judges a read's head and its window and Echo never sees a
 * refused read; the other codes are the adapter's checks on a request.
 */
const HOST_ISSUED_CODES: ReadonlySet<string> = new Set([
  'stale-basis',
  'missing-buffer',
  'checkpoint-unsupported',
  'invalid-request',
]);

const LogSources = Object.freeze({ Read: 'read', Write: 'write' } as const);
type LogSource = typeof LogSources[keyof typeof LogSources];

interface LoggableOutcome {
  readonly kind: string;
  readonly code?: string;
  readonly receiptId?: string;
  readonly admittedTickId?: string;
}

/**
 * Wraps an Echo host so each applied receipt and each refusal code is logged
 * as the host reports it, with who issued the refusal. The wrapper forwards every call and outcome
 * unchanged, so a host behaves the same inside it.
 */
export function withEchoReceiptLog(
  host: EchoTextContractHostPort,
  capacity: number = ECHO_RECEIPT_LOG_CAPACITY,
): EchoReceiptLoggedHost {
  const log: EchoReceiptLogEntry[] = [];
  const logged = async <T extends LoggableOutcome>(outcome: Promise<T>, source: LogSource = LogSources.Write): Promise<T> => {
    const settled = await outcome;
    const entry = entryOf(settled, source);
    if (entry !== undefined) {
      log.push(entry);
      if (log.length > capacity) log.splice(0, log.length - capacity);
    }
    return settled;
  };
  const wrapped: EchoTextContractHostPort = {
    openBuffer: (request) => logged(host.openBuffer(request)),
    replaceRange: (request) => logged(host.replaceRange(request)),
    declareCheckpoint: (request) => logged(host.declareCheckpoint(request)),
    observeWindow: (request) => logged(host.observeWindow(request), LogSources.Read),
    ...(host.close === undefined ? {} : { close: () => host.close?.() ?? Promise.resolve() }),
  };
  return { host: wrapped, receiptLog: { entries: () => [...log] } };
}

function entryOf(outcome: LoggableOutcome, source: LogSource): EchoReceiptLogEntry | undefined {
  if (outcome.receiptId !== undefined && outcome.admittedTickId !== undefined) {
    return {
      kind: EchoReceiptLogEntryKinds.Applied,
      receiptId: outcome.receiptId,
      admittedTickId: outcome.admittedTickId,
    };
  }
  // A code the adapter made up because Echo never answered is not a refusal.
  const refused = outcome.kind === EchoTextHostOutcomeKinds.Obstructed &&
    outcome.code !== undefined &&
    !ADAPTER_CODES.has(outcome.code);
  return refused ? { kind: EchoReceiptLogEntryKinds.Refused, code: outcome.code, issuer: issuerOf(outcome.code, source) } : undefined;
}

function issuerOf(code: string, source: LogSource): EchoRefusalIssuer {
  return source === LogSources.Read || HOST_ISSUED_CODES.has(code) ? EchoRefusalIssuers.Host : EchoRefusalIssuers.Echo;
}
